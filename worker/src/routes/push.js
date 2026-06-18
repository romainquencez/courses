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
