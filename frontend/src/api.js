const BASE = import.meta.env.VITE_API_URL ?? ''

// Identifiant stable de cet onglet : permet d'ignorer l'écho de ses propres
// modifications reçues via WebSocket (anti-scintillement).
export const clientId = crypto.randomUUID()

// Identifiant STABLE de l'appareil (persisté), distinct du clientId par onglet.
// Sert à exclure l'appareil émetteur des notifications push.
export const deviceId = (() => {
  let id = null
  try {
    id = localStorage.getItem('deviceId')
    if (!id) { id = crypto.randomUUID(); localStorage.setItem('deviceId', id) }
  } catch {
    id = crypto.randomUUID()
  }
  return id
})()

async function request(method, path, body) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (method !== 'GET') {
    headers['X-Client-Id'] = clientId
    headers['X-Device-Id'] = deviceId
  }
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  })
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}))
    const err = new Error(detail.error ?? `Erreur ${res.status}`)
    err.status = res.status
    throw err
  }
  return res.status === 204 ? null : res.json()
}

export const api = {
  sections: {
    all: () => request('GET', '/sections'),
    create: (name) => request('POST', '/sections', { name }),
    update: (id, data) => request('PATCH', `/sections/${id}`, data),
    remove: (id) => request('DELETE', `/sections/${id}`)
  },
  lists: {
    all: () => request('GET', '/lists'),
    one: (id) => request('GET', `/lists/${id}`),
    create: (name) => request('POST', '/lists', { name }),
    rename: (id, name) => request('PATCH', `/lists/${id}`, { name }),
    remove: (id) => request('DELETE', `/lists/${id}`),
    duplicate: (id, name) => request('POST', `/lists/${id}/duplicate`, name ? { name } : {})
  },
  items: {
    create: (listId, data) => request('POST', `/lists/${listId}/items`, data),
    update: (id, data) => request('PATCH', `/items/${id}`, data),
    remove: (id) => request('DELETE', `/items/${id}`)
  },
  products: {
    all: () => request('GET', '/products'),
    update: (id, data) => request('PATCH', `/products/${id}`, data)
  },
  stores: {
    all: () => request('GET', '/stores'),
    create: (name) => request('POST', '/stores', { name }),
    update: (id, data) => request('PATCH', `/stores/${id}`, data),
    remove: (id) => request('DELETE', `/stores/${id}`)
  },
  version: () => request('GET', '/version')
}
