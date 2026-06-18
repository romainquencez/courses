# Notifications push (Web Push / PWA) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Envoyer une notification système (Web Push) aux appareils abonnés quand une liste est modifiée (ajout/modif/suppression d'article), y compris app fermée, sur PWA iOS installée.

**Architecture:** Le worker chiffre et envoie les push via Web Crypto (VAPID + RFC 8291), en plus du signal WebSocket existant, à tous les abonnements D1 sauf l'appareil émetteur, en arrière-plan (`ctx.waitUntil`). Le front gère l'abonnement (composable `usePush` + interrupteur global) et l'affichage via un handler `push` injecté dans le service worker.

**Tech Stack:** Cloudflare Workers + Hono + D1 + Web Crypto (worker) ; Vue 3 + Vite + vite-plugin-pwa (Workbox `generateSW`) ; Vitest.

## Global Constraints

- Chiffrement Web Push **maison** via Web Crypto natif — **aucune** dépendance npm (les libs `web-push` utilisent les API Node, incompatibles Workers).
- Événements push = `item_added`, `item_updated`, `item_deleted`. **PAS** `item_checked`.
- Notification **toujours affichée** par push reçu (`userVisibleOnly: true`), même app au premier plan.
- Appareil **émetteur exclu** via en-tête `X-Device-Id`.
- Modèle d'abonnement **global** : tout appareil abonné reçoit les push de toutes les listes.
- `notifyPush` est **best-effort** : ne doit JAMAIS faire échouer la mutation ; envoi via `ctx.waitUntil`.
- Payload push (JSON) : `{ listId, listName, action, itemName }`.
- Abonnements renvoyant `404`/`410` supprimés de D1 (auto-nettoyage).
- JavaScript ES modules, pas de TypeScript. Messages en français.
- Commandes worker depuis `worker/`, front depuis `frontend/`.

---

### Task 1: Module Web Push — base64url + VAPID JWT

**Files:**
- Create: `worker/src/webpush.js`
- Create: `worker/scripts/generate-vapid-keys.mjs`
- Test: `worker/test/webpush.test.js`

**Interfaces:**
- Produces:
  - `b64urlToBytes(s: string): Uint8Array`
  - `bytesToB64url(bytes: Uint8Array): string`
  - `buildVapidAuth(endpoint: string, vapid: { publicKey: string, privateKey: string|object, subject: string }): Promise<string>` — renvoie `"vapid t=<JWT>, k=<publicKey>"`. `privateKey` est une JWK (objet) ou son JSON.

- [ ] **Step 1: Écrire les tests qui échouent**

Créer `worker/test/webpush.test.js` :

```javascript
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
```

- [ ] **Step 2: Lancer les tests pour vérifier qu'ils échouent**

Run: `cd worker && npm test -- webpush`
Expected: FAIL — `webpush.js` n'existe pas (import non résolu).

- [ ] **Step 3: Implémenter `webpush.js` (base64url + VAPID)**

Créer `worker/src/webpush.js` :

```javascript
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
```

- [ ] **Step 4: Créer le script de génération de clés VAPID**

Créer `worker/scripts/generate-vapid-keys.mjs` :

```javascript
// Génère une paire VAPID. Lancer : node scripts/generate-vapid-keys.mjs
// - VAPID_PUBLIC_KEY : à mettre dans wrangler.jsonc (vars) et le build front (VITE_VAPID_PUBLIC_KEY)
// - VAPID_PRIVATE_KEY : secret Cloudflare (wrangler secret put VAPID_PRIVATE_KEY), valeur = la ligne JSON

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey)

const b64url = (bytes) => Buffer.from(bytes).toString('base64url')

console.log('VAPID_PUBLIC_KEY  =', b64url(rawPub))
console.log('VAPID_PRIVATE_KEY =', JSON.stringify(privateJwk))
```

- [ ] **Step 5: Lancer les tests pour vérifier qu'ils passent**

Run: `cd worker && npm test -- webpush`
Expected: PASS (2 tests).

- [ ] **Step 6: Vérifier le script de génération**

Run: `cd worker && node scripts/generate-vapid-keys.mjs`
Expected: affiche deux lignes `VAPID_PUBLIC_KEY = ...` et `VAPID_PRIVATE_KEY = {"kty":"EC",...}`.

- [ ] **Step 7: Commit**

