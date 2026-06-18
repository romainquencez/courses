import { onMounted, onBeforeUnmount } from 'vue'
import { clientId } from '../api.js'

// Ouvre un WebSocket vers le Durable Object de la liste et appelle onChange(msg)
// quand un AUTRE client la modifie. msg vaut undefined lors d'une resync de
// reconnexion. Reconnexion automatique avec backoff.
export function useListSync(listId, onChange) {
  let ws = null
  let retry = 0
  let everOpened = false
  let reconnectTimer = null
  let closedByUs = false

  function wsUrl() {
    const base = import.meta.env.VITE_API_URL ?? window.location.origin
    const wsBase = base.replace(/^http/, 'ws')
    return `${wsBase}/api/lists/${listId}/ws`
  }

  function connect() {
    ws = new WebSocket(wsUrl())

    ws.addEventListener('open', () => {
      retry = 0
      // Resync après une RE-connexion, pour rattraper les changements manqués
      // pendant une coupure. Pas au tout premier open : la vue a déjà fait son
      // load() initial via onMounted.
      if (everOpened) onChange()
      everOpened = true
    })

    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(event.data)
        // Ignore l'écho de ses propres modifications.
        if (msg.clientId !== clientId) onChange(msg)
      } catch {
        // Message illisible : on ignore.
      }
    })

    ws.addEventListener('close', scheduleReconnect)
    ws.addEventListener('error', () => ws?.close())
  }

  function scheduleReconnect() {
    if (closedByUs) return
    const delay = Math.min(1000 * 2 ** retry, 5000)
    retry += 1
    reconnectTimer = setTimeout(connect, delay)
  }

  onMounted(connect)
  onBeforeUnmount(() => {
    closedByUs = true
    clearTimeout(reconnectTimer)
    ws?.close()
  })
}
