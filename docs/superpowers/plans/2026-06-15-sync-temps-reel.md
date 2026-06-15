# Synchronisation temps réel des listes — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quand deux utilisateurs consultent la même liste, les modifications de l'un apparaissent chez l'autre quasi instantanément.

**Architecture:** D1 reste la source de vérité. Un Durable Object `ListHub` (un par liste) sert de pur relais pub/sub : après chaque écriture D1, la route REST le notifie, et il diffuse un signal « la liste a changé » aux WebSockets connectés. Chaque client re-exécute alors `load()` (sauf l'auteur du changement, filtré par `clientId`).

**Tech Stack:** Cloudflare Workers (Hono), Durable Objects (WebSocket hibernable, backend SQLite), D1, Vue 3, vitest + `@cloudflare/vitest-pool-workers`.

---

## Structure des fichiers

| Fichier | Responsabilité |
|---|---|
| `worker/src/list-hub.js` *(nouveau)* | Le Durable Object `ListHub` : upgrade WebSocket + `broadcast()`. Aucune donnée métier. |
| `worker/src/index.js` *(modif)* | Exporte la classe `ListHub` à côté du `app` Hono. |
| `worker/src/routes/lists.js` *(modif)* | Route WS `GET /lists/:id/ws` ; `notifyList()` après rename/suppression de liste. |
| `worker/src/routes/items.js` *(modif)* | `notifyList()` après create/update/delete d'article. |
| `worker/src/routes/helpers.js` *(modif)* | Helper `notifyList(env, listId, clientId)`. |
| `worker/wrangler.jsonc` *(modif)* | Binding `durable_objects` + migration `new_sqlite_classes`. |
| `worker/vitest.config.js` *(modif)* | Expose le binding DO `LIST_HUB` aux tests. |
| `worker/test/sync.test.js` *(nouveau)* | Tests du relais et du déclenchement par les mutations. |
| `frontend/src/api.js` *(modif)* | `clientId` + en-tête `X-Client-Id` sur les requêtes mutantes ; `err.status`. |
| `frontend/src/composables/useListSync.js` *(nouveau)* | Ouvre le WS, reconnexion auto, appelle `onChange()` sur changement distant. |
| `frontend/src/views/ShoppingView.vue` *(modif)* | Branche `useListSync` + gestion 404. |
| `frontend/src/views/ListEditView.vue` *(modif)* | Branche `useListSync` + gestion 404. |
| `frontend/vite.config.js` *(modif)* | Proxy de dev `ws: true`. |

---

## Task 1 : Durable Object `ListHub` + configuration du binding

**Files:**
- Create: `worker/src/list-hub.js`
- Modify: `worker/src/index.js`
- Modify: `worker/wrangler.jsonc`
- Modify: `worker/vitest.config.js`
- Test: `worker/test/sync.test.js`

- [ ] **Step 1 : Écrire le test qui échoue**

Créer `worker/test/sync.test.js` :

```js
import { test, expect } from 'vitest'
import { env } from 'cloudflare:test'

// Ouvre un WebSocket vers le DO d'une liste et renvoie le socket client accepté.
async function connectWs(listId) {
  const stub = env.LIST_HUB.getByName(String(listId))
  const res = await stub.fetch('https://hub/ws', { headers: { Upgrade: 'websocket' } })
  expect(res.status).toBe(101)
  const ws = res.webSocket
  ws.accept()
  return ws
}

test('broadcast diffuse le payload à tous les sockets connectés', async () => {
  const stub = env.LIST_HUB.getByName('1')
  const ws = await connectWs('1')
  const received = new Promise((resolve) => {
    ws.addEventListener('message', (e) => resolve(e.data))
  })

  await stub.broadcast({ type: 'changed', clientId: 'tab-A' })

  expect(JSON.parse(await received)).toEqual({ type: 'changed', clientId: 'tab-A' })
})
```

- [ ] **Step 2 : Lancer le test pour vérifier l'échec**

Run: `cd worker && npx vitest run test/sync.test.js`
Expected: FAIL — `env.LIST_HUB` est `undefined` (binding et classe inexistants).

- [ ] **Step 3 : Créer le Durable Object**

Créer `worker/src/list-hub.js` :

```js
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
```

- [ ] **Step 4 : Exporter la classe depuis l'entrée du Worker**

Modifier `worker/src/index.js` — ajouter après les imports existants et avant `export default app` :

```js
export { ListHub } from './list-hub.js'
```

(Le `export default app` reste inchangé : Hono fournit le handler `fetch` du Worker.)

- [ ] **Step 5 : Déclarer le binding et la migration**

Modifier `worker/wrangler.jsonc` — ajouter ces deux clés au niveau racine (par exemple juste après le bloc `d1_databases`) :

```jsonc
	"durable_objects": {
		"bindings": [
			{ "name": "LIST_HUB", "class_name": "ListHub" }
		]
	},
	"migrations": [
		{ "tag": "v1", "new_sqlite_classes": ["ListHub"] }
	],
```

- [ ] **Step 6 : Exposer le binding DO aux tests**

Remplacer le contenu de `worker/vitest.config.js` par :

```js
import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config'
import { readD1Migrations } from '@cloudflare/vitest-pool-workers'
import { fileURLToPath } from 'node:url'

export default defineWorkersConfig(async () => {
  const migrationsPath = fileURLToPath(new URL('./migrations', import.meta.url))
  const migrations = await readD1Migrations(migrationsPath)

  return {
    test: {
      setupFiles: ['./test/apply-migrations.js'],
      poolOptions: {
        workers: {
          main: './src/index.js',
          miniflare: {
            compatibilityDate: '2026-06-01',
            d1Databases: ['DB'],
            durableObjects: { LIST_HUB: 'ListHub' },
            bindings: { TEST_MIGRATIONS: migrations }
          }
        }
      }
    }
  }
})
```

Note : `main: './src/index.js'` permet au pool de résoudre la classe `ListHub`
exportée par l'entrée. Si `env.LIST_HUB` reste `undefined`, vérifier que la
classe est bien exportée depuis `src/index.js` (Step 4).

- [ ] **Step 7 : Lancer le test pour vérifier qu'il passe**

Run: `cd worker && npx vitest run test/sync.test.js`
Expected: PASS.

- [ ] **Step 8 : Vérifier l'absence de régression sur la suite existante**

Run: `cd worker && npm test`
Expected: PASS (tous les tests, y compris `test/api.test.js`).

- [ ] **Step 9 : Commit**

```bash
git add worker/src/list-hub.js worker/src/index.js worker/wrangler.jsonc worker/vitest.config.js worker/test/sync.test.js
git commit -m "feat(worker): Durable Object ListHub relais WebSocket par liste"
```

---

## Task 2 : Route d'upgrade WebSocket `GET /api/lists/:id/ws`

**Files:**
- Modify: `worker/src/routes/lists.js`
- Test: `worker/test/sync.test.js`

- [ ] **Step 1 : Écrire le test qui échoue**

Ajouter dans `worker/test/sync.test.js` :

```js
import app from '../src/index.js'

test('GET /api/lists/:id/ws établit un WebSocket (101)', async () => {
  const createRes = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'WS' })
  }, env)
  const list = await createRes.json()

  const res = await app.request(`/api/lists/${list.id}/ws`, {
    headers: { Upgrade: 'websocket' }
  }, env)

  expect(res.status).toBe(101)
  expect(res.webSocket).toBeTruthy()
})
```

- [ ] **Step 2 : Lancer le test pour vérifier l'échec**

Run: `cd worker && npx vitest run test/sync.test.js -t "établit un WebSocket"`
Expected: FAIL — la route n'existe pas (statut 404, pas de `webSocket`).

- [ ] **Step 3 : Ajouter la route**

Dans `worker/src/routes/lists.js`, ajouter cette route (par exemple juste après la
route `listRoutes.get('/lists/:id', ...)`) :

```js
listRoutes.get('/lists/:id/ws', (c) => {
  const id = intId(c)
  if (!id) return c.json({ error: 'Liste introuvable' }, 404)
  const stub = c.env.LIST_HUB.getByName(String(id))
  return stub.fetch(c.req.raw)
})
```

- [ ] **Step 4 : Lancer le test pour vérifier qu'il passe**

Run: `cd worker && npx vitest run test/sync.test.js -t "établit un WebSocket"`
Expected: PASS.

- [ ] **Step 5 : Commit**

```bash
git add worker/src/routes/lists.js worker/test/sync.test.js
git commit -m "feat(worker): route GET /api/lists/:id/ws vers le ListHub"
```

---

## Task 3 : Helper `notifyList` + diffusion sur chaque mutation

**Files:**
- Modify: `worker/src/routes/helpers.js`
- Modify: `worker/src/routes/items.js`
- Modify: `worker/src/routes/lists.js`
- Test: `worker/test/sync.test.js`

- [ ] **Step 1 : Écrire le test qui échoue**

Ajouter dans `worker/test/sync.test.js` :

```js
test('ajouter un article diffuse un signal aux clients connectés', async () => {
  const createRes = await app.request('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Sync' })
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
  expect(msg.type).toBe('changed')
  expect(msg.clientId).toBe('tab-A')
})
```

- [ ] **Step 2 : Lancer le test pour vérifier l'échec**

Run: `cd worker && npx vitest run test/sync.test.js -t "diffuse un signal"`
Expected: FAIL — aucun message reçu (la promesse ne se résout jamais → timeout vitest).

- [ ] **Step 3 : Ajouter le helper `notifyList`**

Dans `worker/src/routes/helpers.js`, ajouter :

```js
// Diffuse un signal « la liste a changé » via le Durable Object de la liste.
// Best-effort : ne doit JAMAIS faire échouer la mutation appelante.
export async function notifyList(env, listId, clientId) {
  try {
    const stub = env.LIST_HUB.getByName(String(listId))
    await stub.broadcast({ type: 'changed', clientId: clientId ?? null })
  } catch {
    // Diffusion best-effort : on ignore toute erreur.
  }
}
```

- [ ] **Step 4 : Brancher `notifyList` dans les routes d'articles**

Dans `worker/src/routes/items.js` :

a) Mettre à jour l'import en tête de fichier :

