# Courses 🧺

PWA de listes de courses optimisée iPhone : rédigez vos listes, rangez les articles
par rayon, dupliquez une ancienne liste, et cochez en magasin grâce au **mode protégé**
qui bloque toute action autre que cocher/décocher.

## Stack

- **Frontend** : Vue 3 + Vite + vite-plugin-pwa (`frontend/`)
- **Backend** : Fastify 5 + PostgreSQL (`backend/`, API REST sous `/api`)
- **Base de données** : PostgreSQL 17

## Lancer en local (Docker)

```bash
docker compose up
```

- App : http://localhost:5173
- API : http://localhost:3000/api/health

Les trois services (db, api, web) tournent en mode dev avec hot-reload.
Les migrations et le seed des rayons par défaut s'exécutent automatiquement
au démarrage du backend.

### Tests backend

```bash
docker compose up -d db api
docker compose exec api npm test
```

## Production

### Backend : image Docker

```bash
docker build -t courses-api ./backend
docker run -d \
  -e DATABASE_URL=postgres://user:password@host:5432/courses \
  -p 3000:3000 \
  courses-api
```

Le backend exécute ses migrations au démarrage : il suffit que la base existe.

### Frontend : build + envoi FTP

```bash
cd frontend
VITE_API_URL=https://api.mondomaine.fr npm run build   # assets dans dist/
```

`VITE_API_URL` est l'URL publique de l'API (laisser vide si l'API est servie
sur le même domaine sous `/api`).

Envoi des assets sur le serveur (script fourni, nécessite `lftp`) :

```bash
FTP_HOST=ftp.mondomaine.fr FTP_USER=moncompte FTP_PASS=secret \
FTP_DIR=/www/courses ./deploy-front.sh
```

⚠️ Le serveur web doit rediriger toutes les routes vers `index.html`
(SPA fallback), par exemple avec un `.htaccess` :

```apache
RewriteEngine On
RewriteCond %{REQUEST_FILENAME} !-f
RewriteRule ^ index.html [L]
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
