# Migration Cloudflare Workers + D1 — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remplacer le backend Fastify + PostgreSQL par un Cloudflare Worker (Hono) + D1, le Worker servant aussi les assets du frontend.

**Architecture:** Un dossier `worker/` contient l'app Hono (routes sous `/api`), les migrations D1 et les tests vitest exécutés dans le runtime Workers. Le contrat d'API est strictement identique à l'existant (14 routes, mêmes payloads/codes). `backend/`, `docker-compose.yml` et `deploy-front.sh` sont supprimés à la fin.

**Tech Stack:** Hono 4, zod + @hono/zod-validator, Cloudflare D1, wrangler 4, vitest + @cloudflare/vitest-pool-workers, frontend Vue 3/Vite inchangé.

**Spec :** `docs/superpowers/specs/2026-06-12-cloudflare-migration-design.md`

**Référence comportementale :** l'ancien code `backend/src/routes/*.js` et `backend/test/api.test.js` (ne pas les supprimer avant la Task 8).

---

### Task 1 : Squelette du worker (config, migration, infra de test)

**Files:**
- Create: `worker/package.json`
- Create: `worker/wrangler.jsonc`
- Create: `worker/migrations/0001_init.sql`
- Create: `worker/vitest.config.js`
- Create: `worker/test/apply-migrations.js`
- Modify: `.gitignore`

- [ ] **Step 1 : Créer `worker/package.json`**

```json
{
  "name": "courses-worker",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "wrangler dev",
    "deploy": "wrangler deploy",
    "test": "vitest run"
  }
}
```

- [ ] **Step 2 : Installer les dépendances**

```bash
cd worker
npm install hono zod @hono/zod-validator
npm install -D wrangler vitest @cloudflare/vitest-pool-workers
```

Attendu : `package.json` complété, `node_modules/` créé, aucune erreur. Note : `@cloudflare/vitest-pool-workers` impose une plage de versions de vitest ; si npm signale un conflit de peer-dependency, installer la version de vitest indiquée par le message d'erreur.

- [ ] **Step 3 : Créer `worker/wrangler.jsonc`**

```jsonc
{
  "name": "courses",
  "main": "src/index.js",
  "compatibility_date": "2026-06-01",
  "assets": {
    "directory": "../frontend/dist",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*"]
  },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "courses",
      // Placeholder : remplacer par l'id réel renvoyé par « wrangler d1 create courses »
      // avant le premier déploiement. Le dev local et les tests fonctionnent sans.
      "database_id": "00000000-0000-0000-0000-000000000000",
      "migrations_dir": "migrations"
    }
  ],
  "observability": { "enabled": true }
}
```

- [ ] **Step 4 : Créer `worker/migrations/0001_init.sql`** (schéma traduit de `backend/src/db.js` + seed)

```sql
CREATE TABLE sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  quantity TEXT NOT NULL DEFAULT '',
  checked INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX items_list_id_idx ON items(list_id);

INSERT INTO sections (name, position) VALUES
  ('🍎 Fruits & Légumes', 0),
  ('🥖 Boulangerie', 1),
  ('🥩 Boucherie', 2),
  ('🐟 Poissonnerie', 3),
  ('🧀 Crèmerie', 4),
  ('🥫 Épicerie salée', 5),
  ('🍫 Épicerie sucrée', 6),
  ('🧃 Boissons', 7),
  ('🧊 Surgelés', 8),
  ('🧴 Hygiène & Beauté', 9),
  ('🧹 Entretien', 10),
  ('📦 Autres', 11);
```

- [ ] **Step 5 : Créer `worker/vitest.config.js`**

On ne pointe pas vers `wrangler.jsonc` (pour ne pas dépendre de `frontend/dist`
dans les tests) ; le binding D1 est déclaré directement.