```js
import { intId, serializeItem, notifyList } from './helpers.js'
```

b) Dans `POST /lists/:id/items`, juste avant `return c.json(serializeItem(row), 201)` :

```js
  await notifyList(c.env, listId, c.req.header('X-Client-Id'))
```

c) Dans `PATCH /items/:id`, juste avant `return c.json(serializeItem(row))` :

```js
  await notifyList(c.env, row.list_id, c.req.header('X-Client-Id'))
```

d) Remplacer entièrement la route `DELETE /items/:id` par (on récupère `list_id`
   avant la suppression pour pouvoir notifier) :

```js
itemRoutes.delete('/items/:id', async (c) => {
  const id = intId(c)
  const item = id && await c.env.DB.prepare('SELECT list_id FROM items WHERE id = ?').bind(id).first()
  if (!item) return c.json({ error: 'Article introuvable' }, 404)
  await c.env.DB.prepare('DELETE FROM items WHERE id = ?').bind(id).run()
  await notifyList(c.env, item.list_id, c.req.header('X-Client-Id'))
  return c.body(null, 204)
})
```

- [ ] **Step 5 : Brancher `notifyList` dans les routes de listes**

Dans `worker/src/routes/lists.js` :

a) Mettre à jour l'import en tête de fichier :

```js
import { intId, serializeItem, notifyList } from './helpers.js'
```

