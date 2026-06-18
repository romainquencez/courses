// checked est stocké en INTEGER 0/1 dans SQLite ; le contrat d'API expose un booléen.
export const serializeItem = (row) => ({ ...row, checked: Boolean(row.checked) })

export function intId(c) {
  const id = Number(c.req.param('id'))
  return Number.isInteger(id) && id > 0 ? id : null
}

// Diffuse un signal « la liste a changé » via le Durable Object de la liste.
// Best-effort : ne doit JAMAIS faire échouer la mutation appelante.
// detail = { action, itemName } enrichit le signal pour les notifications.
export async function notifyList(env, listId, clientId, detail = {}) {
  try {
    const stub = env.LIST_HUB.getByName(String(listId))
    await stub.broadcast({
      type: 'changed',
      clientId: clientId ?? null,
      action: detail.action ?? null,
      itemName: detail.itemName ?? null
    })
  } catch {
    // Diffusion best-effort : on ignore toute erreur.
  }
}
