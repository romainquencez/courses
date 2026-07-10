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

test('GET /api/products liste tout, trié par nombre de listes distinctes', async () => {
  const sections = await (await call('GET', '/api/sections')).json()
  const a = await (await call('POST', '/api/lists', { name: 'Cat A' })).json()
  const b = await (await call('POST', '/api/lists', { name: 'Cat B' })).json()
  await call('POST', `/api/lists/${a.id}/items`, { name: 'Café', section_id: sections[0].id, price_cents: 450 })
  await call('POST', `/api/lists/${b.id}/items`, { name: 'café' })
  await call('POST', `/api/lists/${b.id}/items`, { name: ' Café ' })
  await call('POST', `/api/lists/${b.id}/items`, { name: 'Thé' })

  const res = await call('GET', '/api/products')
  expect(res.status).toBe(200)
  const products = await res.json()

  const cafe = products.find((p) => p.name === 'Café')
  const the = products.find((p) => p.name === 'Thé')
  // Le doublon dans B ne compte qu'une fois
  expect(cafe.list_count).toBe(2)
  expect(the.list_count).toBe(1)
  expect(products.indexOf(cafe)).toBeLessThan(products.indexOf(the))
  expect(cafe.section_name).toBe(sections[0].name)
  expect(cafe.price_cents).toBe(450)
})

test('GET /api/products conserve les produits absents de toute liste', async () => {
  const a = await (await call('POST', '/api/lists', { name: 'Éphémère' })).json()
  await call('POST', `/api/lists/${a.id}/items`, { name: 'Unique' })
  await call('DELETE', `/api/lists/${a.id}`)

  const products = await (await call('GET', '/api/products')).json()
  const orphan = products.find((p) => p.name === 'Unique')
  expect(orphan.list_count).toBe(0)
})

test('POST /api/lists/:id/items accepte product_id', async () => {
  const a = await (await call('POST', '/api/lists', { name: 'Par id A' })).json()
  const b = await (await call('POST', '/api/lists', { name: 'Par id B' })).json()
  const item = await (await call('POST', `/api/lists/${a.id}/items`, { name: 'Miel', price_cents: 600 })).json()

  const res = await call('POST', `/api/lists/${b.id}/items`, { product_id: item.product_id, quantity: '2' })
  expect(res.status).toBe(201)
  const linked = await res.json()
  expect(linked.name).toBe('Miel')
  expect(linked.price_cents).toBe(600)
  expect(linked.quantity).toBe('2')

  const ko = await call('POST', `/api/lists/${b.id}/items`, { product_id: 99999 })
  expect(ko.status).toBe(404)
  expect(await ko.json()).toEqual({ error: 'Produit introuvable' })

  const vide = await call('POST', `/api/lists/${b.id}/items`, {})
  expect(vide.status).toBe(400)
})