b) Dans `PATCH /lists/:id` (renommage), juste avant `return c.json(row)` :

```js
  await notifyList(c.env, id, c.req.header('X-Client-Id'))
```

c) Dans `DELETE /lists/:id`, juste avant `return c.body(null, 204)` (les clients
   encore sur la liste recevront le signal, leur `load()` renverra 404 et ils
   seront redirigés) :

```js
  await notifyList(c.env, id, c.req.header('X-Client-Id'))
```

- [ ] **Step 6 : Lancer le test pour vérifier qu'il passe**

Run: `cd worker && npx vitest run test/sync.test.js -t "diffuse un signal"`
Expected: PASS.

- [ ] **Step 7 : Vérifier l'absence de régression**

Run: `cd worker && npm test`
Expected: PASS (toute la suite).

- [ ] **Step 8 : Commit**

```bash
git add worker/src/routes/helpers.js worker/src/routes/items.js worker/src/routes/lists.js worker/test/sync.test.js
git commit -m "feat(worker): diffusion d'un signal de synchro après chaque mutation"
```

---

## Task 4 : `clientId` + en-tête `X-Client-Id` côté frontend

**Files:**
- Modify: `frontend/src/api.js`

(Le frontend n'a pas de runner de test ; vérification manuelle.)

- [ ] **Step 1 : Mettre à jour `api.js`**

Remplacer le haut de `frontend/src/api.js` (de la ligne `const BASE` jusqu'à la fin
de la fonction `request`) par :

```js
const BASE = import.meta.env.VITE_API_URL ?? ''

// Identifiant stable de cet onglet : permet d'ignorer l'écho de ses propres
// modifications reçues via WebSocket (anti-scintillement).
export const clientId = crypto.randomUUID()

async function request(method, path, body) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (method !== 'GET') headers['X-Client-Id'] = clientId
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  })
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}))
    const err = new Error(detail.error ?? `Erreur ${res.status}`)
    err.status = res.status
    throw err
  }
  return res.status === 204 ? null : res.json()
}
```

(L'objet `api = { ... }` en dessous reste inchangé.)

- [ ] **Step 2 : Vérifier le build**

Run: `cd frontend && npm run build`
Expected: build réussi, sans erreur.

- [ ] **Step 3 : Commit**

```bash
git add frontend/src/api.js
git commit -m "feat(front): clientId + en-tête X-Client-Id sur les mutations"
```

---

## Task 5 : Composable `useListSync`

**Files:**
- Create: `frontend/src/composables/useListSync.js`

- [ ] **Step 1 : Créer le composable**

Créer `frontend/src/composables/useListSync.js` :

```js
import { onMounted, onBeforeUnmount } from 'vue'
import { clientId } from '../api.js'

// Ouvre un WebSocket vers le Durable Object de la liste et appelle onChange()
// quand un AUTRE client la modifie. Reconnexion automatique avec backoff.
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
        if (msg.clientId !== clientId) onChange()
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
```

- [ ] **Step 2 : Commit**

```bash
git add frontend/src/composables/useListSync.js
git commit -m "feat(front): composable useListSync (WebSocket + reconnexion auto)"
```

---

## Task 6 : Brancher la synchro dans les vues + proxy WS de dev

**Files:**
- Modify: `frontend/src/views/ShoppingView.vue`
- Modify: `frontend/src/views/ListEditView.vue`
- Modify: `frontend/vite.config.js`

- [ ] **Step 1 : Activer le proxy WebSocket de dev**

Dans `frontend/vite.config.js`, ajouter `ws: true` à l'entrée de proxy `/api` :

```js
      '/api': {
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:8787',
        changeOrigin: true,
        ws: true
      }
```

- [ ] **Step 2 : Brancher la synchro dans `ShoppingView.vue`**

Dans `frontend/src/views/ShoppingView.vue` :

a) Ajouter l'import après `import { api } from '../api.js'` :

```js
import { useListSync } from '../composables/useListSync.js'
```

b) Remplacer la fonction `load` et le `onMounted(load)` existants par :

