import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId, serializeItem, notifyList, notifyPush } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(200)
const quantitySchema = z.string().trim().max(50)
// Prix en centimes : évite les flottants ; null = pas de prix.
const priceSchema = z.number().int().min(0).max(100_000_000).nullable()

// Récupère l'ExecutionContext de façon défensive (absent dans certains contextes de test).
const safeCtx = (c) => { try { return c.executionCtx } catch { return { waitUntil() {} } } }

export const itemRoutes = new Hono()

itemRoutes.post('/lists/:id/items', zValidator('json', z.object({
  name: nameSchema,
  quantity: quantitySchema.optional(),
  section_id: z.number().int().nullable().optional(),
  price_cents: priceSchema.optional()
})), async (c) => {
  const listId = intId(c)
  const list = listId && await c.env.DB.prepare('SELECT id FROM lists WHERE id = ?').bind(listId).first()
  if (!list) return c.json({ error: 'Liste introuvable' }, 404)

  const { name, quantity = '', section_id = null, price_cents = null } = c.req.valid('json')
  const row = await c.env.DB.prepare(
    `INSERT INTO items (list_id, section_id, name, quantity, price_cents, position)
     VALUES (?1, ?2, ?3, ?4, ?5,
             (SELECT coalesce(max(position), -1) + 1 FROM items WHERE list_id = ?1))
     RETURNING id, list_id, section_id, name, quantity, checked, position, price_cents`
  ).bind(listId, section_id, name, quantity, price_cents).first()
  await notifyList(c.env, listId, c.req.header('X-Client-Id'), { action: 'item_added', itemName: name })
  notifyPush(c.env, safeCtx(c), listId, { action: 'item_added', itemName: name }, c.req.header('X-Device-Id'))
  return c.json(serializeItem(row), 201)
})

itemRoutes.patch('/items/:id', zValidator('json', z.object({
  name: nameSchema.optional(),
  quantity: quantitySchema.optional(),
  section_id: z.number().int().nullable().optional(),
  checked: z.boolean().optional(),
  price_cents: priceSchema.optional()
})), async (c) => {
  const id = intId(c)
  const body = c.req.valid('json')
  const { name, quantity, section_id, checked, price_cents } = body
  const row = id && await c.env.DB.prepare(
    `UPDATE items SET
       name = coalesce(?1, name),
       quantity = coalesce(?2, quantity),
       section_id = CASE WHEN ?3 THEN ?4 ELSE section_id END,
       checked = coalesce(?5, checked),
       price_cents = CASE WHEN ?6 THEN ?7 ELSE price_cents END
     WHERE id = ?8
     RETURNING id, list_id, section_id, name, quantity, checked, position, price_cents`
  ).bind(
    name ?? null,
    quantity ?? null,
    Object.hasOwn(body, 'section_id') ? 1 : 0,
    section_id ?? null,
    checked === undefined ? null : Number(checked),
    Object.hasOwn(body, 'price_cents') ? 1 : 0,
    price_cents ?? null,
    id
  ).first()
  if (!row) return c.json({ error: 'Article introuvable' }, 404)
  // checked seul (sans name/quantity/section_id/price_cents) = cocher/décocher : resync sans notif.
  const checkedOnly = checked !== undefined
    && name === undefined && quantity === undefined
    && !Object.hasOwn(body, 'section_id') && !Object.hasOwn(body, 'price_cents')
  const detail = checkedOnly
    ? { action: 'item_checked' }
    : { action: 'item_updated', itemName: row.name }
  await notifyList(c.env, row.list_id, c.req.header('X-Client-Id'), detail)
  if (!checkedOnly) notifyPush(c.env, safeCtx(c), row.list_id, detail, c.req.header('X-Device-Id'))
  return c.json(serializeItem(row))
})

itemRoutes.delete('/items/:id', async (c) => {
  const id = intId(c)
  const item = id && await c.env.DB.prepare('SELECT list_id, name FROM items WHERE id = ?').bind(id).first()
  if (!item) return c.json({ error: 'Article introuvable' }, 404)
  await c.env.DB.prepare('DELETE FROM items WHERE id = ?').bind(id).run()
  await notifyList(c.env, item.list_id, c.req.header('X-Client-Id'), { action: 'item_deleted', itemName: item.name })
  notifyPush(c.env, safeCtx(c), item.list_id, { action: 'item_deleted', itemName: item.name }, c.req.header('X-Device-Id'))
  return c.body(null, 204)
})
