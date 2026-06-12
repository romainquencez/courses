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

test('GET /api/sections retourne les rayons par défaut', async () => {
  const res = await call('GET', '/api/sections')
  expect(res.status).toBe(200)
  const sections = await res.json()
  expect(sections.length).toBeGreaterThanOrEqual(10)
  expect(sections[0].name).toContain('Fruits')
})

test('CRUD sections : création, renommage, réordonnancement, suppression', async () => {
  let res = await call('POST', '/api/sections', { name: 'Test rayon' })
  expect(res.status).toBe(201)
  const section = await res.json()
  expect(section.name).toBe('Test rayon')
  expect(section.position).toBe(12)

  res = await call('PATCH', `/api/sections/${section.id}`, { name: 'Rayon 2', position: 0 })
  expect(res.status).toBe(200)
  const updated = await res.json()
  expect(updated.name).toBe('Rayon 2')
  expect(updated.position).toBe(0)

  res = await call('DELETE', `/api/sections/${section.id}`)
  expect(res.status).toBe(204)
})

test('PATCH /api/sections/99999 répond 404', async () => {
  const res = await call('PATCH', '/api/sections/99999', { name: 'x' })
  expect(res.status).toBe(404)
  expect(await res.json()).toEqual({ error: 'Rayon introuvable' })
})