```js
async function load() {
  try {
    list.value = await api.lists.one(listId)
  } catch (e) {
    if (e.status === 404) {
      showToast('Liste supprimée')
      router.push('/')
    } else {
      showToast('Erreur réseau, réessayez')
    }
  }
}

onMounted(load)
useListSync(listId, load)
```

- [ ] **Step 3 : Brancher la synchro dans `ListEditView.vue`**

Dans `frontend/src/views/ListEditView.vue` :

a) Ajouter l'import après `import { api } from '../api.js'` :

```js
import { useListSync } from '../composables/useListSync.js'
```

b) Remplacer la fonction `load` et le `onMounted(load)` existants par :

```js
async function load() {
  try {
    const [l, s] = await Promise.all([api.lists.one(listId), api.sections.all()])
    list.value = l
    sections.value = s
  } catch (e) {
    if (e.status === 404) {
      showToast('Liste supprimée')
      router.push('/')
    } else {
      showToast('Erreur réseau, réessayez')
    }
  }
}

onMounted(load)
useListSync(listId, load)
```

- [ ] **Step 4 : Vérifier le build**

Run: `cd frontend && npm run build`
Expected: build réussi, sans erreur.

- [ ] **Step 5 : Vérification manuelle (deux clients)**

Préparer (si pas déjà fait) : `cd worker && npx wrangler d1 migrations apply courses --local`

Lancer les deux serveurs (deux terminaux) :
- `cd worker && npm run dev`
- `cd frontend && npm run dev`

Test :
1. Ouvrir `http://localhost:5173` dans **deux** fenêtres (ou une normale + une privée).
2. Ouvrir la **même** liste dans les deux, sur l'écran édition.
3. Dans la fenêtre A, ajouter un article → il apparaît dans la fenêtre B en ~1 s, **sans rafraîchir**.
4. Dans A, modifier puis supprimer un article → B reflète les changements.
5. Passer A sur l'écran « courses », cocher un article → B (en édition) voit l'article coché ; vérifier qu'**aucun scintillement** n'apparaît dans A (pas de re-fetch de sa propre action).
6. Supprimer la liste depuis A → B affiche le toast « Liste supprimée » et revient à l'accueil.

Expected: tous les points OK.

- [ ] **Step 6 : Commit**

```bash
git add frontend/src/views/ShoppingView.vue frontend/src/views/ListEditView.vue frontend/vite.config.js
git commit -m "feat(front): synchro temps réel des listes via WebSocket"
```

---

## Notes de déploiement (hors plan de code)

Au premier déploiement après cette fonctionnalité, la migration du Durable Object
est appliquée automatiquement par `wrangler deploy`. Aucune action D1
supplémentaire n'est requise (le DO n'utilise pas de stockage). Vérifier que le
plan Cloudflare utilise bien des DO à backend **SQLite** (`new_sqlite_classes`,
déjà configuré en Task 1) — seule option disponible sur le plan Workers Free.
