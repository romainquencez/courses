# Produits populaires à la création d'une liste — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Proposer, dans la modale « Nouvelle liste », les produits les plus présents dans les listes existantes (triés du plus au moins présent) et permettre de les ajouter d'un clic à la liste en cours de création.

**Architecture:** Un nouvel endpoint worker `GET /api/products/popular` agrège les articles par nom normalisé et renvoie les 30 plus fréquents. Le frontend l'expose via `api.products.popular()` et l'affiche sous forme de puces cliquables dans la modale de `HomeView` ; à la validation, les produits sélectionnés sont créés comme articles de la nouvelle liste via l'endpoint existant `POST /lists/:id/items`.

**Tech Stack:** Cloudflare Workers (Hono + Zod), D1 (SQLite), Vitest (`cloudflare:test`), Vue 3 (`<script setup>`), Vite.

## Global Constraints

- Réponses d'erreur JSON en français (`{ error: '...' }`), cohérentes avec les routes existantes.
- Endpoints sous le basePath `/api` (déjà appliqué par `new Hono().basePath('/api')` ; les routes se déclarent sans `/api`).
- D1 : pas de transactions interactives ; `batch()` est atomique si besoin.
- Frontend : composants en `<script setup>`, appels réseau via le helper `api` de `frontend/src/api.js`.
- Limite des suggestions : **30** produits.
- Regroupement des noms **insensible à la casse et aux espaces** (`lower(trim(name))`).
- Tri : `list_count` décroissant, puis `name` croissant.

---

### Task 1: Endpoint `GET /api/products/popular` (worker)

