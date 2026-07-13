import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(100)

// L'unicité est garantie par l'index stores_name_norm_idx : tenter l'écriture
// et traduire la violation en 409 reste atomique (pas de course SELECT/INSERT).
const isUniqueViolation = (err) => String(err?.message ?? err).includes('UNIQUE constraint failed')

export const storeRoutes = new Hono()

storeRoutes.get('/stores', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, name FROM stores ORDER BY name COLLATE NOCASE, id'
  ).all()
  return c.json(results)
})

storeRoutes.post('/stores', zValidator('json', z.object({ name: nameSchema })), async (c) => {
  const { name } = c.req.valid('json')
  try {
    const row = await c.env.DB.prepare(
      'INSERT INTO stores (name) VALUES (?) RETURNING id, name'
    ).bind(name).first()
    return c.json(row, 201)
  } catch (err) {
    if (isUniqueViolation(err)) return c.json({ error: 'Ce magasin existe déjà' }, 409)
    throw err
  }
})

storeRoutes.patch('/stores/:id', zValidator('json', z.object({ name: nameSchema })), async (c) => {
  const id = intId(c)
  const { name } = c.req.valid('json')
  try {
    const row = id && await c.env.DB.prepare(
      'UPDATE stores SET name = ? WHERE id = ? RETURNING id, name'
    ).bind(name, id).first()
    if (!row) return c.json({ error: 'Magasin introuvable' }, 404)
    return c.json(row)
  } catch (err) {
    if (isUniqueViolation(err)) return c.json({ error: 'Ce magasin existe déjà' }, 409)
    throw err
  }
})

storeRoutes.delete('/stores/:id', async (c) => {
  const id = intId(c)
  const result = id && await c.env.DB.prepare('DELETE FROM stores WHERE id = ?').bind(id).run()
  if (!result || result.meta.changes === 0) return c.json({ error: 'Magasin introuvable' }, 404)
  return c.body(null, 204)
})
