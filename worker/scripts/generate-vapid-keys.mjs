// Génère une paire VAPID. Lancer : node scripts/generate-vapid-keys.mjs
// - VAPID_PUBLIC_KEY : à mettre dans wrangler.jsonc (vars) et le build front (VITE_VAPID_PUBLIC_KEY)
// - VAPID_PRIVATE_KEY : secret Cloudflare (wrangler secret put VAPID_PRIVATE_KEY), valeur = la ligne JSON

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey)

const b64url = (bytes) => Buffer.from(bytes).toString('base64url')

console.log('VAPID_PUBLIC_KEY  =', b64url(rawPub))
console.log('VAPID_PRIVATE_KEY =', JSON.stringify(privateJwk))