```js
import { defineWorkersConfig, readD1Migrations } from '@cloudflare/vitest-pool-workers/config'
import { fileURLToPath } from 'node:url'

export default defineWorkersConfig(async () => {
  const migrationsPath = fileURLToPath(new URL('./migrations', import.meta.url))
  const migrations = await readD1Migrations(migrationsPath)

  return {
    test: {
      setupFiles: ['./test/apply-migrations.js'],
      poolOptions: {
        workers: {
          miniflare: {
            compatibilityDate: '2026-06-01',
            d1Databases: ['DB'],
            bindings: { TEST_MIGRATIONS: migrations }
          }
        }
      }
    }
  }
})
```

- [ ] **Step 6 : Créer `worker/test/apply-migrations.js`**

```js
import { applyD1Migrations, env } from 'cloudflare:test'

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
```

- [ ] **Step 7 : Compléter `.gitignore`** (la base D1 locale de wrangler)

Ajouter à la fin de `.gitignore` :

```
.wrangler/
```

- [ ] **Step 8 : Commit**

```bash
git add worker/package.json worker/package-lock.json worker/wrangler.jsonc \
        worker/migrations/0001_init.sql worker/vitest.config.js \
        worker/test/apply-migrations.js .gitignore
git commit -m "feat(worker): squelette Cloudflare Workers + D1 (config, migration, infra de test)"
```

---

### Task 2 : Route /api/health (amorce TDD de l'app Hono)

**Files:**
- Create: `worker/src/index.js`
- Test: `worker/test/api.test.js`

- [ ] **Step 1 : Écrire le test qui échoue** — créer `worker/test/api.test.js`

Le helper `call` est utilisé par tous les tests suivants. `app.request(path, init, env)`
exécute la requête dans l'app Hono avec les bindings (D1) de l'environnement de test.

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

test('GET /api/health répond ok', async () => {
  const res = await call('GET', '/api/health')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ status: 'ok' })
})
```

- [ ] **Step 2 : Vérifier que le test échoue**

```bash
cd worker && npm test
```

Attendu : ÉCHEC — `Cannot find module '../src/index.js'` (ou équivalent).

- [ ] **Step 3 : Implémentation minimale** — créer `worker/src/index.js`

```js
import { Hono } from 'hono'

const app = new Hono().basePath('/api')

app.get('/health', (c) => c.json({ status: 'ok' }))

export default app
```

- [ ] **Step 4 : Vérifier que le test passe**

```bash
cd worker && npm test
```

Attendu : `1 passed`.

- [ ] **Step 5 : Commit**

```bash
git add worker/src/index.js worker/test/api.test.js
git commit -m "feat(worker): app Hono et route /api/health"
```

---

### Task 3 : Routes sections

**Files:**
- Create: `worker/src/routes/helpers.js`
- Create: `worker/src/routes/sections.js`
- Modify: `worker/src/index.js`
- Test: `worker/test/api.test.js`

Comportement de référence : `backend/src/routes/sections.js`. Contrat : GET trié
par `(position, id)` ; POST 201 avec position auto-incrémentée ; PATCH partiel
(name et/ou position) ; DELETE 204 ; 404 `{ error: 'Rayon introuvable' }`.

- [ ] **Step 1 : Ajouter les tests qui échouent** — à la suite dans `worker/test/api.test.js`

```js
test('GET /api/sections retourne les rayons par défaut', async () => {
  const res = await call('GET', '/api/sections')
  expect(res.status).toBe(200)
  const sections = await res.json()
  expect(sections.length).toBeGreaterThanOrEqual(10)
  expect(sections[0].name).toContain('Fruits')
})

test('CRUD sections : création, renommage, réordonnancement, suppression', async () => {
  let res = await call('POST', '/api/sections', { name: 'Test rayon' })
  expect(res.status).toBe(201)
  const section = await res.json()
  expect(section.name).toBe('Test rayon')
  expect(section.position).toBe(12)

  res = await call('PATCH', `/api/sections/${section.id}`, { name: 'Rayon 2', position: 0 })
  expect(res.status).toBe(200)
  const updated = await res.json()
  expect(updated.name).toBe('Rayon 2')
  expect(updated.position).toBe(0)

  res = await call('DELETE', `/api/sections/${section.id}`)
  expect(res.status).toBe(204)
})

