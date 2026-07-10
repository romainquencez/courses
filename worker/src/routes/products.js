import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(200)
const priceSchema = z.number().int().min(0).max(100_000_000).nullable()

export const productRoutes = new Hono()

productRoutes.get('/products', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.name, p.section_id, s.name AS section_name, p.price_cents,
            count(DISTINCT i.list_id) AS list_count
     FROM products p
     LEFT JOIN sections s ON s.id = p.section_id
     LEFT JOIN items i ON i.product_id = p.id
     GROUP BY p.id
     ORDER BY list_count DESC, p.name COLLATE NOCASE`
  ).all()
  return c.json(results)
})

productRoutes.patch('/products/:id', zValidator('json', z.object({
  name: nameSchema.optional(),
  section_id: z.number().int().nullable().optional(),
  price_cents: priceSchema.optional()
})), async (c) => {
  const id = intId(c)
  const product = id && await c.env.DB.prepare('SELECT id FROM products WHERE id = ?').bind(id).first()
  if (!product) return c.json({ error: 'Produit introuvable' }, 404)

  const body = c.req.valid('json')
  let targetId = id
  let existing = null
  if (body.name !== undefined) {
    existing = await c.env.DB.prepare(
      'SELECT id FROM products WHERE lower(trim(name)) = lower(trim(?)) AND id != ?'
    ).bind(body.name, id).first()
    if (existing) targetId = existing.id
  }

  const updateStatement = c.env.DB.prepare(
    `UPDATE products SET
       name = coalesce(?1, name),
       section_id = CASE WHEN ?2 THEN ?3 ELSE section_id END,
       price_cents = CASE WHEN ?4 THEN ?5 ELSE price_cents END
     WHERE id = ?6
     RETURNING id, name, section_id, price_cents`
  ).bind(
    body.name ?? null,
    Object.hasOwn(body, 'section_id') ? 1 : 0,
    body.section_id ?? null,
    Object.hasOwn(body, 'price_cents') ? 1 : 0,
    body.price_cents ?? null,
    targetId
  )

  if (existing) {
    // Fusion : les articles sont rattachés au produit cible, le doublon disparaît et les
    // champs sont appliqués dans le même batch pour que l'ensemble reste atomique.
    const results = await c.env.DB.batch([
      c.env.DB.prepare('UPDATE items SET product_id = ? WHERE product_id = ?').bind(existing.id, id),
      c.env.DB.prepare('DELETE FROM products WHERE id = ?').bind(id),
      updateStatement
    ])
    return c.json(results[2].results[0])
  }

  const row = await updateStatement.first()
  return c.json(row)
})
