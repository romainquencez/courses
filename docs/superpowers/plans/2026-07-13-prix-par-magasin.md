# Prix par magasin — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** Remplacer le prix unique d'un produit par 0..n prix, chacun obligatoirement lié à un magasin, avec saisie dans les modals produit et sélecteur de magasin dans les vues de liste ; les données de prix existantes sont supprimées.

**Architecture :** Table de liaison D1 `product_prices` (produit × magasin, `UNIQUE`, cascades) et suppression de `products.price_cents` ; `PATCH /products/:id` remplace les prix atomiquement (`db.batch`) ; `GET /products` et `GET /lists/:id` attachent `prices: [{ store_id, price_cents }]`. Côté front : composant `StorePriceFields` partagé par les deux modals produit, sélecteur de magasin local (non persisté) dans ListEditView et ShoppingView pilotant prix affichés et total.

**Tech Stack :** Cloudflare Workers (Hono, zod, D1), vitest + @cloudflare/vitest-pool-workers, Vue 3 + vue-router, Vite.

**Spec :** `docs/superpowers/specs/2026-07-13-prix-par-magasin-design.md`

## Global Constraints

- `price_cents` : entier `0..100_000_000` ; `store_id` : entier > 0.
- `prices` = tableau complet, remplacement atomique ; `store_id` dupliqué dans le tableau → 400 ; `store_id` inconnu → 400 `{ "error": "Magasin inconnu" }`.
- `PATCH /products/:id` et `POST /lists/:id/items` deviennent stricts : `price_cents` plat → 400.
- Tri des `prices` renvoyés : `store_id` croissant.
- Sélecteur de magasin : état local du composant, non persisté, aucun magasin par défaut → aucun prix ni total affiché.
- Messages UI et erreurs en français ; identifiants de code en anglais.
- Pas de notification push ni de synchro WebSocket nouvelles.
- Les migrations de test sont chargées automatiquement depuis `worker/migrations/` par `worker/vitest.config.js`.

---

### Task 1 : Worker — table `product_prices` et API

**Files:**
- Create: `worker/migrations/0006_product_prices.sql`
- Create: `worker/test/product-prices.test.js`
- Modify: `worker/src/routes/helpers.js` (ITEM_SELECT, findOrCreateProduct, nouvel export `pricesByProduct`)
- Modify: `worker/src/routes/products.js` (réécriture GET + PATCH)
- Modify: `worker/src/routes/items.js` (schéma POST strict sans prix)
- Modify: `worker/src/routes/lists.js` (GET /lists/:id attache les prix)
- Modify: `worker/test/products.test.js`, `worker/test/api.test.js` (retrait des usages de `price_cents`)

**Interfaces:**
- Consumes: tables `products`, `stores`, `items` existantes ; `intId`, `serializeItem` de `helpers.js`.
- Produces (contrat consommé par les Tasks 2 et 3) :
  - `GET /api/products` → `[{ id, name, section_id, section_name, list_count, prices: [{ store_id, price_cents }] }]` (plus de `price_cents` plat) ;
  - `PATCH /api/products/:id` accepte `{ name?, section_id?, prices? }` (strict) et répond `{ id, name, section_id, prices }` ;
  - `GET /api/lists/:id` → items avec `prices: [{ store_id, price_cents }]` (les réponses unitaires de POST/PATCH item ne portent pas `prices` : le front recharge la liste) ;
  - `POST /api/lists/:id/items` strict (name/product_id/quantity/section_id seulement) ;
  - `pricesByProduct(db, productIds)` → `{ [product_id]: [{ store_id, price_cents }] }`.

- [ ] **Step 1 : Écrire la migration**

Créer `worker/migrations/0006_product_prices.sql` :

```sql
-- Prix par magasin : un produit a 0..n prix, chacun obligatoirement lié à un
-- magasin. Les anciennes données de prix (colonne unique) sont abandonnées
-- sans reprise (décision de la spec).

CREATE TABLE product_prices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  price_cents INTEGER NOT NULL,
  UNIQUE (product_id, store_id)
);

CREATE INDEX product_prices_product_id_idx ON product_prices(product_id);

ALTER TABLE products DROP COLUMN price_cents;
```