test('PATCH /api/sections/99999 répond 404', async () => {
  const res = await call('PATCH', '/api/sections/99999', { name: 'x' })
  expect(res.status).toBe(404)
  expect(await res.json()).toEqual({ error: 'Rayon introuvable' })
})
```

- [ ] **Step 2 : Vérifier l'échec**

```bash
cd worker && npm test
```

Attendu : ÉCHEC des 3 nouveaux tests avec status 404 (routes inexistantes), le test health passe toujours.

- [ ] **Step 3 : Créer `worker/src/routes/helpers.js`**

```js
// checked est stocké en INTEGER 0/1 dans SQLite ; le contrat d'API expose un booléen.
export const serializeItem = (row) => ({ ...row, checked: Boolean(row.checked) })

export function intId(c) {
  const id = Number(c.req.param('id'))
  return Number.isInteger(id) && id > 0 ? id : null
}
```

- [ ] **Step 4 : Créer `worker/src/routes/sections.js`**

```js
import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(100)

export const sectionRoutes = new Hono()

sectionRoutes.get('/sections', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, name, position FROM sections ORDER BY position, id'
  ).all()
  return c.json(results)
})

sectionRoutes.post('/sections', zValidator('json', z.object({ name: nameSchema })), async (c) => {
  const { name } = c.req.valid('json')
  const row = await c.env.DB.prepare(
    `INSERT INTO sections (name, position)
     VALUES (?, (SELECT coalesce(max(position), -1) + 1 FROM sections))
     RETURNING id, name, position`
  ).bind(name).first()
  return c.json(row, 201)
})

sectionRoutes.patch('/sections/:id', zValidator('json', z.object({
  name: nameSchema.optional(),
  position: z.number().int().min(0).optional()
})), async (c) => {
  const id = intId(c)
  const { name, position } = c.req.valid('json')
  const row = id && await c.env.DB.prepare(
    `UPDATE sections
     SET name = coalesce(?, name), position = coalesce(?, position)
     WHERE id = ?
     RETURNING id, name, position`
  ).bind(name ?? null, position ?? null, id).first()
  if (!row) return c.json({ error: 'Rayon introuvable' }, 404)
  return c.json(row)
})

sectionRoutes.delete('/sections/:id', async (c) => {
  const id = intId(c)
  const result = id && await c.env.DB.prepare('DELETE FROM sections WHERE id = ?').bind(id).run()
  if (!result || result.meta.changes === 0) return c.json({ error: 'Rayon introuvable' }, 404)
  return c.body(null, 204)
})
```

- [ ] **Step 5 : Monter les routes dans `worker/src/index.js`**

```js
import { Hono } from 'hono'
import { sectionRoutes } from './routes/sections.js'

const app = new Hono().basePath('/api')

app.get('/health', (c) => c.json({ status: 'ok' }))

app.route('/', sectionRoutes)

export default app
```

- [ ] **Step 6 : Vérifier que tout passe**

```bash
cd worker && npm test
```

Attendu : `4 passed`.

- [ ] **Step 7 : Commit**

```bash
git add worker/src/routes/helpers.js worker/src/routes/sections.js worker/src/index.js worker/test/api.test.js
git commit -m "feat(worker): routes sections sur D1"
```

---

### Task 4 : Routes lists (CRUD, sans duplication)

**Files:**
- Create: `worker/src/routes/lists.js`
- Modify: `worker/src/index.js`
- Test: `worker/test/api.test.js`

Comportement de référence : `backend/src/routes/lists.js`. Contrat : GET /lists
avec compteurs `total_items`/`checked_items`, tri `created_at DESC, id DESC` ;
GET /lists/:id avec `items` triés par `(section_position, position, id)` ;
404 `{ error: 'Liste introuvable' }`.

- [ ] **Step 1 : Ajouter les tests qui échouent** — à la suite dans `worker/test/api.test.js`

```js
test('CRUD listes : création, lecture, renommage, suppression', async () => {
  let res = await call('POST', '/api/lists', { name: 'Semaine' })
  expect(res.status).toBe(201)
  const list = await res.json()
  expect(list.name).toBe('Semaine')
  expect(list.created_at).toBeTruthy()

  res = await call('GET', `/api/lists/${list.id}`)
  expect(res.status).toBe(200)
  const detail = await res.json()
  expect(detail.name).toBe('Semaine')
  expect(detail.items).toEqual([])

  res = await call('GET', '/api/lists')
  const summary = (await res.json()).find((l) => l.id === list.id)
  expect(summary.total_items).toBe(0)
  expect(summary.checked_items).toBe(0)

  res = await call('PATCH', `/api/lists/${list.id}`, { name: 'Semaine 24' })
  expect((await res.json()).name).toBe('Semaine 24')

  res = await call('DELETE', `/api/lists/${list.id}`)
  expect(res.status).toBe(204)
})

