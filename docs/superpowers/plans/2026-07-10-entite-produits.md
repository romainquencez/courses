# Entité Produit et page de gestion — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Normaliser les articles autour d'une table `products` (nom/rayon/prix partagés entre toutes les listes) et ajouter une page `/produits` listant les produits par popularité, avec édition via la modal existante et un bouton d'accès sur l'accueil.

**Architecture:** Migration D1 `0004` : création de `products`, backfill depuis les items existants, reconstruction d'`items` avec `product_id` (les colonnes `name`/`section_id`/`price_cents` disparaissent des items). Les routes worker joignent `items → products → sections` pour conserver la forme JSON actuelle des items (+ `product_id`). Nouvelles routes `GET /products` et `PATCH /products/:id` (avec fusion au renommage). Côté front : nouvelle vue `ProductsView`, bouton 🏷️ sur l'accueil, et la modal « Modifier l'article » de `ListEditView` scinde son enregistrement en `PATCH /products/:id` (nom/rayon/prix) + `PATCH /items/:id` (quantité).

**Tech Stack:** Cloudflare Workers (Hono + zod), D1/SQLite, vitest-pool-workers, Vue 3 (script setup) + vite.

**Spec:** `docs/superpowers/specs/2026-07-10-entite-produits-design.md`

## Global Constraints

- Toute l'UI et les messages d'erreur API sont en français (ex. `{ error: 'Produit introuvable' }`).
- Prix stockés en centimes (entier), `null` = pas de prix ; schéma zod : `z.number().int().min(0).max(100_000_000).nullable()`.
- La forme JSON d'un item sérialisé reste : `id, list_id, product_id, quantity, checked, position, name, section_id, price_cents, section_name, section_position` (les 5 derniers proviennent désormais de jointures ; `product_id` est un ajout).
- Pas de notification push ni de broadcast WebSocket lors de l'édition ou de la fusion d'un produit.
- Pas de suppression de produit (ni route DELETE, ni bouton).
- Suivre les patterns existants : routes Hono par fichier dans `worker/src/routes/`, vues Vue calquées sur `SectionsView.vue`, classes CSS globales (`page`, `card`, `btn-round`, `field`, `sheet-actions`…).
- Tests worker : `cd worker && npx vitest run` (les migrations sont appliquées par `test/apply-migrations.js` ; le stockage est isolé par test).
- Build front : `cd frontend && npm run build`.

---

### Task 1 : Migration `0004_products.sql` + normalisation des routes worker

Créer la table `products`, la remplir depuis les items existants, reconstruire `items` avec `product_id`, adapter toutes les routes existantes et créer `PATCH /products/:id`. Les tests existants sont mis à jour en même temps : à la fin de la tâche, toute la suite est verte.

**Files:**
- Create: `worker/migrations/0004_products.sql`
- Create: `worker/src/routes/products.js`
- Create: `worker/test/products.test.js`
- Modify: `worker/src/routes/helpers.js`
- Modify: `worker/src/routes/items.js`
- Modify: `worker/src/routes/lists.js`
- Modify: `worker/src/index.js`
- Modify: `worker/test/api.test.js`
- Modify: `worker/test/sync.test.js`

**Interfaces:**
- Consumes: schéma existant (`sections`, `lists`, `items`), helpers `intId`, `serializeItem`, `notifyList`, `notifyPush`.
- Produces:
  - table `products(id, name, section_id, price_cents, created_at)` avec index unique sur `lower(trim(name))` ;
  - `items(id, list_id, product_id, quantity, checked, position, created_at)` ;
  - helper `findOrCreateProduct(db, name, sectionId = null, priceCents = null) → Promise<number>` (id du produit) dans `helpers.js` ;
  - constante `ITEM_SELECT` (SELECT joint items/products/sections) dans `helpers.js` ;
  - route `PATCH /api/products/:id` (body : `name?`, `section_id?`, `price_cents?`) → `{ id, name, section_id, price_cents }`, fusion si le nom normalisé existe déjà ;
  - les réponses d'items incluent `product_id`.

- [ ] **Step 1 : Écrire les tests qui échouent (`worker/test/products.test.js`)**

