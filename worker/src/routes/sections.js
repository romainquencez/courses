import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(100)

export const sectionRoutes = new Hono()

sectionRoutes.get('/sections', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, name, position FROM sections ORDER BY position, id'
  ).all()
  return c.json(results)
})

sectionRoutes.post('/sections', zValidator('json', z.object({ name: nameSchema })), async (c) => {
  const { name } = c.req.valid('json')
  const row = await c.env.DB.prepare(
    `INSERT INTO sections (name, position)
     VALUES (?, (SELECT coalesce(max(position), -1) + 1 FROM sections))
     RETURNING id, name, position`
  ).bind(name).first()
  return c.json(row, 201)
})

sectionRoutes.patch('/sections/:id', zValidator('json', z.object({
  name: nameSchema.optional(),
  position: z.number().int().min(0).optional()
})), async (c) => {
  const id = intId(c)
  const { name, position } = c.req.valid('json')
  const row = id && await c.env.DB.prepare(
    `UPDATE sections
     SET name = coalesce(?, name), position = coalesce(?, position)
     WHERE id = ?
     RETURNING id, name, position`
  ).bind(name ?? null, position ?? null, id).first()
  if (!row) return c.json({ error: 'Rayon introuvable' }, 404)
  return c.json(row)
})

sectionRoutes.delete('/sections/:id', async (c) => {
  const id = intId(c)
  const result = id && await c.env.DB.prepare('DELETE FROM sections WHERE id = ?').bind(id).run()
  if (!result || result.meta.changes === 0) return c.json({ error: 'Rayon introuvable' }, 404)
  return c.body(null, 204)
})
