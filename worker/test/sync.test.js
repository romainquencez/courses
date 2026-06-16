import { test, expect } from 'vitest'
import { env } from 'cloudflare:test'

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
