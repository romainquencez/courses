import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId, serializeItem } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(200)
const quantitySchema = z.string().trim().max(50)

export const itemRoutes = new Hono()

itemRoutes.post('/lists/:id/items', zValidator('json', z.object({
  name: nameSchema,
  quantity: quantitySchema.optional(),
  section_id: z.number().int().nullable().optional()
})), async (c) => {
  const listId = intId(c)
  const list = listId && await c.env.DB.prepare('SELECT id FROM lists WHERE id = ?').bind(listId).first()
  if (!list) return c.json({ error: 'Liste introuvable' }, 404)

  const { name, quantity = '', section_id = null } = c.req.valid('json')
  const row = await c.env.DB.prepare(
    `INSERT INTO items (list_id, section_id, name, quantity, position)
     VALUES (?1, ?2, ?3, ?4,
             (SELECT coalesce(max(position), -1) + 1 FROM items WHERE list_id = ?1))
     RETURNING id, list_id, section_id, name, quantity, checked, position`
  ).bind(listId, section_id, name, quantity).first()
  return c.json(serializeItem(row), 201)
})

itemRoutes.patch('/items/:id', zValidator('json', z.object({
  name: nameSchema.optional(),
  quantity: quantitySchema.optional(),
  section_id: z.number().int().nullable().optional(),
  checked: z.boolean().optional()
})), async (c) => {
  const id = intId(c)
  const body = c.req.valid('json')
  const { name, quantity, section_id, checked } = body
  const row = id && await c.env.DB.prepare(
    `UPDATE items SET
       name = coalesce(?1, name),
       quantity = coalesce(?2, quantity),
       section_id = CASE WHEN ?3 THEN ?4 ELSE section_id END,
       checked = coalesce(?5, checked)
     WHERE id = ?6
     RETURNING id, list_id, section_id, name, quantity, checked, position`
  ).bind(
    name ?? null,
    quantity ?? null,
    Object.hasOwn(body, 'section_id') ? 1 : 0,
    section_id ?? null,
    checked === undefined ? null : Number(checked),
    id
  ).first()
  if (!row) return c.json({ error: 'Article introuvable' }, 404)
  return c.json(serializeItem(row))
})

itemRoutes.delete('/items/:id', async (c) => {
  const id = intId(c)
  const result = id && await c.env.DB.prepare('DELETE FROM items WHERE id = ?').bind(id).run()
  if (!result || result.meta.changes === 0) return c.json({ error: 'Article introuvable' }, 404)
  return c.body(null, 204)
})
