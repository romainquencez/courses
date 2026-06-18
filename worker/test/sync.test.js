import { test, expect } from 'vitest'
import { env } from 'cloudflare:test'
import app from '../src/index.js'

// Ouvre un WebSocket vers le DO d'une liste et renvoie le socket client accepté.
async function connectWs(listId) {
  const stub = env.LIST_HUB.getByName(String(listId))
  const res = await stub.fetch('https://hub/ws', { headers: { Upgrade: 'websocket' } })
  expect(res.status).toBe(101)
  const ws = res.webSocket
  ws.accept()
  return ws
}

test('broadcast diffuse le payload à tous les sockets connectés', async () => {
  const stub = env.LIST_HUB.getByName('1')
  const ws = await connectWs('1')
  const received = new Promise((resolve) => {
    ws.addEventListener('message', (e) => resolve(e.data))
  })

  await stub.broadcast({ type: 'changed', clientId: 'tab-A' })

  expect(JSON.parse(await received)).toEqual({ type: 'changed', clientId: 'tab-A' })
})

test('GET /api/lists/:id/ws établit un WebSocket (101)', async () => {
  const createRes = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'WS' })
  }, env)
  const list = await createRes.json()

  const res = await app.request(`/api/lists/${list.id}/ws`, {
    headers: { Upgrade: 'websocket' }
  }, env)

  expect(res.status).toBe(101)
  expect(res.webSocket).toBeTruthy()
})

test('ajouter un article diffuse un signal aux clients connectés', async () => {
  const createRes = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Sync' })
  }, env)
  const list = await createRes.json()

  const ws = await connectWs(list.id)
  const received = new Promise((resolve) => {
    ws.addEventListener('message', (e) => resolve(e.data))
  })

  await app.request(`/api/lists/${list.id}/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'tab-A' },
    body: JSON.stringify({ name: 'Lait' })
  }, env)

  const msg = JSON.parse(await received)
  expect(msg.type).toBe('changed')
  expect(msg.clientId).toBe('tab-A')
})

test('ajout : broadcast action item_added avec le nom', async () => {
  const createRes = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Notif-add' })
  }, env)
  const list = await createRes.json()

  const ws = await connectWs(list.id)
  const received = new Promise((resolve) => {
    ws.addEventListener('message', (e) => resolve(e.data))
  })

  await app.request(`/api/lists/${list.id}/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'tab-A' },
    body: JSON.stringify({ name: 'Lait' })
  }, env)

  const msg = JSON.parse(await received)
  expect(msg.action).toBe('item_added')
  expect(msg.itemName).toBe('Lait')
})

test('modification (name) : broadcast action item_updated avec le nom', async () => {
  const createRes = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Notif-update' })
  }, env)
  const list = await createRes.json()
  const itemRes = await app.request(`/api/lists/${list.id}/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Pain' })
  }, env)
  const item = await itemRes.json()

  const ws = await connectWs(list.id)
  const received = new Promise((resolve) => {
    ws.addEventListener('message', (e) => resolve(e.data))
  })

  await app.request(`/api/items/${item.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'tab-A' },
    body: JSON.stringify({ name: 'Pain complet' })
  }, env)

  const msg = JSON.parse(await received)
  expect(msg.action).toBe('item_updated')
  expect(msg.itemName).toBe('Pain complet')
})

test('PATCH mixte checked+name : broadcast action item_updated avec le nom', async () => {
  const createRes = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Notif-mixed' })
  }, env)
  const list = await createRes.json()
  const itemRes = await app.request(`/api/lists/${list.id}/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Pain' })
  }, env)
  const item = await itemRes.json()

  const ws = await connectWs(list.id)
  const received = new Promise((resolve) => {
    ws.addEventListener('message', (e) => resolve(e.data))
  })

  await app.request(`/api/items/${item.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'tab-A' },
    body: JSON.stringify({ checked: true, name: 'Pain de mie' })
  }, env)

  const msg = JSON.parse(await received)
  expect(msg.action).toBe('item_updated')
  expect(msg.itemName).toBe('Pain de mie')
})

test('cocher seul : broadcast action item_checked sans nom', async () => {
  const createRes = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Notif-check' })
  }, env)
  const list = await createRes.json()
  const itemRes = await app.request(`/api/lists/${list.id}/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Oeufs' })
  }, env)
  const item = await itemRes.json()

  const ws = await connectWs(list.id)
  const received = new Promise((resolve) => {
    ws.addEventListener('message', (e) => resolve(e.data))
  })

  await app.request(`/api/items/${item.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'tab-A' },
    body: JSON.stringify({ checked: true })
  }, env)

  const msg = JSON.parse(await received)
  expect(msg.action).toBe('item_checked')
  expect(msg.itemName).toBeNull()
})

test('suppression : broadcast action item_deleted avec le nom', async () => {
  const createRes = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Notif-delete' })
  }, env)
  const list = await createRes.json()
  const itemRes = await app.request(`/api/lists/${list.id}/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Beurre' })
  }, env)
  const item = await itemRes.json()

  const ws = await connectWs(list.id)
  const received = new Promise((resolve) => {
    ws.addEventListener('message', (e) => resolve(e.data))
  })

  await app.request(`/api/items/${item.id}`, {
    method: 'DELETE',
    headers: { 'X-Client-Id': 'tab-A' }
  }, env)

  const msg = JSON.parse(await received)
  expect(msg.action).toBe('item_deleted')
  expect(msg.itemName).toBe('Beurre')
})
