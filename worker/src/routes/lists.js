import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId, serializeItem, notifyList } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(200)

export const listRoutes = new Hono()

listRoutes.get('/lists', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT l.id, l.name, l.created_at,
            count(i.id) AS total_items,
            count(i.id) FILTER (WHERE i.checked) AS checked_items
     FROM lists l
     LEFT JOIN items i ON i.list_id = l.id
     GROUP BY l.id
     ORDER BY l.created_at DESC, l.id DESC`
  ).all()
  return c.json(results)
})

listRoutes.get('/products/popular', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT
       (SELECT i2.name FROM items i2
          WHERE lower(trim(i2.name)) = g.norm
          ORDER BY i2.id DESC LIMIT 1) AS name,
       (SELECT i3.section_id FROM items i3
          WHERE lower(trim(i3.name)) = g.norm AND i3.section_id IS NOT NULL
          GROUP BY i3.section_id ORDER BY count(*) DESC LIMIT 1) AS section_id,
       g.list_count
     FROM (
       SELECT lower(trim(name)) AS norm, count(DISTINCT list_id) AS list_count
       FROM items
       GROUP BY norm
     ) g
     ORDER BY g.list_count DESC, name
     LIMIT 30`
  ).all()
  return c.json(results)
})

listRoutes.post('/lists', zValidator('json', z.object({ name: nameSchema })), async (c) => {
  const { name } = c.req.valid('json')
  const row = await c.env.DB.prepare(
    'INSERT INTO lists (name) VALUES (?) RETURNING id, name, created_at'
  ).bind(name).first()
  return c.json(row, 201)
})

listRoutes.get('/lists/:id', async (c) => {
  const id = intId(c)
  const list = id && await c.env.DB.prepare(
    'SELECT id, name, created_at FROM lists WHERE id = ?'
  ).bind(id).first()
  if (!list) return c.json({ error: 'Liste introuvable' }, 404)

  const { results } = await c.env.DB.prepare(
    `SELECT i.id, i.name, i.quantity, i.checked, i.position, i.price_cents,
            i.section_id, s.name AS section_name, coalesce(s.position, 9999) AS section_position
     FROM items i
     LEFT JOIN sections s ON s.id = i.section_id
     WHERE i.list_id = ?
     ORDER BY coalesce(s.position, 9999), i.position, i.id`
  ).bind(id).all()
  return c.json({ ...list, items: results.map(serializeItem) })
})

listRoutes.get('/lists/:id/ws', (c) => {
  const id = intId(c)
  if (!id) return c.json({ error: 'Liste introuvable' }, 404)
  const stub = c.env.LIST_HUB.getByName(String(id))
  return stub.fetch(c.req.raw)
})

listRoutes.patch('/lists/:id', zValidator('json', z.object({ name: nameSchema })), async (c) => {
  const id = intId(c)
  const { name } = c.req.valid('json')
  const row = id && await c.env.DB.prepare(
    'UPDATE lists SET name = ? WHERE id = ? RETURNING id, name, created_at'
  ).bind(name, id).first()
  if (!row) return c.json({ error: 'Liste introuvable' }, 404)
  await notifyList(c.env, id, c.req.header('X-Client-Id'))
  return c.json(row)
})

listRoutes.delete('/lists/:id', async (c) => {
  const id = intId(c)
  const result = id && await c.env.DB.prepare('DELETE FROM lists WHERE id = ?').bind(id).run()
  if (!result || result.meta.changes === 0) return c.json({ error: 'Liste introuvable' }, 404)
  await notifyList(c.env, id, c.req.header('X-Client-Id'))
  return c.body(null, 204)
})

listRoutes.post('/lists/:id/duplicate', zValidator('json', z.object({
  name: nameSchema.optional()
})), async (c) => {
  const id = intId(c)
  const source = id && await c.env.DB.prepare('SELECT id, name FROM lists WHERE id = ?').bind(id).first()
  if (!source) return c.json({ error: 'Liste introuvable' }, 404)

  const newName = c.req.valid('json').name || `${source.name} (copie)`
  const db = c.env.DB
  // Pas de transactions interactives dans D1 : batch() est atomique.
  // AUTOINCREMENT garantit que max(id) est la liste insérée par le 1er statement.
  const results = await db.batch([
    db.prepare('INSERT INTO lists (name) VALUES (?)').bind(newName),
    db.prepare(
      `INSERT INTO items (list_id, section_id, name, quantity, checked, position, price_cents)
       SELECT (SELECT max(id) FROM lists), section_id, name, quantity, 0, position, price_cents
       FROM items WHERE list_id = ?`
    ).bind(source.id),
    db.prepare('SELECT id, name, created_at FROM lists ORDER BY id DESC LIMIT 1')
  ])
  return c.json(results[2].results[0], 201)
})
