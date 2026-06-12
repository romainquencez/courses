import { Hono } from 'hono'
import { sectionRoutes } from './routes/sections.js'
import { listRoutes } from './routes/lists.js'

const app = new Hono().basePath('/api')

app.get('/health', (c) => c.json({ status: 'ok' }))

app.route('/', sectionRoutes)
app.route('/', listRoutes)

export default app