```js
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

test('PATCH /api/products/:id se propage à toutes les listes', async () => {
  const a = await (await call('POST', '/api/lists', { name: 'Prod A' })).json()
  const b = await (await call('POST', '/api/lists', { name: 'Prod B' })).json()
  const sections = await (await call('GET', '/api/sections')).json()
  const item = await (await call('POST', `/api/lists/${a.id}/items`, { name: 'Yaourt' })).json()
  expect(item.product_id).toBeTruthy()
  await call('POST', `/api/lists/${b.id}/items`, { name: 'yaourt' })

  const res = await call('PATCH', `/api/products/${item.product_id}`, {
    name: 'Yaourt nature', section_id: sections[4].id, price_cents: 199
  })
  expect(res.status).toBe(200)
  expect((await res.json()).name).toBe('Yaourt nature')

  for (const list of [a, b]) {
    const detail = await (await call('GET', `/api/lists/${list.id}`)).json()
    expect(detail.items[0].name).toBe('Yaourt nature')
    expect(detail.items[0].section_id).toBe(sections[4].id)
    expect(detail.items[0].price_cents).toBe(199)
  }
})

test('PATCH /api/products/:id fusionne au renommage vers un nom existant', async () => {
  const a = await (await call('POST', '/api/lists', { name: 'Fusion A' })).json()
  const tomate = await (await call('POST', `/api/lists/${a.id}/items`, { name: 'Tomate' })).json()
  const tomates = await (await call('POST', `/api/lists/${a.id}/items`, { name: 'Tomates' })).json()
  expect(tomate.product_id).not.toBe(tomates.product_id)

  const res = await call('PATCH', `/api/products/${tomate.product_id}`, { name: 'Tomates' })
  expect(res.status).toBe(200)
  expect((await res.json()).id).toBe(tomates.product_id)

  const detail = await (await call('GET', `/api/lists/${a.id}`)).json()
  expect(detail.items.every((i) => i.product_id === tomates.product_id)).toBe(true)
  expect(detail.items.every((i) => i.name === 'Tomates')).toBe(true)
})

test('PATCH /api/products/99999 répond 404', async () => {
  const res = await call('PATCH', '/api/products/99999', { name: 'x' })
  expect(res.status).toBe(404)
  expect(await res.json()).toEqual({ error: 'Produit introuvable' })
})

test("l'ajout d'un article existant ne modifie pas le produit", async () => {
  const sections = await (await call('GET', '/api/sections')).json()
  const a = await (await call('POST', '/api/lists', { name: 'Ajout A' })).json()
  const b = await (await call('POST', '/api/lists', { name: 'Ajout B' })).json()

  await call('POST', `/api/lists/${a.id}/items`, {
    name: 'Riz', section_id: sections[0].id, price_cents: 100
  })
  // Rayon/prix différents à l'ajout : ignorés car le produit existe déjà.
  const again = await (await call('POST', `/api/lists/${b.id}/items`, {
    name: 'riz', section_id: sections[1].id, price_cents: 200
  })).json()
  expect(again.section_id).toBe(sections[0].id)
  expect(again.price_cents).toBe(100)
})
```

- [ ] **Step 2 : Vérifier que les nouveaux tests échouent**

Run: `cd worker && npx vitest run test/products.test.js`
Expected: FAIL (404 sur `/api/products/:id` — route inexistante, et `product_id` absent des réponses).

- [ ] **Step 3 : Écrire la migration `worker/migrations/0004_products.sql`**

```sql
-- Normalisation : les articles deviennent des références vers une table products.
-- Le nom, le rayon et le prix vivent sur le produit ; la quantité, l'état coché
-- et la position restent propres à chaque article de liste.

CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
  price_cents INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE UNIQUE INDEX products_name_norm_idx ON products (lower(trim(name)));

-- Backfill : un produit par nom normalisé. Orthographe la plus récente,
-- rayon non nul le plus fréquent, prix non nul le plus récent.
INSERT INTO products (name, section_id, price_cents)
SELECT
  (SELECT i2.name FROM items i2
     WHERE lower(trim(i2.name)) = g.norm
     ORDER BY i2.id DESC LIMIT 1),
  (SELECT i3.section_id FROM items i3
     WHERE lower(trim(i3.name)) = g.norm AND i3.section_id IS NOT NULL
     GROUP BY i3.section_id ORDER BY count(*) DESC LIMIT 1),
  (SELECT i4.price_cents FROM items i4
     WHERE lower(trim(i4.name)) = g.norm AND i4.price_cents IS NOT NULL
     ORDER BY i4.id DESC LIMIT 1)
FROM (SELECT DISTINCT lower(trim(name)) AS norm FROM items) g;

-- Reconstruction d'items : product_id NOT NULL, suppression de name/section_id/price_cents.
CREATE TABLE items_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  quantity TEXT NOT NULL DEFAULT '',
  checked INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT INTO items_new (id, list_id, product_id, quantity, checked, position, created_at)
SELECT i.id, i.list_id, p.id, i.quantity, i.checked, i.position, i.created_at
FROM items i
JOIN products p ON lower(trim(p.name)) = lower(trim(i.name));

DROP TABLE items;
ALTER TABLE items_new RENAME TO items;

CREATE INDEX items_list_id_idx ON items(list_id);
CREATE INDEX items_product_id_idx ON items(product_id);
```

- [ ] **Step 4 : Ajouter `ITEM_SELECT` et `findOrCreateProduct` dans `worker/src/routes/helpers.js`**

Ajouter en fin de fichier :

```js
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
```

- [ ] **Step 5 : Créer `worker/src/routes/products.js` (PATCH avec fusion)**

