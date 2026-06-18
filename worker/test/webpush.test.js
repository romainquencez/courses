import { test, expect } from 'vitest'
import { b64urlToBytes, bytesToB64url, buildVapidAuth, encryptPayload } from '../src/webpush.js'

test('base64url round-trip', () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255])
  expect(bytesToB64url(bytes)).not.toContain('=')
  expect(bytesToB64url(bytes)).not.toContain('+')
  expect(bytesToB64url(bytes)).not.toContain('/')
  expect([...b64urlToBytes(bytesToB64url(bytes))]).toEqual([...bytes])
})

test('buildVapidAuth produit un JWT ES256 vérifiable', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const publicKey = bytesToB64url(rawPub)

  const header = await buildVapidAuth('https://push.example.com/abc?x=1', {
    publicKey, privateKey: privateJwk, subject: 'mailto:test@example.com'
  })

  expect(header.startsWith('vapid t=')).toBe(true)
  const m = header.match(/^vapid t=(.+), k=(.+)$/)
  expect(m).not.toBeNull()
  const [, jwt, k] = m
  expect(k).toBe(publicKey)

  const [h, p, s] = jwt.split('.')
  const claims = JSON.parse(new TextDecoder().decode(b64urlToBytes(p)))
  expect(claims.aud).toBe('https://push.example.com')
  expect(claims.sub).toBe('mailto:test@example.com')
  expect(claims.exp).toBeGreaterThan(Math.floor(Date.now() / 1000))

  const ok = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    pair.publicKey,
    b64urlToBytes(s),
    new TextEncoder().encode(`${h}.${p}`)
  )
  expect(ok).toBe(true)
})

test('encryptPayload : roundtrip – le payload chiffré est déchiffrable par le UA', async () => {
  // ── 1. Générer la paire ECDH côté UA (destinataire) + auth secret ──────────
  const uaKeys = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']
  )
  const rawUaPub = new Uint8Array(await crypto.subtle.exportKey('raw', uaKeys.publicKey))
  const p256dh = bytesToB64url(rawUaPub)
  const authBytes = crypto.getRandomValues(new Uint8Array(16))
  const auth = bytesToB64url(authBytes)

  // ── 2. Chiffrer ─────────────────────────────────────────────────────────────
  const originalPayload = JSON.stringify({ hello: 'monde', n: 42 })
  const { body } = await encryptPayload(originalPayload, { p256dh, auth })

  // ── 3. Déchiffrer selon RFC 8291 / aes128gcm ─────────────────────────────────
  // parse en-tête : salt(16) | rs(4) | idlen(1) | keyid(idlen)
  const salt = body.slice(0, 16)
  const idlen = body[20]
  const asPublicRaw = body.slice(21, 21 + idlen)     // clé publique serveur éphémère
  const ciphertext = body.slice(21 + idlen)

  // ECDH : clé privée UA × clé publique AS éphémère → secret partagé 32 octets
  const asPublicKey = await crypto.subtle.importKey(
    'raw', asPublicRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []
  )
  const ecdhBits = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: asPublicKey }, uaKeys.privateKey, 256)
  )

  // IKM = HKDF(salt=authSecret, ikm=ecdh, info="WebPush: info\0" || ua_pub || as_pub, 32)
  const enc = new TextEncoder()
  const authInfo = new Uint8Array([
    ...enc.encode('WebPush: info\0'),
    ...rawUaPub,
    ...asPublicRaw
  ])
  const ecdhKey = await crypto.subtle.importKey('raw', ecdhBits, 'HKDF', false, ['deriveBits'])
  const ikmBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: authBytes, info: authInfo },
    ecdhKey,
    256
  )
  const ikm = new Uint8Array(ikmBits)

  // CEK = HKDF(salt, IKM, "Content-Encoding: aes128gcm\0", 16)
  const ikmKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  const cekBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('Content-Encoding: aes128gcm\0') },
    ikmKey,
    128
  )
  const cek = new Uint8Array(cekBits)

  // NONCE = HKDF(salt, IKM, "Content-Encoding: nonce\0", 12)
  const ikmKey2 = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  const nonceBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('Content-Encoding: nonce\0') },
    ikmKey2,
    96
  )
  const nonce = new Uint8Array(nonceBits)

  // AES-128-GCM decrypt
  const cekCryptoKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt'])
  const decryptedBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: nonce, tagLength: 128 },
    cekCryptoKey,
    ciphertext
  )
  const decrypted = new Uint8Array(decryptedBuf)

  // Retirer le délimiteur 0x02 (dernier octet du record)
  expect(decrypted[decrypted.length - 1]).toBe(0x02)
  const plaintext = new TextDecoder().decode(decrypted.slice(0, decrypted.length - 1))

  // Vérifier l'égalité du payload
  expect(JSON.parse(plaintext)).toEqual({ hello: 'monde', n: 42 })
})

test('encryptPayload produit un corps aes128gcm bien formé', async () => {
  // Le destinataire (UA) : paire ECDH + secret auth.
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const rawUaPub = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey))
  const p256dh = bytesToB64url(rawUaPub)
  const auth = bytesToB64url(crypto.getRandomValues(new Uint8Array(16)))

  const { body, headers } = await encryptPayload('hello', { p256dh, auth })

  expect(headers['Content-Encoding']).toBe('aes128gcm')
  // En-tête aes128gcm : salt(16) + rs(4) + idlen(1) + keyid(65) = 86 octets,
  // puis ciphertext = (plaintext 5 + délimiteur 1) + tag GCM 16 = 22 octets.
  expect(body.length).toBe(86 + 22)
  expect(body[16]).toBe(0x00) // rs (record size) octet de poids fort
  expect(body[19]).toBe(0x00) // rs poids faible (4096 = 0x00001000)
  expect(body[18]).toBe(0x10)
  expect(body[20]).toBe(65)   // idlen = longueur de la clé publique serveur
})
