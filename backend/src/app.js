import Fastify from 'fastify'
import cors from '@fastify/cors'
import { sectionRoutes } from './routes/sections.js'
import { listRoutes } from './routes/lists.js'
import { itemRoutes } from './routes/items.js'

export async function buildApp(pool, opts = {}) {
  const app = Fastify({ logger: true, ...opts })

  await app.register(cors)
  app.decorate('db', pool)

  app.get('/api/health', async () => ({ status: 'ok' }))

  await app.register(sectionRoutes, { prefix: '/api' })
  await app.register(listRoutes, { prefix: '/api' })
  await app.register(itemRoutes, { prefix: '/api' })

  return app
}
