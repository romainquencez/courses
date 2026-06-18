/* Importé dans le service worker généré par Workbox (voir vite.config.js).
   Affiche une notification système pour chaque push reçu et ouvre la liste au clic. */

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = {} }

  const verbs = { item_added: 'ajouté', item_updated: 'modifié', item_deleted: 'supprimé' }
  const icons = { item_added: '🛒', item_updated: '✏️', item_deleted: '🗑️' }
  const verb = verbs[data.action] || 'mis à jour'
  const icon = icons[data.action] || '🔔'
  const title = data.listName || 'Courses'
  const body = data.itemName ? `${icon} ${data.itemName} ${verb}` : 'Liste mise à jour'

  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: data.listId ? `list-${data.listId}` : 'courses',
    data: { listId: data.listId }
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const listId = event.notification.data && event.notification.data.listId
  const url = listId ? `/lists/${listId}/courses` : '/'

  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const c of wins) {
      if ('focus' in c) {
        if ('navigate' in c) { try { await c.navigate(url) } catch {} }
        return c.focus()
      }
    }
    if (self.clients.openWindow) return self.clients.openWindow(url)
  })())
})