test('404 sur les listes inexistantes', async () => {
  for (const [method, path] of [
    ['GET', '/api/lists/99999'],
    ['PATCH', '/api/lists/99999'],
    ['DELETE', '/api/lists/99999']
  ]) {
    const body = method === 'PATCH' ? { name: 'x' } : undefined
    const res = await call(method, path, body)
    expect(res.status, `${method} ${path}`).toBe(404)
  }
})
```

- [ ] **Step 2 : Vérifier l'échec**

```bash
cd worker && npm test
```

Attendu : ÉCHEC des 2 nouveaux tests (404 sur routes inexistantes ou assertions de payload), les 4 précédents passent.

- [ ] **Step 3 : Créer `worker/src/routes/lists.js`**

```js
import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId, serializeItem } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(200)

export const listRoutes = new Hono()

listRoutes.get('/lists', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT l.id, l.name, l.created_at,
            count(i.id) AS total_items,
            count(i.id) FILTER (WHERE i.checked) AS checked_items
     FROM lists l
     LEFT JOIN items i ON i.list_id = l.id
     GROUP BY l.id
     ORDER BY l.created_at DESC, l.id DESC`
  ).all()
  return c.json(results)
})

listRoutes.post('/lists', zValidator('json', z.object({ name: nameSchema })), async (c) => {
  const { name } = c.req.valid('json')
  const row = await c.env.DB.prepare(
    'INSERT INTO lists (name) VALUES (?) RETURNING id, name, created_at'
  ).bind(name).first()
  return c.json(row, 201)
})

listRoutes.get('/lists/:id', async (c) => {
  const id = intId(c)
  const list = id && await c.env.DB.prepare(
    'SELECT id, name, created_at FROM lists WHERE id = ?'
  ).bind(id).first()
  if (!list) return c.json({ error: 'Liste introuvable' }, 404)

  const { results } = await c.env.DB.prepare(
    `SELECT i.id, i.name, i.quantity, i.checked, i.position,
            i.section_id, s.name AS section_name, coalesce(s.position, 9999) AS section_position
     FROM items i
     LEFT JOIN sections s ON s.id = i.section_id
     WHERE i.list_id = ?
     ORDER BY coalesce(s.position, 9999), i.position, i.id`
  ).bind(id).all()
  return c.json({ ...list, items: results.map(serializeItem) })
})

listRoutes.patch('/lists/:id', zValidator('json', z.object({ name: nameSchema })), async (c) => {
  const id = intId(c)
  const { name } = c.req.valid('json')
  const row = id && await c.env.DB.prepare(
    'UPDATE lists SET name = ? WHERE id = ? RETURNING id, name, created_at'
  ).bind(name, id).first()
  if (!row) return c.json({ error: 'Liste introuvable' }, 404)
  return c.json(row)
})

listRoutes.delete('/lists/:id', async (c) => {
  const id = intId(c)
  const result = id && await c.env.DB.prepare('DELETE FROM lists WHERE id = ?').bind(id).run()
  if (!result || result.meta.changes === 0) return c.json({ error: 'Liste introuvable' }, 404)
  return c.body(null, 204)
})
```

- [ ] **Step 4 : Monter les routes dans `worker/src/index.js`** (état complet du fichier)

```js
import { Hono } from 'hono'
import { sectionRoutes } from './routes/sections.js'
import { listRoutes } from './routes/lists.js'

const app = new Hono().basePath('/api')

app.get('/health', (c) => c.json({ status: 'ok' }))

app.route('/', sectionRoutes)
app.route('/', listRoutes)

export default app
```

- [ ] **Step 5 : Vérifier que tout passe**

```bash
cd worker && npm test
```

Attendu : `6 passed`.

- [ ] **Step 6 : Commit**

```bash
git add worker/src/routes/lists.js worker/src/index.js worker/test/api.test.js
git commit -m "feat(worker): routes lists (CRUD) sur D1"
```

---

### Task 5 : Routes items + compteurs et tri du détail de liste

**Files:**
- Create: `worker/src/routes/items.js`
- Modify: `worker/src/index.js`
- Test: `worker/test/api.test.js`

Comportement de référence : `backend/src/routes/items.js`. Points délicats :
PATCH partiel où `section_id: null` doit être distingué de « champ absent »
(`CASE WHEN ? THEN ? ELSE section_id END`), et `checked` exposé en booléen.

- [ ] **Step 1 : Ajouter les tests qui échouent** — à la suite dans `worker/test/api.test.js`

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

  res = await call('PATCH', `/api/items/${item.id}`, { section_id: sections[1].id, quantity: '2 kg' })
  const moved = await res.json()
  expect(moved.section_id).toBe(sections[1].id)
  expect(moved.quantity).toBe('2 kg')
  expect(moved.checked).toBe(true)

  res = await call('DELETE', `/api/items/${item.id}`)
  expect(res.status).toBe(204)
})

