import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId, serializeItem, notifyList, notifyPush, ITEM_SELECT, findOrCreateProduct } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(200)
const quantitySchema = z.string().trim().max(50)
// Prix en centimes : évite les flottants ; null = pas de prix.
const priceSchema = z.number().int().min(0).max(100_000_000).nullable()

// Récupère l'ExecutionContext de façon défensive (absent dans certains contextes de test).
const safeCtx = (c) => { try { return c.executionCtx } catch { return { waitUntil() {} } } }

export const itemRoutes = new Hono()

itemRoutes.post('/lists/:id/items', zValidator('json', z.object({
  product_id: z.number().int().positive().optional(),
  name: nameSchema.optional(),
  quantity: quantitySchema.optional(),
  section_id: z.number().int().nullable().optional(),
  price_cents: priceSchema.optional()
}).refine((b) => b.product_id !== undefined || b.name !== undefined, {
  message: 'name ou product_id requis'
})), async (c) => {
  const listId = intId(c)
  const list = listId && await c.env.DB.prepare('SELECT id FROM lists WHERE id = ?').bind(listId).first()
  if (!list) return c.json({ error: 'Liste introuvable' }, 404)

  const { product_id, name, quantity = '', section_id = null, price_cents = null } = c.req.valid('json')
  let productId
  // Si product_id et name sont fournis ensemble, product_id est prioritaire : les autres champs produit sont ignorés.
  if (product_id !== undefined) {
    const product = await c.env.DB.prepare('SELECT id FROM products WHERE id = ?').bind(product_id).first()
    if (!product) return c.json({ error: 'Produit introuvable' }, 404)
    productId = product.id
  } else {
    productId = await findOrCreateProduct(c.env.DB, name, section_id, price_cents)
  }
  const inserted = await c.env.DB.prepare(
    `INSERT INTO items (list_id, product_id, quantity, position)
     VALUES (?1, ?2, ?3,
             (SELECT coalesce(max(position), -1) + 1 FROM items WHERE list_id = ?1))
     RETURNING id`
  ).bind(listId, productId, quantity).first()
  const row = await c.env.DB.prepare(`${ITEM_SELECT} WHERE i.id = ?`).bind(inserted.id).first()
  // Le produit peut avoir disparu entre l'INSERT et ce re-SELECT (ex. fusion concurrente).
  if (!row) return c.json({ error: 'Produit introuvable' }, 404)
  await notifyList(c.env, listId, c.req.header('X-Client-Id'), { action: 'item_added', itemName: row.name })
  notifyPush(c.env, safeCtx(c), listId, { action: 'item_added', itemName: row.name }, c.req.header('X-Device-Id'))
  return c.json(serializeItem(row), 201)
})

itemRoutes.patch('/items/:id', zValidator('json', z.object({
  quantity: quantitySchema.optional(),
  checked: z.boolean().optional()
  // .strict() : un ancien front envoyant encore name/section_id/price_cents doit recevoir 400, pas une prise en compte partielle silencieuse.
}).strict()), async (c) => {
  const id = intId(c)
  const { quantity, checked } = c.req.valid('json')
  const updated = id && await c.env.DB.prepare(
    `UPDATE items SET
       quantity = coalesce(?1, quantity),
       checked = coalesce(?2, checked)
     WHERE id = ?3
     RETURNING id`
  ).bind(
    quantity ?? null,
    checked === undefined ? null : Number(checked),
    id
  ).first()
  if (!updated) return c.json({ error: 'Article introuvable' }, 404)
  const row = await c.env.DB.prepare(`${ITEM_SELECT} WHERE i.id = ?`).bind(id).first()
  // Item ou produit disparu entre l'UPDATE et ce re-SELECT (ex. fusion concurrente).
  if (!row) return c.json({ error: 'Article introuvable' }, 404)
  // checked seul (sans quantity) = cocher/décocher : resync sans notif.
  const checkedOnly = checked !== undefined && quantity === undefined
  const detail = checkedOnly
    ? { action: 'item_checked' }
    : { action: 'item_updated', itemName: row.name }
  await notifyList(c.env, row.list_id, c.req.header('X-Client-Id'), detail)
  if (!checkedOnly) notifyPush(c.env, safeCtx(c), row.list_id, detail, c.req.header('X-Device-Id'))
  return c.json(serializeItem(row))
})

itemRoutes.delete('/items/:id', async (c) => {
  const id = intId(c)
  const item = id && await c.env.DB.prepare(
    'SELECT i.list_id, p.name FROM items i JOIN products p ON p.id = i.product_id WHERE i.id = ?'
  ).bind(id).first()
  if (!item) return c.json({ error: 'Article introuvable' }, 404)
  await c.env.DB.prepare('DELETE FROM items WHERE id = ?').bind(id).run()
  await notifyList(c.env, item.list_id, c.req.header('X-Client-Id'), { action: 'item_deleted', itemName: item.name })
  notifyPush(c.env, safeCtx(c), item.list_id, { action: 'item_deleted', itemName: item.name }, c.req.header('X-Device-Id'))
  return c.body(null, 204)
})
