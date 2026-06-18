import { test, expect, beforeEach } from 'vitest'
import { env } from 'cloudflare:test'
import app from '../src/index.js'
import { notifyPush } from '../src/routes/helpers.js'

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

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM push_subscriptions').run()
})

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