```bash
git add worker/src/webpush.js worker/scripts/generate-vapid-keys.mjs worker/test/webpush.test.js
git commit -m "feat(worker): module Web Push — base64url + VAPID JWT"
```

---

### Task 2: Module Web Push — chiffrement de payload + envoi

**Files:**
- Modify: `worker/src/webpush.js` (ajout `encryptPayload`, `sendPush`)
- Test: `worker/test/webpush.test.js` (ajout)

**Interfaces:**
- Consumes (Task 1): `b64urlToBytes`, `bytesToB64url`, `buildVapidAuth`.
- Produces:
  - `encryptPayload(payload: string|Uint8Array, keys: { p256dh: string, auth: string }): Promise<{ body: Uint8Array, headers: object }>` — corps `aes128gcm` (RFC 8291).
  - `sendPush(subscription: { endpoint, p256dh, auth }, payloadObj: object, vapid, opts?: { ttl?: number }): Promise<number>` — POST vers le service de push, renvoie le statut HTTP.

- [ ] **Step 1: Écrire le test qui échoue**

Ajouter à `worker/test/webpush.test.js` :

```javascript
import { encryptPayload } from '../src/webpush.js'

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
```

- [ ] **Step 2: Lancer le test pour vérifier qu'il échoue**

Run: `cd worker && npm test -- webpush`
Expected: FAIL — `encryptPayload` non exporté.

- [ ] **Step 3: Implémenter `encryptPayload` et `sendPush`**

Ajouter à la fin de `worker/src/webpush.js` :

```javascript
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
```

- [ ] **Step 4: Lancer les tests pour vérifier qu'ils passent**

Run: `cd worker && npm test -- webpush`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add worker/src/webpush.js worker/test/webpush.test.js
git commit -m "feat(worker): chiffrement de payload Web Push (aes128gcm) + envoi"
```

---

### Task 3: Migration D1 + routes d'abonnement push

**Files:**
- Create: `worker/migrations/0002_push_subscriptions.sql`
- Create: `worker/src/routes/push.js`
- Modify: `worker/src/index.js` (enregistrer `pushRoutes`)
- Modify: `worker/vitest.config.js` (bindings VAPID de test)
- Test: `worker/test/push.test.js`

**Interfaces:**
- Produces: routes `POST /api/push/subscribe`, `POST /api/push/unsubscribe`, `GET /api/push/public-key` ; table `push_subscriptions(id, device_id, endpoint, p256dh, auth, created_at)`.

- [ ] **Step 1: Créer la migration D1**

Créer `worker/migrations/0002_push_subscriptions.sql` :

```sql
CREATE TABLE push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX push_subscriptions_device_id_idx ON push_subscriptions(device_id);
```

(Les migrations sont auto-appliquées dans les tests via `readD1Migrations` dans `vitest.config.js` — aucun changement requis pour qu'elles soient prises en compte.)

- [ ] **Step 2: Ajouter les bindings VAPID de test**

Dans `worker/vitest.config.js`, étendre le bloc `bindings` (ligne 17) — valeurs factices suffisantes pour les tests (l'envoi réel est injecté/mocké) :

```javascript
        bindings: {
          TEST_MIGRATIONS: migrations,
          VAPID_PUBLIC_KEY: 'BTest_public_key_placeholder',
          VAPID_PRIVATE_KEY: '{"kty":"EC","crv":"P-256","d":"test","x":"test","y":"test"}',
          VAPID_SUBJECT: 'mailto:test@example.com'
        }
```

- [ ] **Step 3: Écrire les tests qui échouent**

Créer `worker/test/push.test.js` :

```javascript
import { test, expect } from 'vitest'
import { env } from 'cloudflare:test'
import app from '../src/index.js'

const sub = (n) => ({
  subscription: {
    endpoint: `https://push.example.com/sub-${n}`,
    keys: { p256dh: `p256dh-${n}`, auth: `auth-${n}` }
  }
})

test('GET /api/push/public-key renvoie la clé VAPID publique', async () => {
  const res = await app.request('/api/push/public-key', {}, env)
  expect(res.status).toBe(200)
  expect((await res.json()).key).toBe('BTest_public_key_placeholder')
})