**Files:**
- Modify: `worker/src/routes/lists.js` (ajout d'une route)
- Test: `worker/test/api.test.js` (ajout d'un test)

**Interfaces:**
- Consumes: rien de nouveau (réutilise `c.env.DB`, schéma `items` existant : `list_id`, `section_id`, `name`).
- Produces: `GET /api/products/popular` → `200` avec un tableau JSON d'objets `{ name: string, section_id: number | null, list_count: number }`, trié par `list_count` décroissant puis `name`, limité à 30.

- [ ] **Step 1: Write the failing test**

Ajouter ce test à la fin de `worker/test/api.test.js`. Il utilise des noms de produits uniques (préfixe `Ztest`) pour rester déterministe malgré la base partagée entre tests, et filtre la réponse sur ces noms.

```js
test('GET /api/products/popular classe les produits par nombre de listes distinctes', async () => {
  // Liste A : ZtestLait (rayon 0), ZtestPain
  const sections = await (await call('GET', '/api/sections')).json()
  const a = await (await call('POST', '/api/lists', { name: 'Pop A' })).json()
  await call('POST', `/api/lists/${a.id}/items`, { name: 'ZtestLait', section_id: sections[0].id })
  await call('POST', `/api/lists/${a.id}/items`, { name: 'ZtestPain' })

  // Liste B : « ztestlait » (casse différente, même produit) + doublon dans la même liste
  const b = await (await call('POST', '/api/lists', { name: 'Pop B' })).json()
  await call('POST', `/api/lists/${b.id}/items`, { name: 'ztestlait' })
  await call('POST', `/api/lists/${b.id}/items`, { name: '  ZtestLait  ' })

  const res = await call('GET', '/api/products/popular')
  expect(res.status).toBe(200)
  const all = await res.json()

  const lait = all.find((p) => p.name.trim().toLowerCase() === 'ztestlait')
  const pain = all.find((p) => p.name.trim().toLowerCase() === 'ztestpain')

  // ZtestLait apparaît dans 2 listes distinctes (le doublon dans B ne compte qu'une fois)
  expect(lait.list_count).toBe(2)
  // ZtestPain dans 1 seule liste
  expect(pain.list_count).toBe(1)
  // Le plus présent est classé avant le moins présent
  expect(all.indexOf(lait)).toBeLessThan(all.indexOf(pain))
  // Le rayon le plus fréquent est conservé
  expect(lait.section_id).toBe(sections[0].id)
  // Limite respectée
  expect(all.length).toBeLessThanOrEqual(30)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd worker && npx vitest run test/api.test.js -t "produits-populaires" 2>/dev/null; npx vitest run test/api.test.js -t "classe les produits"`
Expected: FAIL — la route n'existe pas, donc `res.status` vaut `404` (et non `200`), `lait`/`pain` sont `undefined`.

- [ ] **Step 3: Write minimal implementation**

Ajouter cette route dans `worker/src/routes/lists.js`, juste après la route `listRoutes.get('/lists', ...)` (avant les routes paramétrées `/lists/:id` pour éviter toute ambiguïté, même si ici le chemin diffère) :

```js
listRoutes.get('/products/popular', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT
       (SELECT i2.name FROM items i2
          WHERE lower(trim(i2.name)) = g.norm
          ORDER BY i2.id DESC LIMIT 1) AS name,
       (SELECT i3.section_id FROM items i3
          WHERE lower(trim(i3.name)) = g.norm AND i3.section_id IS NOT NULL
          GROUP BY i3.section_id ORDER BY count(*) DESC LIMIT 1) AS section_id,
       g.list_count
     FROM (
       SELECT lower(trim(name)) AS norm, count(DISTINCT list_id) AS list_count
       FROM items
       GROUP BY norm
     ) g
     ORDER BY g.list_count DESC, name
     LIMIT 30`
  ).all()
  return c.json(results)
})
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd worker && npx vitest run test/api.test.js`
Expected: PASS — tous les tests du fichier passent, y compris le nouveau.

- [ ] **Step 5: Commit**

```bash
git add worker/src/routes/lists.js worker/test/api.test.js
git commit -m "feat(worker): endpoint GET /products/popular (produits les plus présents)"
```

---

### Task 2: Exposer `api.products.popular()` (frontend)

**Files:**
- Modify: `frontend/src/api.js`

**Interfaces:**
- Consumes: `GET /api/products/popular` de la Task 1.
- Produces: `api.products.popular()` → `Promise<Array<{ name, section_id, list_count }>>`.

- [ ] **Step 1: Add the API method**

Dans `frontend/src/api.js`, à l'intérieur de l'objet `api`, ajouter une entrée `products` après le bloc `items` (avant l'accolade fermante de `api`) :

```js
  items: {
    create: (listId, data) => request('POST', `/lists/${listId}/items`, data),
    update: (id, data) => request('PATCH', `/items/${id}`, data),
    remove: (id) => request('DELETE', `/items/${id}`)
  },
  products: {
    popular: () => request('GET', '/products/popular')
  }
```

(Remplacer la virgule manquante après le bloc `items` : il faut bien `},` avant `products`.)

- [ ] **Step 2: Verify the build compiles**

Run: `cd frontend && npx vite build`
Expected: build réussit sans erreur (pas de test unitaire frontend dans le repo).

- [ ] **Step 3: Commit**

```bash
git add frontend/src/api.js
git commit -m "feat(front): api.products.popular()"
```

---

### Task 3: Puces de produits populaires dans la modale « Nouvelle liste »

**Files:**
- Modify: `frontend/src/views/HomeView.vue`

**Interfaces:**
- Consumes: `api.products.popular()` (Task 2), `api.lists.create(name)` et `api.items.create(listId, { name, section_id })` (existants).
- Produces: comportement UI ; pas d'interface consommée par d'autres tâches.

- [ ] **Step 1: Add reactive state and load logic**

Dans `<script setup>` de `frontend/src/views/HomeView.vue`, ajouter après la ligne `const newName = ref('')` (ligne ~31) :

```js
const popular = ref([])
const selectedProducts = ref([])
```

Modifier la fonction `openCreate()` pour charger les produits populaires et réinitialiser la sélection :

```js
async function openCreate() {
  newName.value = defaultName()
  selectedProducts.value = []
  creating.value = true
  try {
    popular.value = await api.products.popular()
  } catch {
    popular.value = []
  }
}
```

Ajouter une fonction de bascule de sélection (juste après `openCreate`) :

```js
function toggleProduct(p) {
  const i = selectedProducts.value.findIndex(
    (x) => x.name.trim().toLowerCase() === p.name.trim().toLowerCase()
  )
  if (i === -1) selectedProducts.value.push(p)
  else selectedProducts.value.splice(i, 1)
}

