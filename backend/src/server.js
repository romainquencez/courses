import { buildApp } from './app.js'
import { createPool, migrateWithRetry } from './db.js'

const pool = createPool()
await migrateWithRetry(pool)

const app = await buildApp(pool)

const port = Number(process.env.PORT ?? 3000)
const host = process.env.HOST ?? '0.0.0.0'

try {
  await app.listen({ port, host })
} catch (err) {
  app.log.error(err)
  process.exit(1)
}