test('404 sur les articles inexistants', async () => {
  let res = await call('PATCH', '/api/items/99999', { name: 'x' })
  expect(res.status).toBe(404)
  res = await call('DELETE', '/api/items/99999')
  expect(res.status).toBe(404)
  res = await call('POST', '/api/lists/99999/items', { name: 'x' })
  expect(res.status).toBe(404)
})

test('la suppression d’un rayon conserve les articles (section_id null)', async () => {
  const section = await (await call('POST', '/api/sections', { name: 'Rayon éphémère' })).json()
  const list = await (await call('POST', '/api/lists', { name: 'Avec rayon' })).json()
  const item = await (await call('POST', `/api/lists/${list.id}/items`, {
    name: 'Truc', section_id: section.id
  })).json()

  const res = await call('DELETE', `/api/sections/${section.id}`)
  expect(res.status).toBe(204)

  const detail = await (await call('GET', `/api/lists/${list.id}`)).json()
  const found = detail.items.find((i) => i.id === item.id)
  expect(found.section_id).toBe(null)
})
```

- [ ] **Step 2 : Vérifier l'échec**

```bash
cd worker && npm test
```

Attendu : ÉCHEC des 3 nouveaux tests (routes items inexistantes), les 6 précédents passent.

- [ ] **Step 3 : Créer `worker/src/routes/items.js`**

```js
import { Hono } from 'hono'
import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { intId, serializeItem } from './helpers.js'

const nameSchema = z.string().trim().min(1).max(200)
const quantitySchema = z.string().trim().max(50)

export const itemRoutes = new Hono()

itemRoutes.post('/lists/:id/items', zValidator('json', z.object({
  name: nameSchema,
  quantity: quantitySchema.optional(),
  section_id: z.number().int().nullable().optional()
})), async (c) => {
  const listId = intId(c)
  const list = listId && await c.env.DB.prepare('SELECT id FROM lists WHERE id = ?').bind(listId).first()
  if (!list) return c.json({ error: 'Liste introuvable' }, 404)

  const { name, quantity = '', section_id = null } = c.req.valid('json')
  const row = await c.env.DB.prepare(
    `INSERT INTO items (list_id, section_id, name, quantity, position)
     VALUES (?1, ?2, ?3, ?4,
             (SELECT coalesce(max(position), -1) + 1 FROM items WHERE list_id = ?1))
     RETURNING id, list_id, section_id, name, quantity, checked, position`
  ).bind(listId, section_id, name, quantity).first()
  return c.json(serializeItem(row), 201)
})

