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

test('PATCH /api/products/:id se propage à toutes les listes', async () => {
  const a = await (await call('POST', '/api/lists', { name: 'Prod A' })).json()
  const b = await (await call('POST', '/api/lists', { name: 'Prod B' })).json()
  const sections = await (await call('GET', '/api/sections')).json()
  const item = await (await call('POST', `/api/lists/${a.id}/items`, { name: 'Yaourt' })).json()
  expect(item.product_id).toBeTruthy()
  await call('POST', `/api/lists/${b.id}/items`, { name: 'yaourt' })

  const res = await call('PATCH', `/api/products/${item.product_id}`, {
    name: 'Yaourt nature', section_id: sections[4].id, price_cents: 199
  })
  expect(res.status).toBe(200)
  expect((await res.json()).name).toBe('Yaourt nature')

  for (const list of [a, b]) {
    const detail = await (await call('GET', `/api/lists/${list.id}`)).json()
    expect(detail.items[0].name).toBe('Yaourt nature')
    expect(detail.items[0].section_id).toBe(sections[4].id)
    expect(detail.items[0].price_cents).toBe(199)
  }
})

test('PATCH /api/products/:id fusionne au renommage vers un nom existant', async () => {
  const a = await (await call('POST', '/api/lists', { name: 'Fusion A' })).json()
  const tomate = await (await call('POST', `/api/lists/${a.id}/items`, { name: 'Tomate' })).json()
  const tomates = await (await call('POST', `/api/lists/${a.id}/items`, { name: 'Tomates' })).json()
  expect(tomate.product_id).not.toBe(tomates.product_id)

  const res = await call('PATCH', `/api/products/${tomate.product_id}`, { name: 'Tomates' })
  expect(res.status).toBe(200)
  expect((await res.json()).id).toBe(tomates.product_id)

  const detail = await (await call('GET', `/api/lists/${a.id}`)).json()
  expect(detail.items.every((i) => i.product_id === tomates.product_id)).toBe(true)
  expect(detail.items.every((i) => i.name === 'Tomates')).toBe(true)
})

test('PATCH /api/products/99999 répond 404', async () => {
  const res = await call('PATCH', '/api/products/99999', { name: 'x' })
  expect(res.status).toBe(404)
  expect(await res.json()).toEqual({ error: 'Produit introuvable' })
})

test("l'ajout d'un article existant ne modifie pas le produit", async () => {
  const sections = await (await call('GET', '/api/sections')).json()
  const a = await (await call('POST', '/api/lists', { name: 'Ajout A' })).json()
  const b = await (await call('POST', '/api/lists', { name: 'Ajout B' })).json()

  await call('POST', `/api/lists/${a.id}/items`, {
    name: 'Riz', section_id: sections[0].id, price_cents: 100
  })
  // Rayon/prix différents à l'ajout : ignorés car le produit existe déjà.
  const again = await (await call('POST', `/api/lists/${b.id}/items`, {
    name: 'riz', section_id: sections[1].id, price_cents: 200
  })).json()
  expect(again.section_id).toBe(sections[0].id)
  expect(again.price_cents).toBe(100)
})
