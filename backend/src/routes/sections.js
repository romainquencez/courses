export async function sectionRoutes(app) {
  app.get('/sections', async () => {
    const { rows } = await app.db.query(
      'SELECT id, name, position FROM sections ORDER BY position, id'
    )
    return rows
  })

  app.post('/sections', {
    schema: {
      body: {
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string', minLength: 1, maxLength: 100 } }
      }
    }
  }, async (req, reply) => {
    const { rows } = await app.db.query(
      `INSERT INTO sections (name, position)
       VALUES ($1, (SELECT coalesce(max(position), -1) + 1 FROM sections))
       RETURNING id, name, position`,
      [req.body.name.trim()]
    )
    reply.code(201)
    return rows[0]
  })

  app.patch('/sections/:id', {
    schema: {
      params: { type: 'object', properties: { id: { type: 'integer' } } },
      body: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 100 },
          position: { type: 'integer', minimum: 0 }
        }
      }
    }
  }, async (req, reply) => {
    const { name, position } = req.body
    const { rows } = await app.db.query(
      `UPDATE sections
       SET name = coalesce($1, name), position = coalesce($2, position)
       WHERE id = $3
       RETURNING id, name, position`,
      [name?.trim() ?? null, position ?? null, req.params.id]
    )
    if (!rows[0]) return reply.code(404).send({ error: 'Rayon introuvable' })
    return rows[0]
  })

  app.delete('/sections/:id', {
    schema: { params: { type: 'object', properties: { id: { type: 'integer' } } } }
  }, async (req, reply) => {
    const { rowCount } = await app.db.query('DELETE FROM sections WHERE id = $1', [req.params.id])
    if (rowCount === 0) return reply.code(404).send({ error: 'Rayon introuvable' })
    reply.code(204)
  })
}