```js
import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(200)
const priceSchema = z.number().int().min(0).max(100_000_000).nullable()

export const productRoutes = new Hono()

productRoutes.patch('/products/:id', zValidator('json', z.object({
  name: nameSchema.optional(),
  section_id: z.number().int().nullable().optional(),
  price_cents: priceSchema.optional()
})), async (c) => {
  const id = intId(c)
  const product = id && await c.env.DB.prepare('SELECT id FROM products WHERE id = ?').bind(id).first()
  if (!product) return c.json({ error: 'Produit introuvable' }, 404)

  const body = c.req.valid('json')
  let targetId = id
  if (body.name !== undefined) {
    const existing = await c.env.DB.prepare(
      'SELECT id FROM products WHERE lower(trim(name)) = lower(trim(?)) AND id != ?'
    ).bind(body.name, id).first()
    if (existing) {
      // Fusion : les articles sont rattachés au produit cible, le doublon disparaît.
      await c.env.DB.batch([
        c.env.DB.prepare('UPDATE items SET product_id = ? WHERE product_id = ?').bind(existing.id, id),
        c.env.DB.prepare('DELETE FROM products WHERE id = ?').bind(id)
      ])
      targetId = existing.id
    }
  }

  const row = await c.env.DB.prepare(
    `UPDATE products SET
       name = coalesce(?1, name),
       section_id = CASE WHEN ?2 THEN ?3 ELSE section_id END,
       price_cents = CASE WHEN ?4 THEN ?5 ELSE price_cents END
     WHERE id = ?6
     RETURNING id, name, section_id, price_cents`
  ).bind(
    body.name ?? null,
    Object.hasOwn(body, 'section_id') ? 1 : 0,
    body.section_id ?? null,
    Object.hasOwn(body, 'price_cents') ? 1 : 0,
    body.price_cents ?? null,
    targetId
  ).first()
  return c.json(row)
})
```

- [ ] **Step 6 : Monter la route dans `worker/src/index.js`**

```js
import { productRoutes } from './routes/products.js'
```

et après `app.route('/', itemRoutes)` :

```js
app.route('/', productRoutes)
```

- [ ] **Step 7 : Réécrire `worker/src/routes/items.js` sur le nouveau schéma**

Contenu complet du fichier :

```js
import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId, serializeItem, notifyList, notifyPush, ITEM_SELECT, findOrCreateProduct } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(200)
const quantitySchema = z.string().trim().max(50)
// Prix en centimes : évite les flottants ; null = pas de prix.
const priceSchema = z.number().int().min(0).max(100_000_000).nullable()

// Récupère l'ExecutionContext de façon défensive (absent dans certains contextes de test).
const safeCtx = (c) => { try { return c.executionCtx } catch { return { waitUntil() {} } } }

export const itemRoutes = new Hono()

itemRoutes.post('/lists/:id/items', zValidator('json', z.object({
  name: nameSchema,
  quantity: quantitySchema.optional(),
  section_id: z.number().int().nullable().optional(),
  price_cents: priceSchema.optional()
})), async (c) => {
  const listId = intId(c)
  const list = listId && await c.env.DB.prepare('SELECT id FROM lists WHERE id = ?').bind(listId).first()
  if (!list) return c.json({ error: 'Liste introuvable' }, 404)

  const { name, quantity = '', section_id = null, price_cents = null } = c.req.valid('json')
  const productId = await findOrCreateProduct(c.env.DB, name, section_id, price_cents)
  const inserted = await c.env.DB.prepare(
    `INSERT INTO items (list_id, product_id, quantity, position)
     VALUES (?1, ?2, ?3,
             (SELECT coalesce(max(position), -1) + 1 FROM items WHERE list_id = ?1))
     RETURNING id`
  ).bind(listId, productId, quantity).first()
  const row = await c.env.DB.prepare(`${ITEM_SELECT} WHERE i.id = ?`).bind(inserted.id).first()
  await notifyList(c.env, listId, c.req.header('X-Client-Id'), { action: 'item_added', itemName: row.name })
  notifyPush(c.env, safeCtx(c), listId, { action: 'item_added', itemName: row.name }, c.req.header('X-Device-Id'))
  return c.json(serializeItem(row), 201)
})

itemRoutes.patch('/items/:id', zValidator('json', z.object({
  quantity: quantitySchema.optional(),
  checked: z.boolean().optional()
})), async (c) => {
  const id = intId(c)
  const { quantity, checked } = c.req.valid('json')
  const updated = id && await c.env.DB.prepare(
    `UPDATE items SET
       quantity = coalesce(?1, quantity),
       checked = coalesce(?2, checked)
     WHERE id = ?3
     RETURNING id`
  ).bind(
    quantity ?? null,
    checked === undefined ? null : Number(checked),
    id
  ).first()
  if (!updated) return c.json({ error: 'Article introuvable' }, 404)
  const row = await c.env.DB.prepare(`${ITEM_SELECT} WHERE i.id = ?`).bind(id).first()
  // checked seul (sans quantity) = cocher/décocher : resync sans notif.
  const checkedOnly = checked !== undefined && quantity === undefined
  const detail = checkedOnly
    ? { action: 'item_checked' }
    : { action: 'item_updated', itemName: row.name }
  await notifyList(c.env, row.list_id, c.req.header('X-Client-Id'), detail)
  if (!checkedOnly) notifyPush(c.env, safeCtx(c), row.list_id, detail, c.req.header('X-Device-Id'))
  return c.json(serializeItem(row))
})

itemRoutes.delete('/items/:id', async (c) => {
  const id = intId(c)
  const item = id && await c.env.DB.prepare(
    'SELECT i.list_id, p.name FROM items i JOIN products p ON p.id = i.product_id WHERE i.id = ?'
  ).bind(id).first()
  if (!item) return c.json({ error: 'Article introuvable' }, 404)
  await c.env.DB.prepare('DELETE FROM items WHERE id = ?').bind(id).run()
  await notifyList(c.env, item.list_id, c.req.header('X-Client-Id'), { action: 'item_deleted', itemName: item.name })
  notifyPush(c.env, safeCtx(c), item.list_id, { action: 'item_deleted', itemName: item.name }, c.req.header('X-Device-Id'))
  return c.body(null, 204)
})
```

