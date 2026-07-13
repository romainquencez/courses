import { Hono } from 'hono'
import { sectionRoutes } from './routes/sections.js'
import { storeRoutes } from './routes/stores.js'
import { listRoutes } from './routes/lists.js'
import { itemRoutes } from './routes/items.js'
import { productRoutes } from './routes/products.js'
import { pushRoutes } from './routes/push.js'

const app = new Hono().basePath('/api')

app.get('/health', (c) => c.json({ status: 'ok' }))

app.get('/version', (c) => {
  const v = c.env.CF_VERSION_METADATA
  return c.json({ id: v?.id ?? null, tag: v?.tag ?? null, timestamp: v?.timestamp ?? null })
})

app.route('/', sectionRoutes)
app.route('/', storeRoutes)
app.route('/', listRoutes)
app.route('/', itemRoutes)
app.route('/', productRoutes)
app.route('/', pushRoutes)

export { ListHub } from './list-hub.js'

export default app
