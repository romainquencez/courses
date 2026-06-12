import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { buildApp } from '../src/app.js'
import { createPool, migrate } from '../src/db.js'

let app
let pool

before(async () => {
  pool = createPool()
  await migrate(pool)
  await pool.query('TRUNCATE lists RESTART IDENTITY CASCADE')
  app = await buildApp(pool, { logger: false })
})

after(async () => {
  await app.close()
  await pool.end()
})

test('GET /api/health répond ok', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/health' })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.json(), { status: 'ok' })
})

test('GET /api/sections retourne les rayons par défaut', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/sections' })
  assert.equal(res.statusCode, 200)
  const sections = res.json()
  assert.ok(sections.length >= 10)
  assert.ok(sections[0].name.includes('Fruits'))
})

test('CRUD complet sur une liste et ses articles', async () => {
  // Création
  let res = await app.inject({ method: 'POST', url: '/api/lists', payload: { name: 'Semaine' } })
  assert.equal(res.statusCode, 201)
  const list = res.json()
  assert.equal(list.name, 'Semaine')

  // Rayon pour l'article
  const sections = (await app.inject({ method: 'GET', url: '/api/sections' })).json()

  // Ajout d'articles
  res = await app.inject({
    method: 'POST',
    url: `/api/lists/${list.id}/items`,
    payload: { name: 'Pommes', quantity: '1 kg', section_id: sections[0].id }
  })
  assert.equal(res.statusCode, 201)
  const item = res.json()
  assert.equal(item.checked, false)

  res = await app.inject({
    method: 'POST',
    url: `/api/lists/${list.id}/items`,
    payload: { name: 'Lessive' }
  })
  assert.equal(res.statusCode, 201)

  // Cocher un article
  res = await app.inject({ method: 'PATCH', url: `/api/items/${item.id}`, payload: { checked: true } })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().checked, true)

  // Détail de la liste avec compteurs
  res = await app.inject({ method: 'GET', url: `/api/lists/${list.id}` })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().items.length, 2)

  res = await app.inject({ method: 'GET', url: '/api/lists' })
  const summary = res.json().find((l) => l.id === list.id)
  assert.equal(summary.total_items, 2)
  assert.equal(summary.checked_items, 1)

  // Renommage
  res = await app.inject({ method: 'PATCH', url: `/api/lists/${list.id}`, payload: { name: 'Semaine 24' } })
  assert.equal(res.json().name, 'Semaine 24')

  // Modification d'un article (changement de rayon)
  res = await app.inject({
    method: 'PATCH',
    url: `/api/items/${item.id}`,
    payload: { section_id: sections[1].id, quantity: '2 kg' }
  })
  assert.equal(res.json().section_id, sections[1].id)
  assert.equal(res.json().quantity, '2 kg')

  // Suppression d'un article
  res = await app.inject({ method: 'DELETE', url: `/api/items/${item.id}` })
  assert.equal(res.statusCode, 204)
})

test('la duplication copie les articles décochés', async () => {
  let res = await app.inject({ method: 'POST', url: '/api/lists', payload: { name: 'Originale' } })
  const list = res.json()

  await app.inject({ method: 'POST', url: `/api/lists/${list.id}/items`, payload: { name: 'Pain' } })
  res = await app.inject({ method: 'POST', url: `/api/lists/${list.id}/items`, payload: { name: 'Lait' } })
  const lait = res.json()
  await app.inject({ method: 'PATCH', url: `/api/items/${lait.id}`, payload: { checked: true } })

  res = await app.inject({ method: 'POST', url: `/api/lists/${list.id}/duplicate`, payload: {} })
  assert.equal(res.statusCode, 201)
  const copy = res.json()
  assert.equal(copy.name, 'Originale (copie)')

  res = await app.inject({ method: 'GET', url: `/api/lists/${copy.id}` })
  const items = res.json().items
  assert.equal(items.length, 2)
  assert.ok(items.every((i) => i.checked === false))
})

test('404 sur les ressources inexistantes', async () => {
  for (const [method, url] of [
    ['GET', '/api/lists/99999'],
    ['PATCH', '/api/lists/99999'],
    ['DELETE', '/api/lists/99999'],
    ['POST', '/api/lists/99999/duplicate'],
    ['DELETE', '/api/items/99999'],
    ['PATCH', '/api/sections/99999']
  ]) {
    const payload = method === 'PATCH' ? { name: 'x' } : method === 'POST' ? {} : undefined
    const res = await app.inject({ method, url, payload })
    assert.equal(res.statusCode, 404, `${method} ${url}`)
  }
})

test('la suppression d’un rayon conserve les articles (section_id null)', async () => {
  let res = await app.inject({ method: 'POST', url: '/api/sections', payload: { name: 'Test rayon' } })
  const section = res.json()

  res = await app.inject({ method: 'POST', url: '/api/lists', payload: { name: 'Avec rayon' } })
  const list = res.json()
  res = await app.inject({
    method: 'POST',
    url: `/api/lists/${list.id}/items`,
    payload: { name: 'Truc', section_id: section.id }
  })
  const item = res.json()

  res = await app.inject({ method: 'DELETE', url: `/api/sections/${section.id}` })
  assert.equal(res.statusCode, 204)

  res = await app.inject({ method: 'GET', url: `/api/lists/${list.id}` })
  const found = res.json().items.find((i) => i.id === item.id)
  assert.equal(found.section_id, null)
})