- [ ] **Step 8 : Adapter `worker/src/routes/lists.js`**

Trois changements (le reste du fichier est inchangé) :

Import :

```js
import { intId, serializeItem, notifyList, ITEM_SELECT } from './helpers.js'
```

`GET /products/popular` (réécrit sur le nouveau schéma, supprimé en Task 2) :

```js
listRoutes.get('/products/popular', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.name, p.section_id, count(DISTINCT i.list_id) AS list_count
     FROM products p
     LEFT JOIN items i ON i.product_id = p.id
     GROUP BY p.id
     ORDER BY list_count DESC, p.name COLLATE NOCASE
     LIMIT 30`
  ).all()
  return c.json(results)
})
```

Requête des items dans `GET /lists/:id` :

```js
  const { results } = await c.env.DB.prepare(
    `${ITEM_SELECT}
     WHERE i.list_id = ?
     ORDER BY section_position, i.position, i.id`
  ).bind(id).all()
  return c.json({ ...list, items: results.map(serializeItem) })
```

Copie des items dans `POST /lists/:id/duplicate` :

```js
    db.prepare(
      `INSERT INTO items (list_id, product_id, quantity, checked, position)
       SELECT (SELECT max(id) FROM lists), product_id, quantity, 0, position
       FROM items WHERE list_id = ?`
    ).bind(source.id),
```

- [ ] **Step 9 : Mettre à jour `worker/test/api.test.js`**

Remplacer le test `CRUD articles : ajout, cochage, compteurs, changement de rayon, suppression` par :

```js
test('CRUD articles : ajout, cochage, compteurs, changement de rayon, suppression', async () => {
  const list = await (await call('POST', '/api/lists', { name: 'Avec articles' })).json()
  const sections = await (await call('GET', '/api/sections')).json()

  let res = await call('POST', `/api/lists/${list.id}/items`, {
    name: 'Pommes', quantity: '1 kg', section_id: sections[0].id
  })
  expect(res.status).toBe(201)
  const item = await res.json()
  expect(item.checked).toBe(false)
  expect(item.position).toBe(0)
  expect(item.product_id).toBeTruthy()

  res = await call('POST', `/api/lists/${list.id}/items`, { name: 'Lessive' })
  expect(res.status).toBe(201)
  expect((await res.json()).position).toBe(1)

  res = await call('PATCH', `/api/items/${item.id}`, { checked: true })
  expect(res.status).toBe(200)
  expect((await res.json()).checked).toBe(true)

  res = await call('GET', `/api/lists/${list.id}`)
  const detail = await res.json()
  expect(detail.items.length).toBe(2)
  expect(detail.items[0].name).toBe('Pommes')
  expect(detail.items[0].section_name).toBe(sections[0].name)

  res = await call('GET', '/api/lists')
  const summary = (await res.json()).find((l) => l.id === list.id)
  expect(summary.total_items).toBe(2)
  expect(summary.checked_items).toBe(1)

  // Le rayon vit désormais sur le produit ; la quantité reste sur l'article.
  res = await call('PATCH', `/api/products/${item.product_id}`, { section_id: sections[1].id })
  expect(res.status).toBe(200)
  res = await call('PATCH', `/api/items/${item.id}`, { quantity: '2 kg' })
  const moved = await res.json()
  expect(moved.section_id).toBe(sections[1].id)
  expect(moved.quantity).toBe('2 kg')
  expect(moved.checked).toBe(true)

  res = await call('DELETE', `/api/items/${item.id}`)
  expect(res.status).toBe(204)
})
```

Remplacer le test `prix optionnel : création, modification, effacement, exposition via GET` par :

```js
test('prix optionnel : création, modification, effacement, exposition via GET', async () => {
  const list = await (await call('POST', '/api/lists', { name: 'Avec prix' })).json()

  // Création avec prix (porté par le produit)
  let res = await call('POST', `/api/lists/${list.id}/items`, { name: 'Beurre', price_cents: 250 })
  expect(res.status).toBe(201)
  const beurre = await res.json()
  expect(beurre.price_cents).toBe(250)

  // Création sans prix → null
  const sel = await (await call('POST', `/api/lists/${list.id}/items`, { name: 'Sel' })).json()
  expect(sel.price_cents).toBe(null)

  // Modification du prix via le produit
  res = await call('PATCH', `/api/products/${beurre.product_id}`, { price_cents: 310 })
  expect(res.status).toBe(200)
  expect((await res.json()).price_cents).toBe(310)

  // Un PATCH d'article ne touche pas le prix
  res = await call('PATCH', `/api/items/${beurre.id}`, { checked: true })
  expect((await res.json()).price_cents).toBe(310)

  // Effacement du prix (null explicite)
  res = await call('PATCH', `/api/products/${beurre.product_id}`, { price_cents: null })
  expect((await res.json()).price_cents).toBe(null)

  // GET liste expose price_cents sur chaque article
  const detail = await (await call('GET', `/api/lists/${list.id}`)).json()
  const found = detail.items.find((i) => i.id === sel.id)
  expect(found.price_cents).toBe(null)

  // Prix négatif ou non entier refusé
  res = await call('POST', `/api/lists/${list.id}/items`, { name: 'KO', price_cents: -1 })
  expect(res.status).toBe(400)
  res = await call('PATCH', `/api/products/${sel.product_id}`, { price_cents: 1.5 })
  expect(res.status).toBe(400)
})
```

Dans le test `404 sur les articles inexistants`, remplacer la première requête :

```js
  let res = await call('PATCH', '/api/items/99999', { checked: true })
