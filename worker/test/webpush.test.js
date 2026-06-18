import { test, expect } from 'vitest'
import { b64urlToBytes, bytesToB64url, buildVapidAuth } from '../src/webpush.js'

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
