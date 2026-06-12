const BASE = import.meta.env.VITE_API_URL ?? ''

async function request(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined
  })
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}))
    throw new Error(detail.error ?? `Erreur ${res.status}`)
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
  }
}