itemRoutes.patch('/items/:id', zValidator('json', z.object({
  name: nameSchema.optional(),
  quantity: quantitySchema.optional(),
  section_id: z.number().int().nullable().optional(),
  checked: z.boolean().optional()
})), async (c) => {
  const id = intId(c)
  const body = c.req.valid('json')
  const { name, quantity, section_id, checked } = body
  const row = id && await c.env.DB.prepare(
    `UPDATE items SET
       name = coalesce(?1, name),
       quantity = coalesce(?2, quantity),
       section_id = CASE WHEN ?3 THEN ?4 ELSE section_id END,
       checked = coalesce(?5, checked)
     WHERE id = ?6
     RETURNING id, list_id, section_id, name, quantity, checked, position`
  ).bind(
    name ?? null,
    quantity ?? null,
    Object.hasOwn(body, 'section_id') ? 1 : 0,
    section_id ?? null,
    checked === undefined ? null : Number(checked),
    id
  ).first()
  if (!row) return c.json({ error: 'Article introuvable' }, 404)
  return c.json(serializeItem(row))
})

itemRoutes.delete('/items/:id', async (c) => {
  const id = intId(c)
  const result = id && await c.env.DB.prepare('DELETE FROM items WHERE id = ?').bind(id).run()
  if (!result || result.meta.changes === 0) return c.json({ error: 'Article introuvable' }, 404)
  return c.body(null, 204)
})
```

- [ ] **Step 4 : Monter les routes dans `worker/src/index.js`** (état complet du fichier)

```js
import { Hono } from 'hono'
import { sectionRoutes } from './routes/sections.js'
import { listRoutes } from './routes/lists.js'
import { itemRoutes } from './routes/items.js'

const app = new Hono().basePath('/api')

app.get('/health', (c) => c.json({ status: 'ok' }))

app.route('/', sectionRoutes)
app.route('/', listRoutes)
app.route('/', itemRoutes)

export default app
```

- [ ] **Step 5 : Vérifier que tout passe**

```bash
cd worker && npm test
```

Attendu : `9 passed`.

- [ ] **Step 6 : Commit**

```bash
git add worker/src/routes/items.js worker/src/index.js worker/test/api.test.js
git commit -m "feat(worker): routes items sur D1"
```

---

### Task 6 : Duplication de liste (batch D1 atomique)

**Files:**
- Modify: `worker/src/routes/lists.js`
- Test: `worker/test/api.test.js`

D1 ne supporte pas `BEGIN/COMMIT` : on remplace la transaction de
`backend/src/routes/lists.js` par `db.batch()`, qui exécute ses statements dans
une transaction implicite atomique. La copie des items référence
`(SELECT max(id) FROM lists)` : valide car le batch est une transaction
SQLite à écrivain unique et `AUTOINCREMENT` garantit que l'id de la liste qui
vient d'être insérée est le max.

- [ ] **Step 1 : Ajouter les tests qui échouent** — à la suite dans `worker/test/api.test.js`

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

test('la duplication accepte un nom personnalisé et 404 sur liste inconnue', async () => {
  const list = await (await call('POST', '/api/lists', { name: 'Source' })).json()
  let res = await call('POST', `/api/lists/${list.id}/duplicate`, { name: 'Mon nom' })
  expect(res.status).toBe(201)
  expect((await res.json()).name).toBe('Mon nom')

  res = await call('POST', '/api/lists/99999/duplicate', {})
  expect(res.status).toBe(404)
})
```

- [ ] **Step 2 : Vérifier l'échec**

```bash
cd worker && npm test
```

Attendu : ÉCHEC des 2 nouveaux tests avec status 404 (route inexistante).

- [ ] **Step 3 : Ajouter la route dans `worker/src/routes/lists.js`** (à la fin, avant la fin du fichier)

