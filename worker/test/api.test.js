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

test('CRUD listes : création, lecture, renommage, suppression', async () => {
  let res = await call('POST', '/api/lists', { name: 'Semaine' })
  expect(res.status).toBe(201)
  const list = await res.json()
  expect(list.name).toBe('Semaine')
  expect(list.created_at).toBeTruthy()

  res = await call('GET', `/api/lists/${list.id}`)
  expect(res.status).toBe(200)
  const detail = await res.json()
  expect(detail.name).toBe('Semaine')
  expect(detail.items).toEqual([])

  res = await call('GET', '/api/lists')
  const summary = (await res.json()).find((l) => l.id === list.id)
  expect(summary.total_items).toBe(0)
  expect(summary.checked_items).toBe(0)

  res = await call('PATCH', `/api/lists/${list.id}`, { name: 'Semaine 24' })
  expect((await res.json()).name).toBe('Semaine 24')

  res = await call('DELETE', `/api/lists/${list.id}`)
  expect(res.status).toBe(204)
})

test('404 sur les listes inexistantes', async () => {
  for (const [method, path] of [
    ['GET', '/api/lists/99999'],
    ['PATCH', '/api/lists/99999'],
    ['DELETE', '/api/lists/99999']
  ]) {
    const body = method === 'PATCH' ? { name: 'x' } : undefined
    const res = await call(method, path, body)
    expect(res.status, `${method} ${path}`).toBe(404)
  }
})

test('CRUD articles : ajout, cochage, compteurs, changement de rayon, suppression', async () => {
  const list = await (await call('POST', '/api/lists', { name: 'Avec articles' })).json()
  const sections = await (await call('GET', '/api/sections')).json()

  let res = await call('POST', `/api/lists/${list.id}/items`, {
    name: 'Pommes', quantity: '1 kg', section_id: sections[0].id
  })
  expect(res.status).toBe(201)
  const item = await res.json()
  expect(item.checked).toBe(false)
  expect(item.position).toBe(0)

  res = await call('POST', `/api/lists/${list.id}/items`, { name: 'Lessive' })
  expect(res.status).toBe(201)
  expect((await res.json()).position).toBe(1)

  res = await call('PATCH', `/api/items/${item.id}`, { checked: true })
  expect(res.status).toBe(200)
  expect((await res.json()).checked).toBe(true)

  res = await call('GET', `/api/lists/${list.id}`)
  const detail = await res.json()
  expect(detail.items.length).toBe(2)
  expect(detail.items[0].name).toBe('Pommes')
  expect(detail.items[0].section_name).toBe(sections[0].name)

  res = await call('GET', '/api/lists')
  const summary = (await res.json()).find((l) => l.id === list.id)
  expect(summary.total_items).toBe(2)
  expect(summary.checked_items).toBe(1)

  res = await call('PATCH', `/api/items/${item.id}`, { section_id: sections[1].id, quantity: '2 kg' })
  const moved = await res.json()
  expect(moved.section_id).toBe(sections[1].id)
  expect(moved.quantity).toBe('2 kg')
  expect(moved.checked).toBe(true)

  res = await call('DELETE', `/api/items/${item.id}`)
  expect(res.status).toBe(204)
})

test('404 sur les articles inexistants', async () => {
  let res = await call('PATCH', '/api/items/99999', { name: 'x' })
  expect(res.status).toBe(404)
  res = await call('DELETE', '/api/items/99999')
  expect(res.status).toBe(404)
  res = await call('POST', '/api/lists/99999/items', { name: 'x' })
  expect(res.status).toBe(404)
})

test(`la suppression d’un rayon conserve les articles (section_id null)`, async () => {
  const section = await (await call('POST', '/api/sections', { name: 'Rayon éphémère' })).json()
  const list = await (await call('POST', '/api/lists', { name: 'Avec rayon' })).json()
  const item = await (await call('POST', `/api/lists/${list.id}/items`, {
    name: 'Truc', section_id: section.id
  })).json()

  const res = await call('DELETE', `/api/sections/${section.id}`)
  expect(res.status).toBe(204)

  const detail = await (await call('GET', `/api/lists/${list.id}`)).json()
  const found = detail.items.find((i) => i.id === item.id)
  expect(found.section_id).toBe(null)
})

test('la duplication copie les articles décochés', async () => {
  const list = await (await call('POST', '/api/lists', { name: 'Originale' })).json()
  await call('POST', `/api/lists/${list.id}/items`, { name: 'Pain' })
  const lait = await (await call('POST', `/api/lists/${list.id}/items`, { name: 'Lait' })).json()
  await call('PATCH', `/api/items/${lait.id}`, { checked: true })

  let res = await call('POST', `/api/lists/${list.id}/duplicate`, {})
  expect(res.status).toBe(201)
  const copy = await res.json()
  expect(copy.name).toBe('Originale (copie)')
  expect(copy.id).not.toBe(list.id)

  res = await call('GET', `/api/lists/${copy.id}`)
  const items = (await res.json()).items
  expect(items.length).toBe(2)
  expect(items.every((i) => i.checked === false)).toBe(true)
})

test('la duplication accepte un nom personnalisé et 404 sur liste inconnue', async () => {
  const list = await (await call('POST', '/api/lists', { name: 'Source' })).json()
  let res = await call('POST', `/api/lists/${list.id}/duplicate`, { name: 'Mon nom' })
  expect(res.status).toBe(201)
  expect((await res.json()).name).toBe('Mon nom')

  res = await call('POST', '/api/lists/99999/duplicate', {})
  expect(res.status).toBe(404)
})

test('GET /api/products/popular classe les produits par nombre de listes distinctes', async () => {
  // Liste A : ZtestLait (rayon 0), ZtestPain
  const sections = await (await call('GET', '/api/sections')).json()
  const a = await (await call('POST', '/api/lists', { name: 'Pop A' })).json()
  await call('POST', `/api/lists/${a.id}/items`, { name: 'ZtestLait', section_id: sections[0].id })
  await call('POST', `/api/lists/${a.id}/items`, { name: 'ZtestPain' })

  // Liste B : « ztestlait » (casse différente, même produit) + doublon dans la même liste
  const b = await (await call('POST', '/api/lists', { name: 'Pop B' })).json()
  await call('POST', `/api/lists/${b.id}/items`, { name: 'ztestlait' })
  await call('POST', `/api/lists/${b.id}/items`, { name: '  ZtestLait  ' })

  const res = await call('GET', '/api/products/popular')
  expect(res.status).toBe(200)
  const all = await res.json()

  const lait = all.find((p) => p.name.trim().toLowerCase() === 'ztestlait')
  const pain = all.find((p) => p.name.trim().toLowerCase() === 'ztestpain')

  // ZtestLait apparaît dans 2 listes distinctes (le doublon dans B ne compte qu'une fois)
  expect(lait.list_count).toBe(2)
  // ZtestPain dans 1 seule liste
  expect(pain.list_count).toBe(1)
  // Le plus présent est classé avant le moins présent
  expect(all.indexOf(lait)).toBeLessThan(all.indexOf(pain))
  // Le rayon le plus fréquent est conservé
  expect(lait.section_id).toBe(sections[0].id)
  // Limite respectée
  expect(all.length).toBeLessThanOrEqual(30)
})