```

Le test `la suppression d'un rayon conserve les articles (section_id null)`, les deux tests de duplication et le test `GET /api/products/popular …` restent inchangés (comportements préservés par les jointures et le FK `ON DELETE SET NULL` sur `products.section_id`).

- [ ] **Step 10 : Mettre à jour `worker/test/sync.test.js`**

Le PATCH d'item n'accepte plus `name` : les deux tests concernés passent par `quantity`. Remplacer le test `modification (name) : broadcast action item_updated avec le nom` par :

```js
test('modification (quantity) : broadcast action item_updated avec le nom', async () => {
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
    body: JSON.stringify({ quantity: '2' })
  }, env)

  const msg = JSON.parse(await received)
  expect(msg.action).toBe('item_updated')
  expect(msg.itemName).toBe('Pain')
})
```

Remplacer le test `PATCH mixte checked+name : broadcast action item_updated avec le nom` par :

```js
test('PATCH mixte checked+quantity : broadcast action item_updated avec le nom', async () => {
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
    body: JSON.stringify({ checked: true, quantity: '2' })
  }, env)

  const msg = JSON.parse(await received)
  expect(msg.action).toBe('item_updated')
  expect(msg.itemName).toBe('Pain')
})
```

Les autres tests de `sync.test.js` et tout `push.test.js` sont inchangés.

- [ ] **Step 11 : Lancer toute la suite worker**

Run: `cd worker && npx vitest run`
Expected: PASS — tous les fichiers (`api`, `sync`, `push`, `webpush`, `products`) verts.

- [ ] **Step 12 : Commit**

```bash
git add worker/migrations/0004_products.sql worker/src/routes/products.js \
  worker/src/routes/helpers.js worker/src/routes/items.js worker/src/routes/lists.js \
  worker/src/index.js worker/test/products.test.js worker/test/api.test.js worker/test/sync.test.js
git commit -m "feat(worker): table products, normalisation des items et PATCH /products/:id

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 2 : `GET /products` et `product_id` à la création d'article

Ajouter la liste complète des produits triée par popularité, accepter `product_id` dans `POST /lists/:id/items`, et supprimer `GET /products/popular`.

**Files:**
- Modify: `worker/src/routes/products.js`
- Modify: `worker/src/routes/items.js`
- Modify: `worker/src/routes/lists.js` (suppression de la route popular)
- Modify: `worker/test/products.test.js`
- Modify: `worker/test/api.test.js` (le test popular est remplacé)

**Interfaces:**
- Consumes: `findOrCreateProduct`, `ITEM_SELECT`, table `products` (Task 1).
- Produces:
  - `GET /api/products` → `[{ id, name, section_id, section_name, price_cents, list_count }]`, tri `list_count DESC, name COLLATE NOCASE ASC`, sans limite, produits à 0 liste inclus ;
  - `POST /api/lists/:id/items` accepte `{ product_id }` OU `{ name, section_id?, price_cents? }` (+ `quantity?` dans les deux cas) ; 404 `{ error: 'Produit introuvable' }` si `product_id` inconnu ; 400 si ni `name` ni `product_id` ;
  - `GET /api/products/popular` n'existe plus (404).

- [ ] **Step 1 : Écrire les tests qui échouent (ajout à `worker/test/products.test.js`)**

```js
test('GET /api/products liste tout, trié par nombre de listes distinctes', async () => {
  const sections = await (await call('GET', '/api/sections')).json()
  const a = await (await call('POST', '/api/lists', { name: 'Cat A' })).json()
  const b = await (await call('POST', '/api/lists', { name: 'Cat B' })).json()
  await call('POST', `/api/lists/${a.id}/items`, { name: 'Café', section_id: sections[0].id, price_cents: 450 })
  await call('POST', `/api/lists/${b.id}/items`, { name: 'café' })
  await call('POST', `/api/lists/${b.id}/items`, { name: ' Café ' })
  await call('POST', `/api/lists/${b.id}/items`, { name: 'Thé' })

  const res = await call('GET', '/api/products')
  expect(res.status).toBe(200)
  const products = await res.json()

  const cafe = products.find((p) => p.name === 'Café')
  const the = products.find((p) => p.name === 'Thé')
  // Le doublon dans B ne compte qu'une fois
  expect(cafe.list_count).toBe(2)
  expect(the.list_count).toBe(1)
  expect(products.indexOf(cafe)).toBeLessThan(products.indexOf(the))
  expect(cafe.section_name).toBe(sections[0].name)
  expect(cafe.price_cents).toBe(450)
})

