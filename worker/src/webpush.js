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