(`products.price_cents` n'est ni indexée ni contrainte : `DROP COLUMN` est supporté.)

- [ ] **Step 2 : Écrire les nouveaux tests (en échec)**

Créer `worker/test/product-prices.test.js` :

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

// Crée une liste + un article et renvoie le product_id associé.
async function createProduct(name) {
  const list = await (await call('POST', '/api/lists', { name: `Liste ${name}` })).json()
  const item = await (await call('POST', `/api/lists/${list.id}/items`, { name })).json()
  return { list, item, productId: item.product_id }
}

test('PATCH /api/products/:id crée, remplace, préserve et vide les prix', async () => {
  const { productId } = await createProduct('Beurre')
  const lidl = await (await call('POST', '/api/stores', { name: 'Lidl' })).json()
  const auchan = await (await call('POST', '/api/stores', { name: 'Auchan' })).json()

  let res = await call('PATCH', `/api/products/${productId}`, {
    prices: [
      { store_id: auchan.id, price_cents: 310 },
      { store_id: lidl.id, price_cents: 250 }
    ]
  })
  expect(res.status).toBe(200)
  // Tri par store_id croissant (lidl créé avant auchan)
  expect((await res.json()).prices).toEqual([
    { store_id: lidl.id, price_cents: 250 },
    { store_id: auchan.id, price_cents: 310 }
  ])

  // Remplacement complet : le prix Auchan disparaît
  res = await call('PATCH', `/api/products/${productId}`, {
    prices: [{ store_id: lidl.id, price_cents: 199 }]
  })
  expect((await res.json()).prices).toEqual([{ store_id: lidl.id, price_cents: 199 }])

  // PATCH sans `prices` : prix inchangés
  res = await call('PATCH', `/api/products/${productId}`, { name: 'Beurre doux' })
  expect((await res.json()).prices).toEqual([{ store_id: lidl.id, price_cents: 199 }])

  // Vidage explicite
  res = await call('PATCH', `/api/products/${productId}`, { prices: [] })
  expect((await res.json()).prices).toEqual([])
})

test('PATCH /api/products/:id valide magasins, doublons et ancien contrat', async () => {
  const { productId } = await createProduct('Sel')
  const store = await (await call('POST', '/api/stores', { name: 'Casino' })).json()

  let res = await call('PATCH', `/api/products/${productId}`, {
    prices: [{ store_id: 99999, price_cents: 100 }]
  })
  expect(res.status).toBe(400)
  expect(await res.json()).toEqual({ error: 'Magasin inconnu' })

  res = await call('PATCH', `/api/products/${productId}`, {
    prices: [
      { store_id: store.id, price_cents: 100 },
      { store_id: store.id, price_cents: 200 }
    ]
  })
  expect(res.status).toBe(400)

  // L'ancien contrat plat est refusé (schéma strict)
  res = await call('PATCH', `/api/products/${productId}`, { price_cents: 100 })
  expect(res.status).toBe(400)

  // Prix négatif ou non entier refusé
  res = await call('PATCH', `/api/products/${productId}`, {
    prices: [{ store_id: store.id, price_cents: -1 }]
  })
  expect(res.status).toBe(400)
  res = await call('PATCH', `/api/products/${productId}`, {
    prices: [{ store_id: store.id, price_cents: 1.5 }]
  })
  expect(res.status).toBe(400)
})

test('GET /api/products et GET /api/lists/:id exposent les prix', async () => {
  const { list, productId } = await createProduct('Riz')
  const store = await (await call('POST', '/api/stores', { name: 'Grand Frais' })).json()
  await call('PATCH', `/api/products/${productId}`, {
    prices: [{ store_id: store.id, price_cents: 450 }]
  })

  const products = await (await call('GET', '/api/products')).json()
  const riz = products.find((p) => p.id === productId)
  expect(riz.prices).toEqual([{ store_id: store.id, price_cents: 450 }])
  expect(riz.price_cents).toBeUndefined()

  const detail = await (await call('GET', `/api/lists/${list.id}`)).json()
  expect(detail.items[0].prices).toEqual([{ store_id: store.id, price_cents: 450 }])
})

test('POST /api/lists/:id/items refuse price_cents (schéma strict)', async () => {
  const list = await (await call('POST', '/api/lists', { name: 'Strict POST' })).json()
  const res = await call('POST', `/api/lists/${list.id}/items`, { name: 'KO', price_cents: 100 })
  expect(res.status).toBe(400)
})

test('supprimer un magasin supprime ses prix (cascade)', async () => {
  const { productId } = await createProduct('Café')
  const store = await (await call('POST', '/api/stores', { name: 'Éphémère' })).json()
  await call('PATCH', `/api/products/${productId}`, {
    prices: [{ store_id: store.id, price_cents: 300 }]
  })

  await call('DELETE', `/api/stores/${store.id}`)

  const products = await (await call('GET', '/api/products')).json()
  expect(products.find((p) => p.id === productId).prices).toEqual([])
})

test('la fusion de produits conserve les prix de la cible et jette ceux de la source', async () => {
  const { list, productId: sourceId } = await createProduct('Tomate')
  const target = await (await call('POST', `/api/lists/${list.id}/items`, { name: 'Tomates' })).json()
  const store = await (await call('POST', '/api/stores', { name: 'Marché' })).json()
  await call('PATCH', `/api/products/${sourceId}`, {
    prices: [{ store_id: store.id, price_cents: 100 }]
  })
  await call('PATCH', `/api/products/${target.product_id}`, {
    prices: [{ store_id: store.id, price_cents: 200 }]
  })

  // Renommage de la source vers le nom de la cible → fusion
  const res = await call('PATCH', `/api/products/${sourceId}`, { name: 'Tomates' })
  expect(res.status).toBe(200)
  const merged = await res.json()
  expect(merged.id).toBe(target.product_id)
  expect(merged.prices).toEqual([{ store_id: store.id, price_cents: 200 }])
})

test('la fusion avec prices fournis remplace les prix de la cible', async () => {
  const { list, productId: sourceId } = await createProduct('Pomme')
  const target = await (await call('POST', `/api/lists/${list.id}/items`, { name: 'Pommes' })).json()
  const store = await (await call('POST', '/api/stores', { name: 'Verger' })).json()
  await call('PATCH', `/api/products/${target.product_id}`, {
    prices: [{ store_id: store.id, price_cents: 200 }]
  })

  const res = await call('PATCH', `/api/products/${sourceId}`, {
    name: 'Pommes',
    prices: [{ store_id: store.id, price_cents: 150 }]
  })
  expect(res.status).toBe(200)
  const merged = await res.json()
  expect(merged.id).toBe(target.product_id)
  expect(merged.prices).toEqual([{ store_id: store.id, price_cents: 150 }])
})
```

- [ ] **Step 3 : Vérifier que les nouveaux tests échouent**

Run : `cd worker && npx vitest run test/product-prices.test.js`
Expected : FAIL. La migration du Step 1 est déjà chargée par le pool de test (la table existe), mais le code ne la sert pas encore : `PATCH /products` ignore la clé `prices` (non déclarée au schéma actuel), donc les réponses ne portent pas `prices` et les `toEqual` échouent ; `POST items` accepte encore `price_cents` (201 reçu là où 400 est attendu). Attention : la suppression de `products.price_cents` par la migration fait AUSSI échouer une partie de la suite existante (`ITEM_SELECT` référence `p.price_cents`) — c'est attendu à ce stade, les Steps 4-8 la remettent au vert.

- [ ] **Step 4 : Adapter `helpers.js`**

Dans `worker/src/routes/helpers.js` :

Remplacer `ITEM_SELECT` (retrait de `p.price_cents`) :

```js
// SELECT commun d'un item : le nom et le rayon proviennent du produit.
export const ITEM_SELECT = `
  SELECT i.id, i.list_id, i.product_id, i.quantity, i.checked, i.position,
         p.name, p.section_id,
         s.name AS section_name, coalesce(s.position, 9999) AS section_position
  FROM items i
  JOIN products p ON p.id = i.product_id
  LEFT JOIN sections s ON s.id = p.section_id`
```

Remplacer `findOrCreateProduct` (le prix ne se crée plus à l'ajout d'article) :

```js
// Rapprochement insensible à la casse et aux espaces. Le rayon fourni ne
// s'applique qu'à un produit nouvellement créé : un ajout ne modifie jamais
// un produit existant.
export async function findOrCreateProduct(db, name, sectionId = null) {
  const existing = await db.prepare(
    'SELECT id FROM products WHERE lower(trim(name)) = lower(trim(?))'
  ).bind(name).first()
  if (existing) return existing.id
  const row = await db.prepare(
    'INSERT INTO products (name, section_id) VALUES (?, ?) RETURNING id'
  ).bind(name, sectionId).first()
  return row.id
}
```

Ajouter en fin de fichier :

```js
// Prix par magasin d'un ensemble de produits :
// { [product_id]: [{ store_id, price_cents }] }, tri par store_id.
export async function pricesByProduct(db, productIds) {
  if (productIds.length === 0) return {}
  const placeholders = productIds.map(() => '?').join(', ')
  const { results } = await db.prepare(
    `SELECT product_id, store_id, price_cents FROM product_prices
     WHERE product_id IN (${placeholders})
     ORDER BY store_id`
  ).bind(...productIds).all()
  const map = {}
  for (const { product_id, store_id, price_cents } of results) {
    (map[product_id] ??= []).push({ store_id, price_cents })
  }
  return map
}
```

- [ ] **Step 5 : Réécrire `products.js`**

Remplacer intégralement `worker/src/routes/products.js` par :

```js
import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId, pricesByProduct } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(200)
// Un prix est obligatoirement lié à un magasin ; le PATCH remplace l'ensemble.
const pricesSchema = z.array(z.object({
  store_id: z.number().int().positive(),
  price_cents: z.number().int().min(0).max(100_000_000)
})).refine(
  (prices) => new Set(prices.map((p) => p.store_id)).size === prices.length,
  { message: 'store_id dupliqué' }
)

