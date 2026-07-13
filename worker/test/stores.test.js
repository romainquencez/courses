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

test('CRUD magasins : création, liste triée, renommage, suppression', async () => {
  let res = await call('POST', '/api/stores', { name: 'Carrefour' })
  expect(res.status).toBe(201)
  const carrefour = await res.json()
  expect(carrefour.name).toBe('Carrefour')
  expect(carrefour.id).toBeTruthy()

  res = await call('POST', '/api/stores', { name: 'auchan' })
  expect(res.status).toBe(201)
  const auchan = await res.json()

  res = await call('GET', '/api/stores')
  expect(res.status).toBe(200)
  expect((await res.json()).map((s) => s.name)).toEqual(['auchan', 'Carrefour'])

  res = await call('PATCH', `/api/stores/${auchan.id}`, { name: 'Auchan' })
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ id: auchan.id, name: 'Auchan' })

  res = await call('DELETE', `/api/stores/${carrefour.id}`)
  expect(res.status).toBe(204)

  res = await call('GET', '/api/stores')
  expect((await res.json()).map((s) => s.name)).toEqual(['Auchan'])
})

test('POST /api/stores rejette le nom vide', async () => {
  const res = await call('POST', '/api/stores', { name: '   ' })
  expect(res.status).toBe(400)
})

test('POST /api/stores refuse les doublons (casse et espaces ignorés)', async () => {
  let res = await call('POST', '/api/stores', { name: 'Lidl' })
  expect(res.status).toBe(201)
  res = await call('POST', '/api/stores', { name: '  LIDL ' })
  expect(res.status).toBe(409)
  expect(await res.json()).toEqual({ error: 'Ce magasin existe déjà' })
})

test('PATCH /api/stores/:id gère 404, doublon et changement de casse', async () => {
  const biocoop = await (await call('POST', '/api/stores', { name: 'Biocoop' })).json()
  await call('POST', '/api/stores', { name: 'Grand Frais' })

  let res = await call('PATCH', '/api/stores/99999', { name: 'x' })
  expect(res.status).toBe(404)
  expect(await res.json()).toEqual({ error: 'Magasin introuvable' })

  res = await call('PATCH', `/api/stores/${biocoop.id}`, { name: 'grand frais' })
  expect(res.status).toBe(409)
  expect(await res.json()).toEqual({ error: 'Ce magasin existe déjà' })

  // Renommer un magasin vers son propre nom avec une autre casse doit passer :
  // l'index unique pointe déjà sur cette ligne, ce n'est pas un doublon.
  res = await call('PATCH', `/api/stores/${biocoop.id}`, { name: 'BIOCOOP' })
  expect(res.status).toBe(200)
  expect((await res.json()).name).toBe('BIOCOOP')
})

test('DELETE /api/stores/:id répond 404 sur un magasin inconnu', async () => {
  const res = await call('DELETE', '/api/stores/99999')
  expect(res.status).toBe(404)
  expect(await res.json()).toEqual({ error: 'Magasin introuvable' })
})
