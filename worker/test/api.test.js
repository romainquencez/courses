import { test, expect } from 'vitest'
import { env } from 'cloudflare:test'
import app from '../src/index.js'

async function call(method, path, body) {
  const init = { method }
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' }
    init.body = JSON.stringify(body)
  }
  return app.request(path, init, env)
}

test('GET /api/health répond ok', async () => {
  const res = await call('GET', '/api/health')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ status: 'ok' })
})