test('subscribe enregistre un abonnement (upsert par endpoint)', async () => {
  const res = await app.request('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': 'dev-1' },
    body: JSON.stringify(sub('A'))
  }, env)
  expect(res.status).toBe(201)

  const row = await env.DB.prepare('SELECT device_id, p256dh FROM push_subscriptions WHERE endpoint = ?')
    .bind('https://push.example.com/sub-A').first()
  expect(row.device_id).toBe('dev-1')
  expect(row.p256dh).toBe('p256dh-A')

  // Re-subscribe même endpoint, device différent → upsert, pas de doublon.
  await app.request('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': 'dev-2' },
    body: JSON.stringify(sub('A'))
  }, env)
  const count = await env.DB.prepare('SELECT count(*) AS n FROM push_subscriptions WHERE endpoint = ?')
    .bind('https://push.example.com/sub-A').first()
  expect(count.n).toBe(1)
  const updated = await env.DB.prepare('SELECT device_id FROM push_subscriptions WHERE endpoint = ?')
    .bind('https://push.example.com/sub-A').first()
  expect(updated.device_id).toBe('dev-2')
})

test('unsubscribe supprime l\'abonnement', async () => {
  await app.request('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': 'dev-1' },
    body: JSON.stringify(sub('B'))
  }, env)

  const res = await app.request('/api/push/unsubscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: 'https://push.example.com/sub-B' })
  }, env)
  expect(res.status).toBe(204)

  const row = await env.DB.prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?')
    .bind('https://push.example.com/sub-B').first()
  expect(row).toBeNull()
})
```

- [ ] **Step 4: Lancer les tests pour vérifier qu'ils échouent**

Run: `cd worker && npm test -- push.test`
Expected: FAIL — routes `/api/push/*` inexistantes (404).

- [ ] **Step 5: Implémenter les routes push**

Créer `worker/src/routes/push.js` :

```javascript
import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'

export const pushRoutes = new Hono()

pushRoutes.get('/push/public-key', (c) => c.json({ key: c.env.VAPID_PUBLIC_KEY ?? null }))

pushRoutes.post('/push/subscribe', zValidator('json', z.object({
  subscription: z.object({
    endpoint: z.string().url(),
    keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) })
  })
})), async (c) => {
  const { subscription } = c.req.valid('json')
  const deviceId = c.req.header('X-Device-Id') ?? 'unknown'
  await c.env.DB.prepare(
    `INSERT INTO push_subscriptions (device_id, endpoint, p256dh, auth)
     VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(endpoint) DO UPDATE SET device_id = ?1, p256dh = ?3, auth = ?4`
  ).bind(deviceId, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth).run()
  return c.json({ ok: true }, 201)
})

pushRoutes.post('/push/unsubscribe', zValidator('json', z.object({
  endpoint: z.string().url()
})), async (c) => {
  await c.env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?')
    .bind(c.req.valid('json').endpoint).run()
  return c.body(null, 204)
})
```

- [ ] **Step 6: Enregistrer les routes**

Dans `worker/src/index.js`, ajouter l'import et la route. Après la ligne `import { itemRoutes } from './routes/items.js'` :

```javascript
import { pushRoutes } from './routes/push.js'
```

Après la ligne `app.route('/', itemRoutes)` :

```javascript
app.route('/', pushRoutes)
```

- [ ] **Step 7: Lancer les tests pour vérifier qu'ils passent**

Run: `cd worker && npm test -- push.test`
Expected: PASS (3 tests).

- [ ] **Step 8: Lancer la suite complète**

Run: `cd worker && npm test`
Expected: tous les tests PASSENT (webpush + push + sync + api), sortie sans nouvelle erreur.

- [ ] **Step 9: Commit**

```bash
git add worker/migrations/0002_push_subscriptions.sql worker/src/routes/push.js worker/src/index.js worker/vitest.config.js worker/test/push.test.js
git commit -m "feat(worker): table + routes d'abonnement push"
```

---

### Task 4: Fan-out push sur les mutations

**Files:**
- Modify: `worker/src/routes/helpers.js` (ajout `notifyPush`)
- Modify: `worker/src/routes/items.js` (appels `notifyPush`)
- Test: `worker/test/push.test.js` (ajout)

**Interfaces:**
- Consumes (Task 2): `sendPush(subscription, payloadObj, vapid)`.
- Consumes (Task 1, existant): `detail = { action, itemName }` calculé dans les routes items.
- Produces: `notifyPush(env, ctx, listId, detail, originatorDeviceId, sender = sendPush): Promise` — fait le fan-out (exclut l'émetteur, nettoie 404/410) ; planifie via `ctx.waitUntil` et renvoie la promesse (pour les tests).

- [ ] **Step 1: Écrire le test qui échoue**

Ajouter à `worker/test/push.test.js` :

```javascript
import { notifyPush } from '../src/routes/helpers.js'

const fakeCtx = () => ({ waitUntil() {} })

async function makeList(name) {
  const res = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name })
  }, env)
  return (await res.json()).id
}

async function addSub(n, deviceId) {
  await app.request('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId },
    body: JSON.stringify(sub(n))
  }, env)
}

test('notifyPush envoie à tous sauf l\'appareil émetteur', async () => {
  const listId = await makeList('Fanout')
  await addSub('FO1', 'emitter')
  await addSub('FO2', 'other')

  const calls = []
  const sender = async (s) => { calls.push(s.endpoint); return 201 }

  await notifyPush(env, fakeCtx(), listId, { action: 'item_added', itemName: 'Lait' }, 'emitter', sender)

  expect(calls).toEqual(['https://push.example.com/sub-FO2'])
})

test('notifyPush passe listName et action dans le payload', async () => {
  const listId = await makeList('MaListe')
  await addSub('FO3', 'other')

  let received = null
  const sender = async (s, payload) => { received = payload; return 201 }

  await notifyPush(env, fakeCtx(), listId, { action: 'item_deleted', itemName: 'Pain' }, 'someone-else', sender)

  expect(received).toMatchObject({ listId, listName: 'MaListe', action: 'item_deleted', itemName: 'Pain' })
})

test('notifyPush supprime les abonnements renvoyant 410', async () => {
  const listId = await makeList('Cleanup')
  await addSub('FO4', 'other')

  const sender = async () => 410
  await notifyPush(env, fakeCtx(), listId, { action: 'item_added', itemName: 'X' }, 'emitter', sender)

  const row = await env.DB.prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?')
    .bind('https://push.example.com/sub-FO4').first()
  expect(row).toBeNull()
})
```

- [ ] **Step 2: Lancer le test pour vérifier qu'il échoue**

Run: `cd worker && npm test -- push.test`
Expected: FAIL — `notifyPush` non exporté par `helpers.js`.

- [ ] **Step 3: Implémenter `notifyPush`**

Dans `worker/src/routes/helpers.js`, ajouter en haut l'import :

```javascript
import { sendPush } from '../webpush.js'
```

Puis ajouter à la fin du fichier :

```javascript
// Fan-out des notifications push à tous les appareils abonnés, sauf l'émetteur.
// Best-effort : planifié via ctx.waitUntil, ne fait jamais échouer la mutation.
// Renvoie la promesse de travail (utile aux tests). `sender` injectable pour les tests.
export function notifyPush(env, ctx, listId, detail, originatorDeviceId, sender = sendPush) {
  const work = (async () => {
    if (!env.VAPID_PRIVATE_KEY) return
    try {
      const list = await env.DB.prepare('SELECT name FROM lists WHERE id = ?').bind(listId).first()
      if (!list) return

      const query = originatorDeviceId
        ? env.DB.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE device_id != ?').bind(originatorDeviceId)
        : env.DB.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions')
      const { results } = await query.all()
      if (!results || results.length === 0) return

      const payload = { listId, listName: list.name, action: detail.action, itemName: detail.itemName ?? null }
      const vapid = { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT }

      await Promise.all(results.map(async (s) => {
        try {
          const status = await sender(s, payload, vapid)
          if (status === 404 || status === 410) {
            await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(s.endpoint).run()
          }
        } catch {
          // best-effort par abonnement
        }
      }))
    } catch {
      // best-effort global
    }
  })()
  ctx.waitUntil(work)
  return work
}
```

- [ ] **Step 4: Câbler `notifyPush` dans les routes items**

Dans `worker/src/routes/items.js`, importer `notifyPush` (modifier la ligne d'import des helpers) :

```javascript
import { intId, serializeItem, notifyList, notifyPush } from './helpers.js'
```

POST (`/lists/:id/items`) — juste après `await notifyList(c.env, listId, c.req.header('X-Client-Id'), { action: 'item_added', itemName: name })`, ajouter :

```javascript
  notifyPush(c.env, c.executionCtx, listId, { action: 'item_added', itemName: name }, c.req.header('X-Device-Id'))
```

PATCH (`/items/:id`) — après le bloc qui calcule `checkedOnly`/`detail` et appelle `notifyList`, ajouter (push uniquement pour une vraie édition) :

```javascript
  if (!checkedOnly) notifyPush(c.env, c.executionCtx, row.list_id, detail, c.req.header('X-Device-Id'))
```

DELETE (`/items/:id`) — juste après `await notifyList(c.env, item.list_id, c.req.header('X-Client-Id'), { action: 'item_deleted', itemName: item.name })`, ajouter :

```javascript
  notifyPush(c.env, c.executionCtx, item.list_id, { action: 'item_deleted', itemName: item.name }, c.req.header('X-Device-Id'))
```

- [ ] **Step 5: Lancer la suite complète**

Run: `cd worker && npm test`
Expected: tous les tests PASSENT (les 3 nouveaux fan-out + existants). La distinction `item_checked` reste sans push (vérifiée indirectement : pas d'appel `notifyPush` dans la branche cochée).

- [ ] **Step 6: Commit**

```bash
git add worker/src/routes/helpers.js worker/src/routes/items.js worker/test/push.test.js
git commit -m "feat(worker): fan-out des push sur ajout/modif/suppression d'article"
```

---

### Task 5: Front — identifiant d'appareil persistant

**Files:**
- Modify: `frontend/src/api.js`

**Interfaces:**
- Produces: export `deviceId: string` (UUID persistant en localStorage) ; en-tête `X-Device-Id` ajouté aux mutations.

- [ ] **Step 1: Ajouter `deviceId` et l'en-tête**

Dans `frontend/src/api.js`, après la déclaration `export const clientId = crypto.randomUUID()` (ligne 5), ajouter :

```javascript
// Identifiant STABLE de l'appareil (persisté), distinct du clientId par onglet.
// Sert à exclure l'appareil émetteur des notifications push.
export const deviceId = (() => {
  let id = null
  try {
    id = localStorage.getItem('deviceId')
    if (!id) { id = crypto.randomUUID(); localStorage.setItem('deviceId', id) }
  } catch {
    id = crypto.randomUUID()
  }
  return id
})()
```

Dans la fonction `request`, remplacer la ligne `if (method !== 'GET') headers['X-Client-Id'] = clientId` par :

```javascript
  if (method !== 'GET') {
    headers['X-Client-Id'] = clientId
    headers['X-Device-Id'] = deviceId
  }
```

- [ ] **Step 2: Vérifier le build**

Run: `cd frontend && npm run build`
Expected: build réussit sans erreur.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/api.js
git commit -m "feat(front): identifiant d'appareil persistant + en-tête X-Device-Id"
```

---

### Task 6: Front — handler push dans le service worker

**Files:**
- Create: `frontend/public/push-sw.js`
- Modify: `frontend/vite.config.js` (workbox `importScripts`)

**Interfaces:**
- Consumes: payload push `{ listId, listName, action, itemName }` produit par Task 4.
- Produces: handlers `push` et `notificationclick` dans le service worker généré.

- [ ] **Step 1: Créer le handler push**

Créer `frontend/public/push-sw.js` :

```javascript
/* Importé dans le service worker généré par Workbox (voir vite.config.js).
   Affiche une notification système pour chaque push reçu et ouvre la liste au clic. */

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = {} }

  const verbs = { item_added: 'ajouté', item_updated: 'modifié', item_deleted: 'supprimé' }
  const icons = { item_added: '🛒', item_updated: '✏️', item_deleted: '🗑️' }
  const verb = verbs[data.action] || 'mis à jour'
  const icon = icons[data.action] || '🔔'
  const title = data.listName || 'Courses'
  const body = data.itemName ? `${icon} ${data.itemName} ${verb}` : 'Liste mise à jour'

  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: data.listId ? `list-${data.listId}` : 'courses',
    data: { listId: data.listId }
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const listId = event.notification.data && event.notification.data.listId
  const url = listId ? `/lists/${listId}/courses` : '/'

  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const c of wins) {
      if ('focus' in c) {
        if ('navigate' in c) { try { await c.navigate(url) } catch {} }
        return c.focus()
      }
    }
    if (self.clients.openWindow) return self.clients.openWindow(url)
  })())
})
```

- [ ] **Step 2: Importer le handler dans le service worker généré**

Dans `frontend/vite.config.js`, dans le bloc `workbox` (après `navigateFallbackDenylist`, ligne 28), ajouter la clé `importScripts` :

```javascript
      workbox: {
        importScripts: ['push-sw.js'],
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
```

- [ ] **Step 3: Vérifier le build et la présence du handler**

Run: `cd frontend && npm run build && grep -c "importScripts" dist/sw.js && ls dist/push-sw.js`
Expected: build OK ; `grep` renvoie un nombre ≥ 1 ; `dist/push-sw.js` existe.

- [ ] **Step 4: Commit**

```bash
git add frontend/public/push-sw.js frontend/vite.config.js
git commit -m "feat(front): handler push + notificationclick dans le service worker"
```

---

### Task 7: Front — composable usePush + interrupteur d'activation

**Files:**
- Create: `frontend/src/composables/usePush.js`
- Modify: `frontend/src/views/HomeView.vue`
- Create: `docs/push-deploy.md` (procédure de déploiement VAPID)

**Interfaces:**
- Consumes (Task 5): `deviceId` via les en-têtes API (transparent) ; routes push de Task 3 ; clé `VITE_VAPID_PUBLIC_KEY`.
- Produces: composable `usePush()` → `{ isSupported, permission, enabled, busy, enable, disable }`.

- [ ] **Step 1: Créer le composable `usePush`**

Créer `frontend/src/composables/usePush.js` :

```javascript
import { ref } from 'vue'
import { deviceId } from '../api.js'

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY ?? ''

function b64urlToUint8(s) {
  const t = s.replace(/-/g, '+').replace(/_/g, '/')
  const pad = '='.repeat((4 - (t.length % 4)) % 4)
  const bin = atob(t + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function apiPush(path, body) {
  await fetch(`${import.meta.env.VITE_API_URL ?? ''}/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId },
    body: JSON.stringify(body)
  })
}

export function usePush() {
  const isSupported = ref('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)
  const permission = ref(isSupported.value ? Notification.permission : 'denied')
  const enabled = ref(false)
  const busy = ref(false)

  async function refresh() {
    if (!isSupported.value) return
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    enabled.value = !!sub
    permission.value = Notification.permission
  }

  async function enable() {
    if (!isSupported.value || busy.value) return
    busy.value = true
    try {
      const perm = await Notification.requestPermission()
      permission.value = perm
      if (perm !== 'granted') return
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: b64urlToUint8(VAPID_PUBLIC_KEY)
      })
      const json = sub.toJSON()
      await apiPush('/push/subscribe', { subscription: { endpoint: json.endpoint, keys: json.keys } })
      enabled.value = true
    } finally {
      busy.value = false
    }
  }

  async function disable() {
    if (!isSupported.value || busy.value) return
    busy.value = true
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()
      if (sub) {
        await apiPush('/push/unsubscribe', { endpoint: sub.endpoint })
        await sub.unsubscribe()
      }
      enabled.value = false
    } finally {
      busy.value = false
    }
  }

  return { isSupported, permission, enabled, busy, enable, disable, refresh }
}
```

- [ ] **Step 2: Ajouter l'interrupteur dans HomeView**

Dans `frontend/src/views/HomeView.vue` :

(a) Dans `<script setup>`, après `import SheetModal from '../components/SheetModal.vue'` (ligne 6), ajouter :

```javascript
import { usePush } from '../composables/usePush.js'
```

(b) Après `const router = useRouter()` (ligne 8), ajouter :

```javascript
const push = usePush()
onMounted(() => { push.refresh() })

async function toggleNotifications() {
  try {
    if (push.enabled.value) {
      await push.disable()
      showToast('🔕 Notifications désactivées')
    } else {
      await push.enable()
      if (push.permission.value === 'granted') showToast('🔔 Notifications activées')
      else showToast('Autorisation refusée')
    }
  } catch {
    showToast('Erreur, réessayez')
  }
}
```

(c) Dans le template, dans `<header class="page-head">`, juste avant le bouton « Gérer les rayons » (ligne 92), ajouter le bouton cloche (affiché seulement si supporté) :

```html
      <button
        v-if="push.isSupported.value"
        class="btn-round"
        :aria-label="push.enabled.value ? 'Désactiver les notifications' : 'Activer les notifications'"
        :disabled="push.busy.value"
        @click="toggleNotifications"
      >
        {{ push.enabled.value ? '🔔' : '🔕' }}
      </button>
```

- [ ] **Step 3: Documenter le déploiement VAPID**

Créer `docs/push-deploy.md` :

```markdown
# Déploiement des notifications push

## 1. Générer les clés VAPID (une seule fois)

    cd worker && node scripts/generate-vapid-keys.mjs

Notez les deux valeurs affichées.

## 2. Configurer le worker

- Ajouter dans `worker/wrangler.jsonc` un bloc `vars` :

      "vars": {
        "VAPID_PUBLIC_KEY": "<VAPID_PUBLIC_KEY>",
        "VAPID_SUBJECT": "mailto:votre-email@exemple.com"
      }

- Enregistrer la clé privée en secret :

      cd worker && npx wrangler secret put VAPID_PRIVATE_KEY
      # coller la valeur JSON VAPID_PRIVATE_KEY

## 3. Configurer le build front

Créer `frontend/.env` (ou variable de build) :

    VITE_VAPID_PUBLIC_KEY=<VAPID_PUBLIC_KEY>

## 4. Appliquer la migration D1 en production

    cd worker && npx wrangler d1 migrations apply courses --remote

## 5. Déployer

    cd frontend && npm run build
    cd ../worker && npm run deploy

## iOS

Le push ne fonctionne que si la PWA est **ajoutée à l'écran d'accueil** (Safari ≥ 16.4),
et l'utilisateur doit appuyer sur l'interrupteur 🔕 pour autoriser (geste utilisateur requis).
```

- [ ] **Step 4: Vérifier le build**

Run: `cd frontend && npm run build`
Expected: build réussit sans erreur ni warning.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/composables/usePush.js frontend/src/views/HomeView.vue docs/push-deploy.md
git commit -m "feat(front): composable usePush + interrupteur de notifications"
```

---

## Self-Review

**Spec coverage :**
- `deviceId` persistant + `X-Device-Id` → Task 5. ✓
- Table `push_subscriptions` + migration → Task 3. ✓
- Clés VAPID (génération, public embarqué, privé secret, sujet) → Task 1 (script) + Task 7 (doc déploiement) + Task 3 (vars de test). ✓
- Endpoints subscribe/unsubscribe/public-key → Task 3. ✓
- Module `webpush.js` (VAPID JWT, encryptPayload, sendPush) → Tasks 1-2. ✓
- Fan-out `notifyPush` (exclusion émetteur, payload, cleanup 404/410, waitUntil, best-effort) → Task 4. ✓
- Câblage routes items (add/update non-checked/delete, pas item_checked) → Task 4. ✓
- Service worker `push` + `notificationclick` + `importScripts` → Task 6. ✓
- Composable `usePush` + interrupteur global HomeView → Task 7. ✓
- Contraintes iOS documentées → Task 7 (`docs/push-deploy.md`) + commentaires. ✓
- Tests worker (webpush, endpoints, fan-out) → Tasks 1-4. Front : build + vérif manuelle. ✓

**Placeholder scan :** aucun TBD/TODO ; tout le code est fourni. Les valeurs VAPID réelles sont générées au déploiement (Task 7 doc), pas des placeholders de code.

**Type consistency :**
- `sendPush(subscription, payloadObj, vapid)` cohérent entre Task 2 (définition) et Task 4 (appel via `sender`/défaut).
- `notifyPush(env, ctx, listId, detail, originatorDeviceId, sender)` cohérent entre Task 4 (définition) et appels routes.
- `encryptPayload(payload, { p256dh, auth })` / `buildVapidAuth(endpoint, { publicKey, privateKey, subject })` cohérents Tasks 1-2-4.
- Payload `{ listId, listName, action, itemName }` identique entre Task 4 (production) et Task 6 (consommation SW).
- `deviceId` exporté Task 5, consommé Task 7. Clé `VITE_VAPID_PUBLIC_KEY` posée Task 7 (front) et alignée avec `VAPID_PUBLIC_KEY` worker (Task 3 test / Task 7 doc).
- En-têtes `X-Device-Id` : émis Task 5 (mutations) et Task 7 (subscribe/unsubscribe), lus Task 3 (subscribe) et Task 4 (fan-out).
