# Notification de modification de liste en mode courses — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un utilisateur en mode courses reçoit un toast détaillé quand un autre utilisateur ajoute, modifie ou supprime un article de la liste (pas pour cocher/décocher).

**Architecture:** Le worker enrichit le signal de synchro diffusé par le Durable Object `ListHub` avec `action` et `itemName`. Le composable `useListSync` propage le message parsé au callback ; `ShoppingView` mappe `action` → toast.

**Tech Stack:** Cloudflare Workers + Hono + Durable Objects (worker), Vue 3 Composition API + Vite (frontend), Vitest (`@cloudflare/vitest-pool-workers`).

## Global Constraints

- Le payload de broadcast n'ajoute QUE des champs (`action`, `itemName`) — rétrocompatible avec les clients qui ne lisent que `type`/`clientId`.
- `notifyList` reste best-effort : ne doit JAMAIS faire échouer la mutation appelante.
- JavaScript ES modules, pas de TypeScript.
- Messages utilisateur en français.
- Commandes worker exécutées depuis le dossier `worker/`.

---

### Task 1: Worker — enrichir le signal de synchro avec action + itemName

**Files:**
- Modify: `worker/src/routes/helpers.js:11-18` (`notifyList`)
- Modify: `worker/src/routes/items.js:27` (POST), `:38-57` (PATCH), `:61-66` (DELETE)
- Test: `worker/test/sync.test.js`

**Interfaces:**
- Consumes: rien d'antérieur.
- Produces: payload de broadcast `{ type: 'changed', clientId, action, itemName }` où
  `action` ∈ `'item_added' | 'item_updated' | 'item_deleted' | 'item_checked' | null`
  et `itemName` est une `string` (added/updated/deleted) ou `null`. Consommé par la Task 2.

- [ ] **Step 1: Écrire les tests qui échouent**

Ajouter ces tests à la fin de `worker/test/sync.test.js` :

```javascript
test('ajout : broadcast action item_added avec le nom', async () => {
  const createRes = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Notif-add' })
  }, env)
  const list = await createRes.json()

  const ws = await connectWs(list.id)
  const received = new Promise((resolve) => {
    ws.addEventListener('message', (e) => resolve(e.data))
  })

  await app.request(`/api/lists/${list.id}/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'tab-A' },
    body: JSON.stringify({ name: 'Lait' })
  }, env)

  const msg = JSON.parse(await received)
  expect(msg.action).toBe('item_added')
  expect(msg.itemName).toBe('Lait')
})

test('modification (name) : broadcast action item_updated avec le nom', async () => {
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
    body: JSON.stringify({ name: 'Pain complet' })
  }, env)

  const msg = JSON.parse(await received)
  expect(msg.action).toBe('item_updated')
  expect(msg.itemName).toBe('Pain complet')
})

test('cocher seul : broadcast action item_checked sans nom', async () => {
  const createRes = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Notif-check' })
  }, env)
  const list = await createRes.json()
  const itemRes = await app.request(`/api/lists/${list.id}/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Oeufs' })
  }, env)
  const item = await itemRes.json()

  const ws = await connectWs(list.id)
  const received = new Promise((resolve) => {
    ws.addEventListener('message', (e) => resolve(e.data))
  })

  await app.request(`/api/items/${item.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'tab-A' },
    body: JSON.stringify({ checked: true })
  }, env)

  const msg = JSON.parse(await received)
  expect(msg.action).toBe('item_checked')
  expect(msg.itemName).toBeNull()
})