```js
listRoutes.post('/lists/:id/duplicate', zValidator('json', z.object({
  name: nameSchema.optional()
})), async (c) => {
  const id = intId(c)
  const source = id && await c.env.DB.prepare('SELECT id, name FROM lists WHERE id = ?').bind(id).first()
  if (!source) return c.json({ error: 'Liste introuvable' }, 404)

  const newName = c.req.valid('json').name || `${source.name} (copie)`
  const db = c.env.DB
  // Pas de transactions interactives dans D1 : batch() est atomique.
  // AUTOINCREMENT garantit que max(id) est la liste insérée par le 1er statement.
  const results = await db.batch([
    db.prepare('INSERT INTO lists (name) VALUES (?)').bind(newName),
    db.prepare(
      `INSERT INTO items (list_id, section_id, name, quantity, checked, position)
       SELECT (SELECT max(id) FROM lists), section_id, name, quantity, 0, position
       FROM items WHERE list_id = ?`
    ).bind(source.id),
    db.prepare('SELECT id, name, created_at FROM lists ORDER BY id DESC LIMIT 1')
  ])
  return c.json(results[2].results[0], 201)
})
```

- [ ] **Step 4 : Vérifier que tout passe**

```bash
cd worker && npm test
```

Attendu : `11 passed`.

- [ ] **Step 5 : Commit**

```bash
git add worker/src/routes/lists.js worker/test/api.test.js
git commit -m "feat(worker): duplication de liste via batch D1 atomique"
```

---

### Task 7 : Frontend — proxy de dev vers le Worker

**Files:**
- Modify: `frontend/vite.config.js:51`

Le code frontend (`frontend/src/api.js`) appelle `/api` en relatif : aucun
changement nécessaire. Seule la cible du proxy de dev change (wrangler dev
écoute sur 8787 au lieu de Fastify sur 3000).

- [ ] **Step 1 : Modifier la cible du proxy** dans `frontend/vite.config.js`

Remplacer :

```js
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:3000',
```

par :

```js
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:8787',
```

- [ ] **Step 2 : Vérifier que le build frontend fonctionne**

```bash
cd frontend && npm install && npm run build
```

Attendu : build Vite OK, assets générés dans `frontend/dist/` (nécessaire pour `wrangler dev`/`deploy` qui servent ce dossier).

- [ ] **Step 3 : Commit**

```bash
git add frontend/vite.config.js
git commit -m "feat(front): proxy de dev vers wrangler (port 8787)"
```

---

### Task 8 : Suppression de l'ancien backend et de l'infra Docker/FTP

**Files:**
- Delete: `backend/` (répertoire entier)
- Delete: `docker-compose.yml`
- Delete: `deploy-front.sh`

- [ ] **Step 1 : Vérifier que les tests du worker couvrent bien l'ancien comportement**

Relire `backend/test/api.test.js` et confirmer que chaque cas a son équivalent
dans `worker/test/api.test.js` (health, sections par défaut, CRUD liste+articles,
duplication, 404, suppression de rayon → `section_id` null). C'est le cas si les
Tasks 2-6 ont été suivies.

```bash
cd worker && npm test
```

Attendu : `11 passed`.

- [ ] **Step 2 : Supprimer les fichiers**

```bash
git rm -r backend docker-compose.yml deploy-front.sh 2>/dev/null || rm -rf backend docker-compose.yml deploy-front.sh
```

Note : ces fichiers n'ont peut-être jamais été commités (dépôt jeune) — dans ce
cas `git rm` échoue et le `rm -rf` prend le relais.

- [ ] **Step 3 : Commit**

```bash
git add -A
git commit -m "chore: suppression du backend Fastify/PostgreSQL et de l'infra Docker/FTP"
```

---

### Task 9 : README et documentation de déploiement

**Files:**
- Modify: `README.md`

- [ ] **Step 1 : Réécrire `README.md`** (contenu complet)

````markdown
# Courses 🧺

PWA de listes de courses optimisée iPhone : rédigez vos listes, rangez les articles
par rayon, dupliquez une ancienne liste, et cochez en magasin grâce au **mode protégé**
qui bloque toute action autre que cocher/décocher.

## Stack

