// Implémentation Web Push (VAPID RFC 8292 + chiffrement RFC 8291) en Web Crypto natif.
// Aucune dépendance Node : compatible Cloudflare Workers.

export function b64urlToBytes(s) {
  let t = s.replace(/-/g, '+').replace(/_/g, '/')
  const pad = t.length % 4 ? 4 - (t.length % 4) : 0
  t += '='.repeat(pad)
  const bin = atob(t)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

export function bytesToB64url(bytes) {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64urlJson(obj) {
  return bytesToB64url(new TextEncoder().encode(JSON.stringify(obj)))
}

export async function buildVapidAuth(endpoint, { publicKey, privateKey, subject }) {
  const url = new URL(endpoint)
  const jwk = typeof privateKey === 'string' ? JSON.parse(privateKey) : privateKey
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])

  const signingInput = `${b64urlJson({ typ: 'JWT', alg: 'ES256' })}.${b64urlJson({
    aud: `${url.protocol}//${url.host}`,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: subject
  })}`

  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(signingInput)
  )
  return `vapid t=${signingInput}.${bytesToB64url(new Uint8Array(sig))}, k=${publicKey}`
}

function concat(...arrs) {
  const total = arrs.reduce((n, a) => n + a.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const a of arrs) { out.set(a, off); off += a.length }
  return out
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8
  )
  return new Uint8Array(bits)
}

export async function encryptPayload(payload, { p256dh, auth }) {
  const uaPublic = b64urlToBytes(p256dh)   // 65 octets (point non compressé)
  const authSecret = b64urlToBytes(auth)   // 16 octets
  const plaintext = payload instanceof Uint8Array ? payload : new TextEncoder().encode(payload)
  const enc = new TextEncoder()

  // Paire ECDH éphémère côté serveur.
  const asKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey)) // 65 octets

  // Secret partagé ECDH.
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asKeys.privateKey, 256))

  // IKM = HKDF(auth_secret, ecdh, "WebPush: info\0" || ua_pub || as_pub).
  const authInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic)
  const ikm = await hkdf(authSecret, ecdh, authInfo, 32)

  // CEK et NONCE dérivés du sel aléatoire.
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12)

  // Enregistrement unique : plaintext || 0x02 (délimiteur de dernier enregistrement).
  const record = concat(plaintext, new Uint8Array([0x02]))
  const cekKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt'])
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, cekKey, record)
  )

  // En-tête aes128gcm : salt(16) | rs(4, = 4096) | idlen(1) | keyid(as_pub, 65).
  const header = concat(salt, new Uint8Array([0, 0, 0x10, 0x00]), new Uint8Array([asPublic.length]), asPublic)
  const body = concat(header, ciphertext)

  return {
    body,
    headers: {
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.length)
    }
  }
}

export async function sendPush(subscription, payloadObj, vapid, { ttl = 2419200 } = {}) {
  const { body, headers } = await encryptPayload(JSON.stringify(payloadObj), {
    p256dh: subscription.p256dh,
    auth: subscription.auth
  })
  const res = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      ...headers,
      Authorization: await buildVapidAuth(subscription.endpoint, vapid),
      TTL: String(ttl),
      Urgency: 'normal'
    },
    body
  })
  return res.status
}