test('GET /api/products conserve les produits absents de toute liste', async () => {
  const a = await (await call('POST', '/api/lists', { name: 'Éphémère' })).json()
  await call('POST', `/api/lists/${a.id}/items`, { name: 'Unique' })
  await call('DELETE', `/api/lists/${a.id}`)

  const products = await (await call('GET', '/api/products')).json()
  const orphan = products.find((p) => p.name === 'Unique')
  expect(orphan.list_count).toBe(0)
})

test('POST /api/lists/:id/items accepte product_id', async () => {
  const a = await (await call('POST', '/api/lists', { name: 'Par id A' })).json()
  const b = await (await call('POST', '/api/lists', { name: 'Par id B' })).json()
  const item = await (await call('POST', `/api/lists/${a.id}/items`, { name: 'Miel', price_cents: 600 })).json()

  const res = await call('POST', `/api/lists/${b.id}/items`, { product_id: item.product_id, quantity: '2' })
  expect(res.status).toBe(201)
  const linked = await res.json()
  expect(linked.name).toBe('Miel')
  expect(linked.price_cents).toBe(600)
  expect(linked.quantity).toBe('2')

  const ko = await call('POST', `/api/lists/${b.id}/items`, { product_id: 99999 })
  expect(ko.status).toBe(404)
  expect(await ko.json()).toEqual({ error: 'Produit introuvable' })

  const vide = await call('POST', `/api/lists/${b.id}/items`, {})
  expect(vide.status).toBe(400)
})
```

- [ ] **Step 2 : Vérifier que les nouveaux tests échouent**

Run: `cd worker && npx vitest run test/products.test.js`
Expected: FAIL (`GET /api/products` → 404 ; `product_id` refusé par le schéma zod du POST).

- [ ] **Step 3 : Ajouter `GET /products` dans `worker/src/routes/products.js`**

Avant la route PATCH :

```js
productRoutes.get('/products', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.name, p.section_id, s.name AS section_name, p.price_cents,
            count(DISTINCT i.list_id) AS list_count
     FROM products p
     LEFT JOIN sections s ON s.id = p.section_id
     LEFT JOIN items i ON i.product_id = p.id
     GROUP BY p.id
     ORDER BY list_count DESC, p.name COLLATE NOCASE`
  ).all()
  return c.json(results)
})
```

- [ ] **Step 4 : Accepter `product_id` dans `POST /lists/:id/items` (`worker/src/routes/items.js`)**

Remplacer la route POST par :

```js
itemRoutes.post('/lists/:id/items', zValidator('json', z.object({
  product_id: z.number().int().positive().optional(),
  name: nameSchema.optional(),
  quantity: quantitySchema.optional(),
  section_id: z.number().int().nullable().optional(),
  price_cents: priceSchema.optional()
}).refine((b) => b.product_id !== undefined || b.name !== undefined, {
  message: 'name ou product_id requis'
})), async (c) => {
  const listId = intId(c)
  const list = listId && await c.env.DB.prepare('SELECT id FROM lists WHERE id = ?').bind(listId).first()
  if (!list) return c.json({ error: 'Liste introuvable' }, 404)

  const { product_id, name, quantity = '', section_id = null, price_cents = null } = c.req.valid('json')
  let productId
  if (product_id !== undefined) {
    const product = await c.env.DB.prepare('SELECT id FROM products WHERE id = ?').bind(product_id).first()
    if (!product) return c.json({ error: 'Produit introuvable' }, 404)
    productId = product.id
  } else {
    productId = await findOrCreateProduct(c.env.DB, name, section_id, price_cents)
  }
  const inserted = await c.env.DB.prepare(
    `INSERT INTO items (list_id, product_id, quantity, position)
     VALUES (?1, ?2, ?3,
             (SELECT coalesce(max(position), -1) + 1 FROM items WHERE list_id = ?1))
     RETURNING id`
  ).bind(listId, productId, quantity).first()
  const row = await c.env.DB.prepare(`${ITEM_SELECT} WHERE i.id = ?`).bind(inserted.id).first()
  await notifyList(c.env, listId, c.req.header('X-Client-Id'), { action: 'item_added', itemName: row.name })
  notifyPush(c.env, safeCtx(c), listId, { action: 'item_added', itemName: row.name }, c.req.header('X-Device-Id'))
  return c.json(serializeItem(row), 201)
})
```

- [ ] **Step 5 : Supprimer `GET /products/popular` de `worker/src/routes/lists.js` et son test**

Supprimer entièrement le bloc `listRoutes.get('/products/popular', …)` de `lists.js`, et supprimer le test `GET /api/products/popular classe les produits par nombre de listes distinctes` de `worker/test/api.test.js` (le tri et le comptage sont couverts par les tests de `GET /api/products`).

- [ ] **Step 6 : Lancer toute la suite worker**

Run: `cd worker && npx vitest run`
Expected: PASS.

- [ ] **Step 7 : Commit**

```bash
git add worker/src/routes/products.js worker/src/routes/items.js worker/src/routes/lists.js \
  worker/test/products.test.js worker/test/api.test.js
git commit -m "feat(worker): GET /products trié par popularité et création d'article par product_id

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 3 : Vue `/produits` et bouton d'accès sur l'accueil

**Files:**
- Create: `frontend/src/views/ProductsView.vue`
- Modify: `frontend/src/api.js`
- Modify: `frontend/src/main.js`
- Modify: `frontend/src/views/HomeView.vue` (bouton d'en-tête uniquement)

**Interfaces:**
- Consumes: `GET /api/products`, `PATCH /api/products/:id` (Tasks 1–2), `api.sections.all()`, `SheetModal`, helpers `parsePriceToCents`/`formatCents`/`centsToInput` de `price.js`, classes CSS globales.
- Produces: route front `/produits`, `api.products.all()` et `api.products.update(id, data)` (utilisés aussi par Task 4).

- [ ] **Step 1 : Ajouter les méthodes produits dans `frontend/src/api.js`**

Remplacer le bloc `products` par (la méthode `popular` disparaît en Task 4, `HomeView` l'utilise encore) :

```js
  products: {
    all: () => request('GET', '/products'),
    popular: () => request('GET', '/products/popular'),
    update: (id, data) => request('PATCH', `/products/${id}`, data)
  },
```

- [ ] **Step 2 : Créer `frontend/src/views/ProductsView.vue`**

```vue
<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api.js'
import { parsePriceToCents, formatCents, centsToInput } from '../price.js'
import SheetModal from '../components/SheetModal.vue'

const router = useRouter()
const products = ref([])
const sections = ref([])

const editing = ref(null)
const editName = ref('')
const editSection = ref(null)
const editPrice = ref('')

async function load() {
  const [p, s] = await Promise.all([api.products.all(), api.sections.all()])
  products.value = p
  sections.value = s
}

onMounted(load)

function openEdit(product) {
  editing.value = product
  editName.value = product.name
  editSection.value = product.section_id
  editPrice.value = centsToInput(product.price_cents)
}

async function saveEdit() {
  if (!editName.value.trim()) return
  await api.products.update(editing.value.id, {
    name: editName.value.trim(),
    section_id: editSection.value,
    price_cents: parsePriceToCents(editPrice.value)
  })
  editing.value = null
  await load()
}
</script>

<template>
  <div class="page">
    <header class="page-head">
      <button class="btn-round" aria-label="Retour" @click="router.push('/')">←</button>
      <h1 class="page-title">Produits</h1>
    </header>

    <p class="subtitle" style="margin-bottom: 14px">
      Du plus utilisé au moins utilisé. Modifier un produit s'applique à toutes les listes.
    </p>

    <div v-if="products.length === 0" class="empty">
      <span class="glyph">🏷️</span>
      Aucun produit pour l'instant.<br />
      Ajoutez des articles à une liste pour les retrouver ici.
    </div>

    <div v-else class="card">
      <button
        v-for="product in products"
        :key="product.id"
        class="product-row"
        @click="openEdit(product)"
      >
        <span class="product-name">{{ product.name }}</span>
        <span v-if="product.price_cents != null" class="product-price">
          {{ formatCents(product.price_cents) }}
        </span>
        <span class="product-count">
          {{ product.list_count }} liste{{ product.list_count > 1 ? 's' : '' }}
        </span>
        <span class="product-chevron">›</span>
      </button>
    </div>

    <SheetModal v-if="editing" title="Modifier le produit" @close="editing = null">
      <div class="field">
        <label for="edit-product-name">Nom</label>
        <input id="edit-product-name" v-model="editName" autocomplete="off" />
      </div>
      <div class="field">
        <label for="edit-product-price">Prix (€)</label>
        <input
          id="edit-product-price"
          v-model="editPrice"
          placeholder="ex. 2,50"
          inputmode="decimal"
          autocomplete="off"
        />
      </div>
      <div class="field">
        <label for="edit-product-section">Rayon</label>
        <select id="edit-product-section" v-model="editSection">
          <option :value="null">Sans rayon</option>
          <option v-for="s in sections" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
      </div>
      <div class="sheet-actions">
        <button class="btn-cancel" @click="editing = null">Annuler</button>
        <button class="btn-primary" @click="saveEdit">Enregistrer</button>
      </div>
    </SheetModal>
  </div>
</template>

<style scoped>
.product-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 14px 16px;
  border-bottom: 1px solid var(--line);
  font-size: 16px;
  text-align: left;
}

