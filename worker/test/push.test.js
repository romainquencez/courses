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
