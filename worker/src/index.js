import { Hono } from 'hono'
import { sectionRoutes } from './routes/sections.js'
import { listRoutes } from './routes/lists.js'
import { itemRoutes } from './routes/items.js'
import { pushRoutes } from './routes/push.js'

const app = new Hono().basePath('/api')

app.get('/health', (c) => c.json({ status: 'ok' }))

app.route('/', sectionRoutes)
app.route('/', listRoutes)
app.route('/', itemRoutes)
app.route('/', pushRoutes)

export { ListHub } from './list-hub.js'

export default app
