export async function itemRoutes(app) {
  app.post('/lists/:id/items', {
    schema: {
      params: { type: 'object', properties: { id: { type: 'integer' } } },
      body: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 200 },
          quantity: { type: 'string', maxLength: 50 },
          section_id: { type: ['integer', 'null'] }
        }
      }
    }
  }, async (req, reply) => {
    const { rows: lists } = await app.db.query('SELECT id FROM lists WHERE id = $1', [req.params.id])
    if (!lists[0]) return reply.code(404).send({ error: 'Liste introuvable' })

    const { name, quantity = '', section_id = null } = req.body
    const { rows } = await app.db.query(
      `INSERT INTO items (list_id, section_id, name, quantity, position)
       VALUES ($1, $2, $3, $4,
               (SELECT coalesce(max(position), -1) + 1 FROM items WHERE list_id = $1))
       RETURNING id, list_id, section_id, name, quantity, checked, position`,
      [req.params.id, section_id, name.trim(), quantity.trim()]
    )
    reply.code(201)
    return rows[0]
  })

  app.patch('/items/:id', {
    schema: {
      params: { type: 'object', properties: { id: { type: 'integer' } } },
      body: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 200 },
          quantity: { type: 'string', maxLength: 50 },
          section_id: { type: ['integer', 'null'] },
          checked: { type: 'boolean' }
        }
      }
    }
  }, async (req, reply) => {
    const { name, quantity, section_id, checked } = req.body
    const { rows } = await app.db.query(
      `UPDATE items SET
         name = coalesce($1, name),
         quantity = coalesce($2, quantity),
         section_id = CASE WHEN $3 THEN $4 ELSE section_id END,
         checked = coalesce($5, checked)
       WHERE id = $6
       RETURNING id, list_id, section_id, name, quantity, checked, position`,
      [
        name?.trim() ?? null,
        quantity?.trim() ?? null,
        Object.hasOwn(req.body, 'section_id'),
        section_id ?? null,
        checked ?? null,
        req.params.id
      ]
    )
    if (!rows[0]) return reply.code(404).send({ error: 'Article introuvable' })
    return rows[0]
  })

  app.delete('/items/:id', {
    schema: { params: { type: 'object', properties: { id: { type: 'integer' } } } }
  }, async (req, reply) => {
    const { rowCount } = await app.db.query('DELETE FROM items WHERE id = $1', [req.params.id])
    if (rowCount === 0) return reply.code(404).send({ error: 'Article introuvable' })
    reply.code(204)
  })
}
