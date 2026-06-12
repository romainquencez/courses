# Migration vers Cloudflare Workers + D1

**Date** : 2026-06-12
**Statut** : validé

## Objectif

Remplacer entièrement le backend Fastify 5 + PostgreSQL par un Cloudflare Worker
(API) et D1 (stockage SQLite managé). Le Worker sert également les assets
statiques du frontend Vue 3 : un seul déploiement, un seul domaine, plus de
CORS, plus de FTP.

## Décisions actées

- **Remplacement complet** : suppression de `backend/` (Fastify, pg, Dockerfile),
  de `docker-compose.yml` et de `deploy-front.sh`.
- **Pas de migration de données** : D1 démarre vide, avec uniquement le seed
  des 12 rayons par défaut.
- **Frontend sur Cloudflare** : servi par le Worker via Workers Static Assets
  (`frontend/dist`), fallback SPA intégré (le `.htaccess` devient inutile).
- **Framework** : Hono + zod (`@hono/zod-validator`) pour la validation,
  équivalente aux schémas JSON Fastify actuels.
- **Langage** : JavaScript ESM, comme le code existant (pas de TypeScript).

## Architecture

```
worker/
├── wrangler.jsonc          # binding D1 « DB » + assets + SPA fallback
├── package.json            # hono, zod, @hono/zod-validator, wrangler, vitest
├── migrations/
│   └── 0001_init.sql       # schéma + seed des 12 rayons
├── src/
│   ├── index.js            # app Hono, montage des routes sous /api
│   └── routes/
│       ├── sections.js
│       ├── lists.js
│       └── items.js
└── test/
    └── api.test.js         # vitest + @cloudflare/vitest-pool-workers
```

Configuration wrangler : `run_worker_first` sur `/api/*` (l'API a priorité),
assets servis pour tout le reste avec `not_found_handling:
"single-page-application"`.

## Schéma D1

Traduction directe du schéma PostgreSQL, appliquée par les migrations Wrangler
(`wrangler d1 migrations apply`) et non plus au démarrage de l'application :

| PostgreSQL | SQLite / D1 |
|---|---|
| `serial PRIMARY KEY` | `INTEGER PRIMARY KEY AUTOINCREMENT` |
| `timestamptz DEFAULT now()` | `TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))` |
| `boolean` | `INTEGER` 0/1, reconverti en booléen dans les réponses JSON |
| `ON DELETE CASCADE / SET NULL` | identiques (clés étrangères appliquées par D1) |

Tables `sections`, `lists`, `items` et index `items_list_id_idx` inchangés sur
le fond. Le seed des rayons par défaut fait partie de `0001_init.sql`.

## API

Contrat **strictement identique** : mêmes 14 routes sous `/api`, mêmes corps de
requêtes/réponses, mêmes codes (201, 204, 404), mêmes messages d'erreur en
français. Adaptations techniques :

- `pg` → prepared statements D1 (`env.DB.prepare(...).bind(...)`),
  placeholders `$1` → `?`.
- `count(*) FILTER (WHERE ...)` : supporté par SQLite, conservé tel quel.
- La transaction `BEGIN/COMMIT` de `POST /lists/:id/duplicate` devient un
  `db.batch()` (atomique dans D1, pas de transactions interactives).
- Conversion explicite `checked` 0/1 → booléen dans toutes les réponses
  contenant des items.
- Suppression du middleware CORS (même domaine).

## Dev local, tests, déploiement

- **Dev** : `wrangler dev` (D1 locale sur disque, migrations appliquées
  automatiquement). Hot-reload frontend : `vite dev` avec proxy `/api` →
  `http://localhost:8787`.
- **Tests** : port du test d'intégration existant sur vitest +
  `@cloudflare/vitest-pool-workers` (exécution dans le vrai runtime Workers,
  D1 éphémère par test, migrations appliquées en setup).
- **Déploiement** : `npm run build` dans `frontend/`, puis `wrangler deploy`
  dans `worker/`. Migrations prod : `wrangler d1 migrations apply --remote`.
- **README** : réécrit (stack, dev local, déploiement) ; sections Docker, FTP
  et `.htaccess` supprimées.

## Hors périmètre

- Authentification, multi-utilisateurs.
- Migration des données PostgreSQL existantes.
- TypeScript.