- **Frontend** : Vue 3 + Vite + vite-plugin-pwa (`frontend/`)
- **Backend** : Cloudflare Worker (Hono) — API REST sous `/api` (`worker/`)
- **Base de données** : Cloudflare D1 (SQLite managé)

Le Worker sert aussi les assets statiques du frontend (`frontend/dist`) avec
fallback SPA : un seul déploiement, un seul domaine.

## Lancer en local

Deux terminaux :

```bash
# 1. L'API + D1 locale (migrations appliquées automatiquement)
cd worker && npm install && npm run dev        # http://localhost:8787

# 2. Le frontend avec hot-reload (proxy /api → 8787)
cd frontend && npm install && npm run dev      # http://localhost:5173
```

- App : http://localhost:5173
- API : http://localhost:8787/api/health

### Tests

```bash
cd worker && npm test
```

Les tests s'exécutent dans le runtime Workers (vitest +
`@cloudflare/vitest-pool-workers`) avec une base D1 éphémère.

## Déploiement

Première fois : créer la base D1 et reporter son id dans `worker/wrangler.jsonc` :

```bash
cd worker
npx wrangler d1 create courses     # copier database_id dans wrangler.jsonc
```

À chaque déploiement :

```bash
cd frontend && npm run build       # assets dans frontend/dist
cd ../worker
npx wrangler d1 migrations apply courses --remote
npm run deploy                     # wrangler deploy
```

## Mode protégé 🔒

En entrant sur l'écran « courses » d'une liste, le mode protégé est **actif par
défaut** : seul le cocher/décocher des articles fonctionne, tout le reste est inerte
(idéal téléphone en main dans le magasin). Pour déverrouiller : **maintenir le
cadenas appuyé 1,5 s** (anneau de progression). Un simple appui re-verrouille.

## API

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/api/sections` | Rayons (ordonnés) |
| POST / PATCH / DELETE | `/api/sections[/:id]` | Gestion des rayons |
| GET | `/api/lists` | Listes + compteurs cochés/total |
| POST / PATCH / DELETE | `/api/lists[/:id]` | Gestion des listes |
| GET | `/api/lists/:id` | Liste + articles (triés par rayon) |
| POST | `/api/lists/:id/duplicate` | Copier une liste (articles décochés) |
| POST | `/api/lists/:id/items` | Ajouter un article |
| PATCH / DELETE | `/api/items/:id` | Modifier (dont `checked`) / supprimer |
````

- [ ] **Step 2 : Commit**

```bash
git add README.md
git commit -m "docs: README pour la stack Cloudflare Workers + D1"
```

---

### Task 10 : Vérification de bout en bout

**Files:** aucun (vérification)

- [ ] **Step 1 : Suite de tests complète**

```bash
cd worker && npm test
```

Attendu : `11 passed`, 0 échec.

- [ ] **Step 2 : Smoke test wrangler dev**

```bash
cd worker
npx wrangler dev &
sleep 8
curl -s http://localhost:8787/api/health          # → {"status":"ok"}
curl -s http://localhost:8787/api/sections | head -c 200   # → rayons seedés
curl -s -o /dev/null -w '%{http_code}' http://localhost:8787/   # → 200 (index.html servi)
kill %1
```

Si les migrations ne sont pas appliquées automatiquement en local, les
appliquer une fois : `npx wrangler d1 migrations apply courses --local`,
puis relancer.

- [ ] **Step 3 : Vérifier l'état du dépôt**

```bash
git status
```

Attendu : arbre propre (hors `node_modules/`, `dist/`, `.wrangler/` ignorés) ;
plus aucune trace de `backend/`, `docker-compose.yml`, `deploy-front.sh`.

---

## Notes pour le déploiement réel (hors plan, action utilisateur)

- `npx wrangler login` requis une fois sur la machine.
- `npx wrangler d1 create courses` → reporter le `database_id` dans
  `worker/wrangler.jsonc` (remplace le placeholder) et committer.
- Domaine personnalisé : à configurer dans le dashboard Cloudflare
  (Workers → Settings → Domains & Routes).
