import { Hono } from 'hono'
import { sectionRoutes } from './routes/sections.js'

const app = new Hono().basePath('/api')

app.get('/health', (c) => c.json({ status: 'ok' }))

app.route('/', sectionRoutes)

export default app