.product-row:last-child {
  border-bottom: none;
}

.product-name {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  font-weight: 500;
}

.product-price {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 14px;
  color: var(--ink-soft);
  flex-shrink: 0;
}

.product-count {
  color: var(--green-deep);
  font-size: 13px;
  font-weight: 600;
  background: var(--green-soft);
  border-radius: 8px;
  padding: 3px 8px;
  flex-shrink: 0;
}

.product-chevron {
  color: var(--ink-faint);
  font-size: 20px;
}
</style>
```

- [ ] **Step 3 : Déclarer la route dans `frontend/src/main.js`**

Ajouter l'import :

```js
import ProductsView from './views/ProductsView.vue'
```

et la route après `/rayons` :

```js
    { path: '/produits', component: ProductsView }
```

- [ ] **Step 4 : Ajouter le bouton sur l'accueil (`frontend/src/views/HomeView.vue`)**

Dans le `<header class="page-head">`, insérer entre le bouton notifications et le bouton rayons :

```html
      <button class="btn-round" aria-label="Gérer les produits" @click="router.push('/produits')">
        🏷️
      </button>
```

- [ ] **Step 5 : Vérifier le build**

Run: `cd frontend && npm run build`
Expected: build vite sans erreur.

- [ ] **Step 6 : Vérification manuelle rapide**

Lancer le worker (`cd worker && npx wrangler dev`) et le front (`cd frontend && npm run dev`), ouvrir l'app : bouton 🏷️ sur l'accueil → page Produits triée, clic sur un produit → modal, enregistrement → liste rechargée. Si l'environnement ne permet pas ce test manuel, le signaler dans le rapport de tâche.

- [ ] **Step 7 : Commit**

```bash
git add frontend/src/views/ProductsView.vue frontend/src/api.js frontend/src/main.js \
  frontend/src/views/HomeView.vue
