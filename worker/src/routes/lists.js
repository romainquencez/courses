import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId, serializeItem } from './helpers.js'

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
    `SELECT i.id, i.name, i.quantity, i.checked, i.position,
            i.section_id, s.name AS section_name, coalesce(s.position, 9999) AS section_position
     FROM items i
     LEFT JOIN sections s ON s.id = i.section_id
     WHERE i.list_id = ?
     ORDER BY coalesce(s.position, 9999), i.position, i.id`
  ).bind(id).all()
  return c.json({ ...list, items: results.map(serializeItem) })
})

listRoutes.patch('/lists/:id', zValidator('json', z.object({ name: nameSchema })), async (c) => {
  const id = intId(c)
  const { name } = c.req.valid('json')
  const row = id && await c.env.DB.prepare(
    'UPDATE lists SET name = ? WHERE id = ? RETURNING id, name, created_at'
  ).bind(name, id).first()
  if (!row) return c.json({ error: 'Liste introuvable' }, 404)
  return c.json(row)
})

listRoutes.delete('/lists/:id', async (c) => {
  const id = intId(c)
  const result = id && await c.env.DB.prepare('DELETE FROM lists WHERE id = ?').bind(id).run()
  if (!result || result.meta.changes === 0) return c.json({ error: 'Liste introuvable' }, 404)
  return c.body(null, 204)
})
