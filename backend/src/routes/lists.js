export async function listRoutes(app) {
  app.get('/lists', async () => {
    const { rows } = await app.db.query(
      `SELECT l.id, l.name, l.created_at,
              count(i.id)::int AS total_items,
              count(i.id) FILTER (WHERE i.checked)::int AS checked_items
       FROM lists l
       LEFT JOIN items i ON i.list_id = l.id
       GROUP BY l.id
       ORDER BY l.created_at DESC, l.id DESC`
    )
    return rows
  })

  app.post('/lists', {
    schema: {
      body: {
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string', minLength: 1, maxLength: 200 } }
      }
    }
  }, async (req, reply) => {
    const { rows } = await app.db.query(
      'INSERT INTO lists (name) VALUES ($1) RETURNING id, name, created_at',
      [req.body.name.trim()]
    )
    reply.code(201)
    return rows[0]
  })

  app.get('/lists/:id', {
    schema: { params: { type: 'object', properties: { id: { type: 'integer' } } } }
  }, async (req, reply) => {
    const { rows: lists } = await app.db.query(
      'SELECT id, name, created_at FROM lists WHERE id = $1',
      [req.params.id]
    )
    if (!lists[0]) return reply.code(404).send({ error: 'Liste introuvable' })

    const { rows: items } = await app.db.query(
      `SELECT i.id, i.name, i.quantity, i.checked, i.position,
              i.section_id, s.name AS section_name, coalesce(s.position, 9999) AS section_position
       FROM items i
       LEFT JOIN sections s ON s.id = i.section_id
       WHERE i.list_id = $1
       ORDER BY coalesce(s.position, 9999), i.position, i.id`,
      [req.params.id]
    )
    return { ...lists[0], items }
  })

  app.patch('/lists/:id', {
    schema: {
      params: { type: 'object', properties: { id: { type: 'integer' } } },
      body: {
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string', minLength: 1, maxLength: 200 } }
      }
    }
  }, async (req, reply) => {
    const { rows } = await app.db.query(
      'UPDATE lists SET name = $1 WHERE id = $2 RETURNING id, name, created_at',
      [req.body.name.trim(), req.params.id]
    )
    if (!rows[0]) return reply.code(404).send({ error: 'Liste introuvable' })
    return rows[0]
  })

  app.delete('/lists/:id', {
    schema: { params: { type: 'object', properties: { id: { type: 'integer' } } } }
  }, async (req, reply) => {
    const { rowCount } = await app.db.query('DELETE FROM lists WHERE id = $1', [req.params.id])
    if (rowCount === 0) return reply.code(404).send({ error: 'Liste introuvable' })
    reply.code(204)
  })

  app.post('/lists/:id/duplicate', {
    schema: {
      params: { type: 'object', properties: { id: { type: 'integer' } } },
      body: {
        type: 'object',
        nullable: true,
        properties: { name: { type: 'string', minLength: 1, maxLength: 200 } }
      }
    }
  }, async (req, reply) => {
    const { rows: source } = await app.db.query(
      'SELECT id, name FROM lists WHERE id = $1',
      [req.params.id]
    )
    if (!source[0]) return reply.code(404).send({ error: 'Liste introuvable' })

    const newName = req.body?.name?.trim() || `${source[0].name} (copie)`
    const client = await app.db.connect()
    try {
      await client.query('BEGIN')
      const { rows: created } = await client.query(
        'INSERT INTO lists (name) VALUES ($1) RETURNING id, name, created_at',
        [newName]
      )
      await client.query(
        `INSERT INTO items (list_id, section_id, name, quantity, checked, position)
         SELECT $1, section_id, name, quantity, false, position
         FROM items WHERE list_id = $2`,
        [created[0].id, source[0].id]
      )
      await client.query('COMMIT')
      reply.code(201)
      return created[0]
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    } finally {
      client.release()
    }
  })
}
