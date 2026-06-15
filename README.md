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

La première fois, appliquer les migrations sur la base D1 locale :

```bash
cd worker && npm install
npx wrangler d1 migrations apply courses --local
```

Ensuite, deux terminaux :

```bash
# 1. L'API + D1 locale
cd worker && npm run dev                        # http://localhost:8787

# 2. Le frontend avec hot-reload (proxy /api → 8787)
cd frontend && npm install && npm run dev      # http://localhost:5173
```

La base D1 locale est persistée dans `worker/.wrangler/` ; il suffit de
réappliquer les migrations après en avoir ajouté une nouvelle.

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
