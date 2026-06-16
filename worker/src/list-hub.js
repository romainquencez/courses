import { DurableObject } from 'cloudflare:workers'

// Relais pub/sub par liste. Ne stocke AUCUNE donnée métier : D1 reste la source
// de vérité. Ce DO ne fait que diffuser un signal « la liste a changé » aux
// clients WebSocket connectés à cette liste.
export class ListHub extends DurableObject {
  async fetch() {
    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]
    // WebSocket hibernable : la connexion survit à la mise en veille du DO.
    this.ctx.acceptWebSocket(server)
    return new Response(null, { status: 101, webSocket: client })
  }

  // Appelé en RPC par les routes après une écriture D1 réussie.
  broadcast(payload) {
    const msg = JSON.stringify(payload)
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg)
      } catch {
        // Socket déjà fermé : on ignore.
      }
    }
  }
}