function isSelected(p) {
  return selectedProducts.value.some(
    (x) => x.name.trim().toLowerCase() === p.name.trim().toLowerCase()
  )
}
```

- [ ] **Step 2: Add the items on create**

Remplacer la fonction `create()` existante par :

```js
async function create() {
  if (!newName.value.trim()) return
  const list = await api.lists.create(newName.value.trim())
  for (const p of selectedProducts.value) {
    await api.items.create(list.id, { name: p.name, section_id: p.section_id ?? null })
  }
  creating.value = false
  router.push(`/lists/${list.id}`)
}
```

- [ ] **Step 3: Render the chips in the create modal**

Dans le `<template>`, à l'intérieur du `SheetModal` de création (le bloc `<!-- Création -->`), entre le `<div class="field">` du nom et le `<div class="sheet-actions">`, insérer :

```html
      <div v-if="popular.length" class="suggest">
        <p class="suggest-label">Produits fréquents</p>
        <div class="suggest-chips">
          <button
            v-for="p in popular"
            :key="p.name"
            type="button"
            class="chip"
            :class="{ 'is-on': isSelected(p) }"
            @click="toggleProduct(p)"
          >
            {{ p.name }}
          </button>
        </div>
      </div>
```

- [ ] **Step 4: Add chip styles**

Dans le bloc `<style scoped>` de `HomeView.vue`, ajouter à la fin (avant la balise fermante `</style>`) :

```css
.suggest {
  margin-bottom: 16px;
}

.suggest-label {
  color: var(--ink-soft);
  font-size: 13px;
  margin-bottom: 8px;
}

.suggest-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  max-height: 220px;
  overflow-y: auto;
}

.chip {
  padding: 8px 12px;
  border: 1.5px solid var(--line);
  border-radius: 999px;
  background: var(--paper);
  font-size: 14px;
  font-weight: 500;
  transition: transform 0.12s, background 0.15s, border-color 0.15s;
}

.chip:active {
  transform: scale(0.94);
}

.chip.is-on {
  background: var(--green-soft);
  border-color: var(--green);
  color: var(--green-deep);
}
```

- [ ] **Step 5: Verify the build compiles**

Run: `cd frontend && npx vite build`
Expected: build réussit sans erreur.

- [ ] **Step 6: Manual smoke test (optional but recommended)**

Run: `cd frontend && npx vite` puis ouvrir l'app, cliquer « ＋ Nouvelle liste », vérifier que :
- les puces de produits fréquents s'affichent (s'il existe déjà des listes avec articles) ;
- un clic surligne/désurligne une puce ;
- « Créer » crée la liste et les articles sélectionnés apparaissent sur l'écran d'édition, dans leur rayon.

- [ ] **Step 7: Commit**

```bash
git add frontend/src/views/HomeView.vue
git commit -m "feat(front): suggestions de produits fréquents dans la modale de création"
```

---

## Self-Review

**Spec coverage:**
- Endpoint produits populaires, tri, regroupement insensible à la casse, comptage par listes distinctes, rayon représentatif, limite 30 → Task 1. ✓
- `api.products.popular()` → Task 2. ✓
- Puces dans la modale `HomeView`, sélection/désélection sans appel réseau, création séquentielle des articles avec `section_id`, masquage si vide, réinitialisation à l'ouverture → Task 3. ✓
- Test worker (tri, casse, listes distinctes) → Task 1. ✓
- Hors périmètre (recherche, quantités, bulk-endpoint) respecté. ✓

**Placeholder scan:** aucun TODO/TBD ; tout le code est fourni. ✓

**Type consistency:** `{ name, section_id, list_count }` cohérent entre Task 1 (SQL/JSON), Task 2 (signature) et Task 3 (`p.name`, `p.section_id`). `toggleProduct`/`isSelected` cohérents. ✓
