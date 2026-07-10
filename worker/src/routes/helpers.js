import { sendPush } from '../webpush.js'

// checked est stocké en INTEGER 0/1 dans SQLite ; le contrat d'API expose un booléen.
export const serializeItem = (row) => ({ ...row, checked: Boolean(row.checked) })

export function intId(c) {
  const id = Number(c.req.param('id'))
  return Number.isInteger(id) && id > 0 ? id : null
}

// Fan-out des notifications push à tous les appareils abonnés, sauf l'émetteur.
// Best-effort : planifié via ctx.waitUntil, ne fait jamais échouer la mutation.
// Renvoie la promesse de travail (utile aux tests). `sender` injectable pour les tests.
export function notifyPush(env, ctx, listId, detail, originatorDeviceId, sender = sendPush) {
  const work = (async () => {
    if (!env.VAPID_PRIVATE_KEY) return
    try {
      const list = await env.DB.prepare('SELECT name FROM lists WHERE id = ?').bind(listId).first()
      if (!list) return

      const query = originatorDeviceId
        ? env.DB.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE device_id != ?').bind(originatorDeviceId)
        : env.DB.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions')
      const { results } = await query.all()
      if (!results || results.length === 0) return

      const payload = { listId, listName: list.name, action: detail.action, itemName: detail.itemName ?? null }
      const vapid = { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT }

      await Promise.all(results.map(async (s) => {
        try {
          const status = await sender(s, payload, vapid)
          if (status === 404 || status === 410) {
            await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(s.endpoint).run()
          }
        } catch {
          // best-effort par abonnement
        }
      }))
    } catch {
      // best-effort global
    }
  })()
  ctx.waitUntil(work)
  return work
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

// SELECT commun d'un item : le nom, le rayon et le prix proviennent du produit.
export const ITEM_SELECT = `
  SELECT i.id, i.list_id, i.product_id, i.quantity, i.checked, i.position,
         p.name, p.section_id, p.price_cents,
         s.name AS section_name, coalesce(s.position, 9999) AS section_position
  FROM items i
  JOIN products p ON p.id = i.product_id
  LEFT JOIN sections s ON s.id = p.section_id`

// Rapprochement insensible à la casse et aux espaces. Le rayon et le prix
// fournis ne s'appliquent qu'à un produit nouvellement créé : un ajout ne
// modifie jamais un produit existant.
export async function findOrCreateProduct(db, name, sectionId = null, priceCents = null) {
  const existing = await db.prepare(
    'SELECT id FROM products WHERE lower(trim(name)) = lower(trim(?))'
  ).bind(name).first()
  if (existing) return existing.id
  const row = await db.prepare(
    'INSERT INTO products (name, section_id, price_cents) VALUES (?, ?, ?) RETURNING id'
  ).bind(name, sectionId, priceCents).first()
  return row.id
}