test('suppression : broadcast action item_deleted avec le nom', async () => {
  const createRes = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Notif-delete' })
  }, env)
  const list = await createRes.json()
  const itemRes = await app.request(`/api/lists/${list.id}/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Beurre' })
  }, env)
  const item = await itemRes.json()

  const ws = await connectWs(list.id)
  const received = new Promise((resolve) => {
    ws.addEventListener('message', (e) => resolve(e.data))
  })

  await app.request(`/api/items/${item.id}`, {
    method: 'DELETE',
    headers: { 'X-Client-Id': 'tab-A' }
  }, env)

  const msg = JSON.parse(await received)
  expect(msg.action).toBe('item_deleted')
  expect(msg.itemName).toBe('Beurre')
})
```

- [ ] **Step 2: Lancer les tests pour vérifier qu'ils échouent**

Run: `cd worker && npm test -- sync`
Expected: les 4 nouveaux tests ÉCHOUENT (`msg.action` est `undefined`, attendu `'item_added'` etc.). Les tests existants passent.

- [ ] **Step 3: Modifier `notifyList` pour accepter un détail**

Dans `worker/src/routes/helpers.js`, remplacer la fonction `notifyList` :

```javascript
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
```

- [ ] **Step 4: Enrichir les 3 mutations d'items**

Dans `worker/src/routes/items.js` :

POST — remplacer la ligne `await notifyList(c.env, listId, c.req.header('X-Client-Id'))` (l. 27) par :

```javascript
  await notifyList(c.env, listId, c.req.header('X-Client-Id'), { action: 'item_added', itemName: name })
```

PATCH — remplacer la ligne `await notifyList(c.env, row.list_id, c.req.header('X-Client-Id'))` (l. 57) par :

```javascript
  // checked seul (sans name/quantity/section_id) = cocher/décocher : resync sans notif.
  const checkedOnly = checked !== undefined
    && name === undefined && quantity === undefined && !Object.hasOwn(body, 'section_id')
  const detail = checkedOnly
    ? { action: 'item_checked' }
    : { action: 'item_updated', itemName: row.name }
  await notifyList(c.env, row.list_id, c.req.header('X-Client-Id'), detail)
```

DELETE — remplacer le `SELECT` (l. 63) pour récupérer aussi `name`, et enrichir le `notifyList` (l. 66) :

```javascript
  const item = id && await c.env.DB.prepare('SELECT list_id, name FROM items WHERE id = ?').bind(id).first()
  if (!item) return c.json({ error: 'Article introuvable' }, 404)
  await c.env.DB.prepare('DELETE FROM items WHERE id = ?').bind(id).run()
  await notifyList(c.env, item.list_id, c.req.header('X-Client-Id'), { action: 'item_deleted', itemName: item.name })
```

- [ ] **Step 5: Lancer les tests pour vérifier qu'ils passent**

Run: `cd worker && npm test`
Expected: tous les tests PASSENT (les 4 nouveaux + les existants, dont `expect(JSON.parse(await received)).toEqual({ type: 'changed', clientId: 'tab-A' })` qui n'utilise pas la route mutante).

Note : le test existant l. 22-24 appelle `stub.broadcast({ type: 'changed', clientId: 'tab-A' })` directement (sans passer par `notifyList`), il reste donc inchangé et valide.

- [ ] **Step 6: Commit**

```bash
git add worker/src/routes/helpers.js worker/src/routes/items.js worker/test/sync.test.js
git commit -m "feat(worker): signal de synchro enrichi (action + nom d'article)"
```

---

### Task 2: Front — propager le message et afficher le toast en mode courses

**Files:**
- Modify: `frontend/src/composables/useListSync.js:27,35` (`onChange` reçoit `msg`)
- Modify: `frontend/src/views/ShoppingView.vue:37` (callback de sync → toast)

**Interfaces:**
- Consumes: payload `{ type, clientId, action, itemName }` produit par la Task 1.
- Produces: rien (feuille de l'arbre).

- [ ] **Step 1: `useListSync` transmet le message parsé au callback**

Dans `frontend/src/composables/useListSync.js`, mettre à jour le commentaire d'en-tête et les deux appels à `onChange`.

Remplacer le commentaire (l. 4-5) :

```javascript
// Ouvre un WebSocket vers le Durable Object de la liste et appelle onChange(msg)
// quand un AUTRE client la modifie. msg vaut undefined lors d'une resync de
// reconnexion. Reconnexion automatique avec backoff.
```

Remplacer dans le handler `open` (l. 27) :

```javascript
      if (everOpened) onChange()
```

(inchangé — resync de reconnexion sans message ; `onChange(undefined)`.)

Remplacer dans le handler `message` (l. 35) :

```javascript
        if (msg.clientId !== clientId) onChange(msg)
```

- [ ] **Step 2: `ShoppingView` mappe l'action vers un toast**

Dans `frontend/src/views/ShoppingView.vue`, remplacer la ligne `useListSync(listId, load)` (l. 37) par :

```javascript
useListSync(listId, (msg) => {
  load()
  if (!msg) return // resync de reconnexion : pas de notif
  if (msg.action === 'item_added') showToast(`🛒 ${msg.itemName} ajouté à la liste`)
  else if (msg.action === 'item_updated') showToast(`✏️ ${msg.itemName} modifié`)
  else if (msg.action === 'item_deleted') showToast(`🗑️ ${msg.itemName} supprimé`)
  // item_checked / null : resync silencieux, pas de toast
})
```

`showToast` est déjà importé (`ShoppingView.vue:6`).

- [ ] **Step 3: Vérification manuelle du build front**

Run: `cd frontend && npm run build`
Expected: build réussit sans erreur (pas de test front dans le projet).

- [ ] **Step 4: Vérification fonctionnelle (deux onglets)**

Lancer le dev (`cd worker && npm run dev` puis `cd frontend && npm run dev`, ou selon le setup du projet). Ouvrir la même liste dans deux onglets, mettre l'onglet A en mode courses. Depuis l'onglet B (édition) :
- Ajouter « Tomates » → onglet A affiche `🛒 Tomates ajouté à la liste`.
- Renommer « Tomates » → `✏️ ... modifié`.
- Supprimer → `🗑️ ... supprimé`.
- Cocher/décocher un article depuis B → onglet A se resynchronise SANS toast.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/composables/useListSync.js frontend/src/views/ShoppingView.vue
git commit -m "feat(front): notification de modif de liste en mode courses"
```

---

## Self-Review

**Spec coverage :**
- Notification détaillée par action (added/updated/deleted) → Task 1 (payload) + Task 2 (toasts). ✓
- Cocher/décocher exclu → Task 1 `checkedOnly` + Task 2 pas de branche `item_checked`. ✓
- Mode courses uniquement → Task 2 modifie `ShoppingView` seul, `ListEditView` non touché (`load(msg)` ignore l'arg). ✓
- Rétrocompatibilité payload → Task 1 ajoute des champs uniquement. ✓
- Le dernier toast gagne → comportement `useToast` inchangé. ✓

**Placeholder scan :** aucun TBD/TODO ; tout le code est fourni.

**Type consistency :** `notifyList(env, listId, clientId, detail)` cohérent entre helpers.js et les 3 appels. Valeurs d'`action` identiques entre Task 1 (production) et Task 2 (consommation) : `item_added`, `item_updated`, `item_deleted`, `item_checked`. `onChange(msg)`/`onChange()` cohérent entre useListSync et ShoppingView (qui gère `!msg`).