git commit -m "feat(front): page /produits triée par popularité et bouton d'accès sur l'accueil

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 4 : Brancher les modals existantes sur les produits

La modal « Modifier l'article » édite le produit (nom/rayon/prix) + l'article (quantité) ; la modal « Nouvelle liste » consomme `GET /products` et crée les articles par `product_id`.

**Files:**
- Modify: `frontend/src/api.js` (suppression de `products.popular`)
- Modify: `frontend/src/views/HomeView.vue`
- Modify: `frontend/src/views/ListEditView.vue`

**Interfaces:**
- Consumes: `api.products.all()`, `api.products.update(id, data)` (Task 3), `product_id` présent sur chaque item de `GET /lists/:id` (Task 1), `POST /lists/:id/items` avec `product_id` (Task 2).
- Produces: rien de nouveau pour d'autres tâches (dernière tâche).

- [ ] **Step 1 : Supprimer `products.popular` de `frontend/src/api.js`**

Le bloc `products` devient :

```js
  products: {
    all: () => request('GET', '/products'),
    update: (id, data) => request('PATCH', `/products/${id}`, data)
  },
```

- [ ] **Step 2 : Adapter la modal « Nouvelle liste » (`frontend/src/views/HomeView.vue`)**

Dans `openCreate()`, remplacer l'appel :

```js
    popular.value = (await api.products.all()).slice(0, 30)
```

Remplacer `toggleProduct` et `isSelected` (les produits ont maintenant un id stable) :

```js
function toggleProduct(p) {
  const i = selectedProducts.value.findIndex((x) => x.id === p.id)
  if (i === -1) selectedProducts.value.push(p)
  else selectedProducts.value.splice(i, 1)
}

function isSelected(p) {
  return selectedProducts.value.some((x) => x.id === p.id)
}
```

Dans `create()`, remplacer la boucle d'ajout :

```js
    for (const p of selectedProducts.value) {
      await api.items.create(list.id, { product_id: p.id })
    }
```

Dans le template, la clé des chips devient l'id :

```html
          <button
            v-for="p in popular"
            :key="p.id"
```

- [ ] **Step 3 : Scinder l'enregistrement de la modal « Modifier l'article » (`frontend/src/views/ListEditView.vue`)**

Remplacer `saveEdit()` par :

```js
async function saveEdit() {
  if (!editName.value.trim()) return
  // Nom, rayon et prix vivent sur le produit (propagés à toutes les listes) ;
  // seule la quantité est propre à l'article.
  await api.products.update(editingItem.value.product_id, {
    name: editName.value.trim(),
    section_id: editSection.value,
    price_cents: parsePriceToCents(editPrice.value)
  })
  await api.items.update(editingItem.value.id, { quantity: editQty.value.trim() })
  editingItem.value = null
  await load()
}
```

Le formulaire d'ajout rapide et `removeItem()` sont inchangés (le POST par `name` fait le find-or-create côté serveur ; supprimer un article ne supprime jamais le produit).

- [ ] **Step 4 : Vérifier le build**

Run: `cd frontend && npm run build`
Expected: build vite sans erreur.

- [ ] **Step 5 : Vérification manuelle de bout en bout**

Avec `wrangler dev` + `npm run dev` :
1. Créer une liste, ajouter « Tomates » avec rayon et prix.
2. Créer une seconde liste ; dans la modal de création, cocher « Tomates » dans les produits fréquents → l'article arrive avec rayon et prix.
3. Dans la première liste, ouvrir « Tomates », changer le nom et le prix → vérifier la propagation dans la seconde liste.
4. Page `/produits` : vérifier le tri, éditer un produit, vérifier la mise à jour.
5. Renommer un produit vers le nom d'un autre → vérifier la fusion (une seule entrée sur `/produits`).

Si l'environnement ne permet pas ce test manuel, le signaler dans le rapport de tâche.

- [ ] **Step 6 : Lancer une dernière fois toute la suite worker**

Run: `cd worker && npx vitest run`
Expected: PASS.

- [ ] **Step 7 : Commit**

```bash
git add frontend/src/api.js frontend/src/views/HomeView.vue frontend/src/views/ListEditView.vue
git commit -m "feat(front): édition de produit depuis les modals et suggestions par product_id

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

## Notes de déploiement (hors tâches)

- La migration `0004` s'applique en production via `npx wrangler d1 migrations apply` (voir `docs/push-deploy.md` pour le flux habituel). Front et worker doivent être déployés ensemble : l'ancien front appelle `/products/popular` qui disparaît.
- Aucun changement de bindings dans `wrangler.jsonc`.