const isForeignKeyViolation = (err) =>
  String(err?.message ?? err).includes('FOREIGN KEY constraint failed')

export const productRoutes = new Hono()

productRoutes.get('/products', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.name, p.section_id, s.name AS section_name,
            count(DISTINCT i.list_id) AS list_count
     FROM products p
     LEFT JOIN sections s ON s.id = p.section_id
     LEFT JOIN items i ON i.product_id = p.id
     GROUP BY p.id
     ORDER BY list_count DESC, p.name COLLATE NOCASE`
  ).all()
  const prices = await pricesByProduct(c.env.DB, results.map((p) => p.id))
  return c.json(results.map((p) => ({ ...p, prices: prices[p.id] ?? [] })))
})

productRoutes.patch('/products/:id', zValidator('json', z.object({
  name: nameSchema.optional(),
  section_id: z.number().int().nullable().optional(),
  prices: pricesSchema.optional()
  // .strict() : un ancien front envoyant price_cents doit recevoir 400.
}).strict()), async (c) => {
  const id = intId(c)
  const product = id && await c.env.DB.prepare('SELECT id FROM products WHERE id = ?').bind(id).first()
  if (!product) return c.json({ error: 'Produit introuvable' }, 404)

  const body = c.req.valid('json')
  let targetId = id
  let existing = null
  if (body.name !== undefined) {
    existing = await c.env.DB.prepare(
      'SELECT id FROM products WHERE lower(trim(name)) = lower(trim(?)) AND id != ?'
    ).bind(body.name, id).first()
    if (existing) targetId = existing.id
  }

  const statements = []
  if (existing) {
    // Fusion : les articles sont rattachés au produit cible, le doublon disparaît
    // (ses prix partent en cascade) ; le tout reste atomique dans le batch.
    statements.push(
      c.env.DB.prepare('UPDATE items SET product_id = ? WHERE product_id = ?').bind(existing.id, id),
      c.env.DB.prepare('DELETE FROM products WHERE id = ?').bind(id)
    )
  }
  statements.push(c.env.DB.prepare(
    `UPDATE products SET
       name = coalesce(?1, name),
       section_id = CASE WHEN ?2 THEN ?3 ELSE section_id END
     WHERE id = ?4
     RETURNING id, name, section_id`
  ).bind(
    body.name ?? null,
    Object.hasOwn(body, 'section_id') ? 1 : 0,
    body.section_id ?? null,
    targetId
  ))
  const updateIndex = statements.length - 1
  if (body.prices !== undefined) {
    // Remplacement complet des prix (appliqué au produit cible en cas de fusion).
    statements.push(c.env.DB.prepare('DELETE FROM product_prices WHERE product_id = ?').bind(targetId))
    for (const p of body.prices) {
      statements.push(c.env.DB.prepare(
        'INSERT INTO product_prices (product_id, store_id, price_cents) VALUES (?, ?, ?)'
      ).bind(targetId, p.store_id, p.price_cents))
    }
  }

  let results
  try {
    results = await c.env.DB.batch(statements)
  } catch (err) {
    if (isForeignKeyViolation(err)) return c.json({ error: 'Magasin inconnu' }, 400)
    throw err
  }
  const row = results[updateIndex].results[0]
  const prices = await pricesByProduct(c.env.DB, [targetId])
  return c.json({ ...row, prices: prices[targetId] ?? [] })
})
```

- [ ] **Step 6 : Adapter `items.js`**

Dans `worker/src/routes/items.js` :

Supprimer la constante `priceSchema` (ligne 8-9, avec son commentaire) et remplacer le schéma du POST :

```js
itemRoutes.post('/lists/:id/items', zValidator('json', z.object({
  product_id: z.number().int().positive().optional(),
  name: nameSchema.optional(),
  quantity: quantitySchema.optional(),
  section_id: z.number().int().nullable().optional()
  // .strict() : price_cents n'existe plus ici — un prix se saisit par magasin
  // via PATCH /products/:id.
}).strict().refine((b) => b.product_id !== undefined || b.name !== undefined, {
  message: 'name ou product_id requis'
})), async (c) => {
```

Et dans le corps du handler, remplacer la destructuration et l'appel :

```js
  const { product_id, name, quantity = '', section_id = null } = c.req.valid('json')
```

```js
    productId = await findOrCreateProduct(c.env.DB, name, section_id)
```

Le reste du fichier (PATCH strict, DELETE) est inchangé.

- [ ] **Step 7 : Adapter `lists.js`**

Dans `worker/src/routes/lists.js`, étendre l'import :

```js
import { intId, serializeItem, notifyList, ITEM_SELECT, pricesByProduct } from './helpers.js'
```

et dans `GET /lists/:id`, remplacer le retour :

```js
  const { results } = await c.env.DB.prepare(
    `${ITEM_SELECT}
     WHERE i.list_id = ?
     ORDER BY section_position, i.position, i.id`
  ).bind(id).all()
  const prices = await pricesByProduct(c.env.DB, [...new Set(results.map((i) => i.product_id))])
  return c.json({
    ...list,
    items: results.map((i) => ({ ...serializeItem(i), prices: prices[i.product_id] ?? [] }))
  })
```

- [ ] **Step 8 : Mettre à jour les tests existants**

Dans `worker/test/products.test.js` :

Test « PATCH /api/products/:id se propage à toutes les listes » — retirer le prix du PATCH et des asserts :

```js
  const res = await call('PATCH', `/api/products/${item.product_id}`, {
    name: 'Yaourt nature', section_id: sections[4].id
  })
  expect(res.status).toBe(200)
  expect((await res.json()).name).toBe('Yaourt nature')

  for (const list of [a, b]) {
    const detail = await (await call('GET', `/api/lists/${list.id}`)).json()
    expect(detail.items[0].name).toBe('Yaourt nature')
    expect(detail.items[0].section_id).toBe(sections[4].id)
  }
```

Test « l'ajout d'un article existant ne modifie pas le produit » — retirer les prix :

```js
  await call('POST', `/api/lists/${a.id}/items`, {
    name: 'Riz', section_id: sections[0].id
  })
  // Rayon différent à l'ajout : ignoré car le produit existe déjà.
  const again = await (await call('POST', `/api/lists/${b.id}/items`, {
    name: 'riz', section_id: sections[1].id
  })).json()
  expect(again.section_id).toBe(sections[0].id)
```

Test « GET /api/products liste tout… » — ligne du POST « Café » et assert final :

```js
  await call('POST', `/api/lists/${a.id}/items`, { name: 'Café', section_id: sections[0].id })
```

```js
  expect(cafe.section_name).toBe(sections[0].name)
  expect(cafe.prices).toEqual([])
```

Test « POST /api/lists/:id/items accepte product_id » — création sans prix et assert supprimé :

```js
  const item = await (await call('POST', `/api/lists/${a.id}/items`, { name: 'Miel' })).json()
```

et supprimer la ligne `expect(linked.price_cents).toBe(600)`.

Dans `worker/test/api.test.js` :

Supprimer entièrement le test « prix optionnel : création, modification, effacement, exposition via GET » (lignes 133-169) — remplacé par `product-prices.test.js`.

Test « la duplication copie les articles décochés (avec leur prix) » — renommer et retirer les prix :

```js
test('la duplication copie les articles décochés', async () => {
  const list = await (await call('POST', '/api/lists', { name: 'Originale' })).json()
  await call('POST', `/api/lists/${list.id}/items`, { name: 'Pain' })
  const lait = await (await call('POST', `/api/lists/${list.id}/items`, { name: 'Lait' })).json()
  await call('PATCH', `/api/items/${lait.id}`, { checked: true })

  let res = await call('POST', `/api/lists/${list.id}/duplicate`, {})
  expect(res.status).toBe(201)
  const copy = await res.json()
  expect(copy.name).toBe('Originale (copie)')
  expect(copy.id).not.toBe(list.id)

  res = await call('GET', `/api/lists/${copy.id}`)
  const items = (await res.json()).items
  expect(items.length).toBe(2)
  expect(items.every((i) => i.checked === false)).toBe(true)
})
```

- [ ] **Step 9 : Vérifier que toute la suite passe**

Run : `cd worker && npm test`
Expected : PASS — les 7 nouveaux tests de `product-prices.test.js` et tous les tests existants adaptés.

- [ ] **Step 10 : Commit**

```bash
git add worker/migrations/0006_product_prices.sql worker/src/routes/helpers.js worker/src/routes/products.js worker/src/routes/items.js worker/src/routes/lists.js worker/test/product-prices.test.js worker/test/products.test.js worker/test/api.test.js
git commit -m "feat(worker): prix par magasin (table product_prices, PATCH atomique)"
```

---

### Task 2 : Front — convertisseurs, `StorePriceFields` et page Produits

**Files:**
- Modify: `frontend/src/price.js` (deux convertisseurs)
- Create: `frontend/src/components/StorePriceFields.vue`
- Modify: `frontend/src/views/ProductsView.vue`

**Interfaces:**
- Consumes: `GET /api/products` → produits avec `prices: [{ store_id, price_cents }]` ; `PATCH /api/products/:id` `{ name, section_id, prices }` ; `api.stores.all()` → `[{ id, name }]` ; `centsToInput`/`parsePriceToCents` existants de `price.js` ; `SheetModal`.
- Produces (consommé par la Task 3) :
  - `pricesToInputs(prices)` → `{ [store_id]: string }` et `inputsToPrices(inputs)` → `[{ store_id, price_cents }]`, exportés par `frontend/src/price.js` ;
  - composant `StorePriceFields` : props `stores` (Array `{ id, name }`) et `modelValue` (Object `{ [store_id]: string }`), émet `update:modelValue`.

- [ ] **Step 1 : Ajouter les convertisseurs à `price.js`**

Ajouter en fin de `frontend/src/price.js` :

```js
/** [{ store_id, price_cents }] → { [store_id]: « 2,50 » } (préremplissage des champs par magasin). */
export function pricesToInputs(prices) {
  return Object.fromEntries(prices.map((p) => [p.store_id, centsToInput(p.price_cents)]))
}

/** { [store_id]: saisie } → [{ store_id, price_cents }] ; champs vides ou invalides ignorés. */
export function inputsToPrices(inputs) {
  return Object.entries(inputs)
    .map(([storeId, value]) => ({ store_id: Number(storeId), price_cents: parsePriceToCents(value) }))
    .filter((p) => p.price_cents != null)
}
```

- [ ] **Step 2 : Créer le composant**

Créer `frontend/src/components/StorePriceFields.vue` :

```vue
<script setup>
const props = defineProps({
  stores: { type: Array, required: true },
  modelValue: { type: Object, required: true }
})
const emit = defineEmits(['update:modelValue'])

function setPrice(storeId, value) {
  emit('update:modelValue', { ...props.modelValue, [storeId]: value })
}
</script>

<template>
  <div class="field">
    <label>Prix par magasin (€)</label>
    <p v-if="stores.length === 0" class="no-store">Créez des magasins pour saisir des prix.</p>
    <div v-for="store in stores" :key="store.id" class="price-row">
      <span class="store-label">{{ store.name }}</span>
      <input
        :value="modelValue[store.id] ?? ''"
        :aria-label="`Prix chez ${store.name}`"
        placeholder="ex. 2,50"
        inputmode="decimal"
        autocomplete="off"
        @input="setPrice(store.id, $event.target.value)"
      />
    </div>
  </div>
</template>

<style scoped>
.price-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.price-row + .price-row {
  margin-top: 8px;
}

.store-label {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 15px;
}

.price-row input {
  flex: 0 0 110px;
  font-family: var(--font-mono);
}

.no-store {
  color: var(--ink-soft);
  font-size: 14px;
}
</style>
```

- [ ] **Step 3 : Adapter `ProductsView.vue`**

Script — remplacer les imports de prix et l'état :

```js
import { pricesToInputs, inputsToPrices } from '../price.js'
import SheetModal from '../components/SheetModal.vue'
import StorePriceFields from '../components/StorePriceFields.vue'

const router = useRouter()
const products = ref([])
const sections = ref([])
const stores = ref([])

const editing = ref(null)
const editName = ref('')
const editSection = ref(null)
const editPrices = ref({})

async function load() {
  const [p, s, st] = await Promise.all([api.products.all(), api.sections.all(), api.stores.all()])
  products.value = p
  sections.value = s
  stores.value = st
}

onMounted(load)

function openEdit(product) {
  editing.value = product
  editName.value = product.name
  editSection.value = product.section_id
  editPrices.value = pricesToInputs(product.prices)
}

async function saveEdit() {
  if (!editName.value.trim()) return
  await api.products.update(editing.value.id, {
    name: editName.value.trim(),
    section_id: editSection.value,
    prices: inputsToPrices(editPrices.value)
  })
  editing.value = null
  await load()
}
```

Template — dans la ligne produit, remplacer le badge prix :

```html
        <span v-if="product.prices.length > 0" class="product-price">
          {{ product.prices.length }} prix
        </span>
```

Dans la modal, remplacer le bloc `field` « Prix (€) » (label + input `edit-product-price`) par le composant, placé après le champ Rayon :

```html
      <div class="field">
        <label for="edit-product-section">Rayon</label>
        <select id="edit-product-section" v-model="editSection">
          <option :value="null">Sans rayon</option>
          <option v-for="s in sections" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
      </div>
      <StorePriceFields :stores="stores" v-model="editPrices" />
```

Le style scoped `.product-price` existant est conservé (il habille le badge « N prix »).

- [ ] **Step 4 : Vérifier le build**

Run : `cd frontend && npm run build`
Expected : build Vite OK, sans warning.

- [ ] **Step 5 : Commit**

```bash
git add frontend/src/price.js frontend/src/components/StorePriceFields.vue frontend/src/views/ProductsView.vue
git commit -m "feat(front): saisie des prix par magasin dans la modal produit"
```

---

### Task 3 : Front — sélecteur de magasin dans les listes et le mode courses

**Files:**
- Modify: `frontend/src/views/ListEditView.vue`
- Modify: `frontend/src/views/ShoppingView.vue`

**Interfaces:**
- Consumes: items de `GET /api/lists/:id` avec `prices: [{ store_id, price_cents }]` ; `api.stores.all()` ; `pricesToInputs`/`inputsToPrices`/`formatCents` de `price.js` ; composant `StorePriceFields` (props `stores`, `modelValue`, événement `update:modelValue`) — livrés par les Tasks 1 et 2.
- Produces: rien de consommé ensuite (dernière tâche).

- [ ] **Step 1 : Adapter `ListEditView.vue` (script)**

Remplacer l'import des prix et retirer le champ prix de l'ajout rapide :

```js
import { pricesToInputs, inputsToPrices, formatCents } from '../price.js'
import SheetModal from '../components/SheetModal.vue'
import StorePriceFields from '../components/StorePriceFields.vue'
```

État — supprimer `newItemPrice` et `editPrice`, ajouter :

```js
const stores = ref([])
// Choix d'affichage local : non persisté (perdu au rechargement), non partagé.
const selectedStoreId = ref(null)

const editPrices = ref({})
```

`load()` — charger aussi les magasins :

```js
    const [l, s, st] = await Promise.all([api.lists.one(listId), api.sections.all(), api.stores.all()])
    list.value = l
    sections.value = s
    stores.value = st
```

Prix affichés et total — remplacer le computed `totalCents` par :

```js
// Prix d'un article pour le magasin sélectionné ; null sans sélection ou sans prix.
function priceFor(item) {
  if (selectedStoreId.value == null) return null
  const p = item.prices.find((x) => x.store_id === selectedStoreId.value)
  return p ? p.price_cents : null
}

// Total pour le magasin sélectionné ; null si rien à totaliser.
const totalCents = computed(() => {
  if (selectedStoreId.value == null || !list.value) return null
  const priced = list.value.items.map(priceFor).filter((c) => c != null)
  if (priced.length === 0) return null
  return priced.reduce((sum, c) => sum + c, 0)
})
```

`addItem()` — retirer `price_cents` :

```js
  await api.items.create(listId, {
    name,
    quantity: newItemQty.value.trim(),
    section_id: newItemSection.value
  })
  newItemName.value = ''
  newItemQty.value = ''
```

`openEdit()` / `saveEdit()` — prix par magasin :

```js
function openEdit(item) {
  editingItem.value = item
  editName.value = item.name
  editQty.value = item.quantity
  editPrices.value = pricesToInputs(item.prices)
  editSection.value = item.section_id
}

async function saveEdit() {
  if (!editName.value.trim()) return
  // Nom, rayon et prix vivent sur le produit (propagés à toutes les listes) ;
  // seule la quantité est propre à l'article.
  await api.products.update(editingItem.value.product_id, {
    name: editName.value.trim(),
    section_id: editSection.value,
    prices: inputsToPrices(editPrices.value)
  })
  await api.items.update(editingItem.value.id, { quantity: editQty.value.trim() })
  editingItem.value = null
  await load()
}
```

- [ ] **Step 2 : Adapter `ListEditView.vue` (template + styles)**

Formulaire d'ajout — la seconde `add-row` perd le champ prix :

```html
      <div class="add-row">
        <select v-model="newItemSection">
          <option :value="null">Sans rayon</option>
          <option v-for="s in sections" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
        <button type="submit" class="add-btn" aria-label="Ajouter">＋</button>
      </div>
```

(supprimer aussi la règle scoped `.add-row .price`.)

Sélecteur de magasin — insérer juste après le formulaire d'ajout (avant le bloc `empty`) :

```html
    <div class="card store-bar">
      <label for="store-select">Magasin</label>
      <select id="store-select" v-model="selectedStoreId">
        <option :value="null">— Magasin —</option>
        <option v-for="s in stores" :key="s.id" :value="s.id">{{ s.name }}</option>
      </select>
    </div>
```

Ligne d'article — prix du magasin sélectionné :

```html
          <span v-if="priceFor(item) != null" class="item-price">{{ formatCents(priceFor(item)) }}</span>
```

Modal — remplacer le bloc `field` « Prix (€) » (label + input `edit-price`) par le composant, placé après le champ Rayon :

```html
      <div class="field">
        <label for="edit-section">Rayon</label>
        <select id="edit-section" v-model="editSection">
          <option :value="null">Sans rayon</option>
          <option v-for="s in sections" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
      </div>
      <StorePriceFields :stores="stores" v-model="editPrices" />
```

Styles scoped — ajouter :

```css
.store-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  margin-bottom: 6px;
}

.store-bar label {
  font-weight: 600;
  font-size: 14px;
}

.store-bar select {
  flex: 1;
  min-width: 0;
  padding: 10px 12px;
  border: 1.5px solid var(--line);
  border-radius: 12px;
  background: var(--paper);
  outline: none;
  appearance: none;
  -webkit-appearance: none;
}
```

- [ ] **Step 3 : Adapter `ShoppingView.vue`**

Script — état et chargement :

```js
const stores = ref([])
// Choix d'affichage local : non persisté, indépendant de la page d'édition.
const selectedStoreId = ref(null)

async function load() {
  try {
    const [l, st] = await Promise.all([api.lists.one(listId), api.stores.all()])
    list.value = l
    stores.value = st
  } catch (e) {
    if (e.status === 404) {
      showToast('Liste supprimée')
      router.push('/')
    } else {
      showToast('Erreur réseau, réessayez')
    }
  }
}
```

Ajouter après le computed `allDone` :

```js
// Prix d'un article pour le magasin sélectionné ; null sans sélection ou sans prix.
function priceFor(item) {
  if (selectedStoreId.value == null) return null
  const p = item.prices.find((x) => x.store_id === selectedStoreId.value)
  return p ? p.price_cents : null
}
```

Template — insérer le sélecteur entre la barre de progression et le message `all-done` (le sélecteur reste utilisable en mode verrouillé : c'est un choix d'affichage, pas une modification) :

```html
    <div class="card store-bar">
      <label for="shop-store-select">Magasin</label>
      <select id="shop-store-select" v-model="selectedStoreId">
        <option :value="null">— Magasin —</option>
        <option v-for="s in stores" :key="s.id" :value="s.id">{{ s.name }}</option>
      </select>
    </div>
```

Ligne d'article — remplacer le span prix :

```html
          <span v-if="priceFor(item) != null" class="shop-price">{{ formatCents(priceFor(item)) }}</span>
```

Styles scoped — ajouter les mêmes règles `.store-bar` que dans `ListEditView.vue` (Step 2 ci-dessus, mêmes trois blocs `.store-bar`, `.store-bar label`, `.store-bar select`).

- [ ] **Step 4 : Vérifier le build**

Run : `cd frontend && npm run build`
Expected : build Vite OK, sans warning.

- [ ] **Step 5 : Vérification de bout en bout (API réelle)**

Lancer `cd worker && ./node_modules/.bin/wrangler dev` (appliquer d'abord la migration locale : `./node_modules/.bin/wrangler d1 migrations apply courses --local`), puis avec curl :

1. créer un magasin, une liste et un article ;
2. `PATCH /api/products/:id` avec `prices` → 200, prix renvoyés ;
3. `GET /api/lists/:id` → l'article porte `prices` ;
4. `POST .../items` avec `price_cents` → 400.

Arrêter le serveur et nettoyer les données de test. La vérification visuelle navigateur sera faite par un humain.

- [ ] **Step 6 : Commit**

```bash
git add frontend/src/views/ListEditView.vue frontend/src/views/ShoppingView.vue
git commit -m "feat(front): sélecteur de magasin pour les prix et le total des listes"
```

---

## Note de déploiement (hors tâches)

Au déploiement, appliquer la migration à la base D1 distante avant `npm run deploy` :

```bash
cd worker && npx wrangler d1 migrations apply courses --remote
```

La migration **supprime définitivement** les prix existants (colonne `products.price_cents`), conformément à la spec.
