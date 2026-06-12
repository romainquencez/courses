# Courses — Design

Date : 2026-06-11

## Objectif

PWA mobile (iPhone/iOS uniquement) pour rédiger des listes de courses, les enregistrer,
et cocher les articles en magasin. Articles rangés par rayon. Duplication d'anciennes
listes. Mode « protégé » en magasin qui ne permet que de cocher/décocher.

## Décisions prises (valeurs par défaut, non précisées dans la demande)

- **Pas d'authentification** : application personnelle/familiale, l'API est ouverte
  sur le réseau où elle est déployée.
- **Rayons** : table dédiée, pré-remplie avec des rayons français classiques
  (Fruits & Légumes, Boulangerie, Boucherie, Poissonnerie, Crèmerie, Épicerie salée,
  Épicerie sucrée, Boissons, Surgelés, Hygiène & Beauté, Entretien, Autres),
  modifiable via l'API et un écran de gestion simple.
- **Migrations** : exécutées par le backend au démarrage (`CREATE TABLE IF NOT EXISTS` +
  seed des rayons si table vide). Simplifie le déploiement en production.
- **Déverrouillage du mode protégé** : appui long (1,5 s) sur le cadenas avec
  indicateur de progression — impossible à déclencher par un appui involontaire.

## Architecture

```
frontend/   Vue 3 + Vite + vite-plugin-pwa (PWA, design clair, iPhone only)
backend/    Fastify 5 + pg (API REST JSON sous /api)
postgres    PostgreSQL 17 (Docker)
```

- **Local** : `docker compose up` lance les 3 services (db, api, web en mode dev avec
  hot-reload, proxy Vite `/api` → api).
- **Production** : `backend/Dockerfile` produit l'image du backend.
  Le front est buildé (`npm run build`) et les assets de `frontend/dist/` sont
  envoyés sur le serveur en FTP. `VITE_API_URL` permet de pointer vers l'API en prod.

## Modèle de données

```sql
sections (id serial PK, name text UNIQUE, position int)
lists    (id serial PK, name text, created_at timestamptz)
items    (id serial PK, list_id FK ON DELETE CASCADE, section_id FK ON DELETE SET NULL,
          name text, quantity text DEFAULT '', checked bool DEFAULT false,
          position int, created_at timestamptz)
```

## API (préfixe /api)

| Méthode | Route | Rôle |
|---|---|---|
| GET | /sections | Liste des rayons |
| POST | /sections | Créer un rayon |
| PATCH | /sections/:id | Renommer / réordonner |
| DELETE | /sections/:id | Supprimer (items → rayon null) |
| GET | /lists | Listes avec compteurs (total / cochés) |
| POST | /lists | Créer une liste |
| GET | /lists/:id | Liste + items groupables par rayon |
| PATCH | /lists/:id | Renommer |
| DELETE | /lists/:id | Supprimer |
| POST | /lists/:id/duplicate | Copier la liste (items décochés) |
| POST | /lists/:id/items | Ajouter un article |
| PATCH | /items/:id | Modifier (nom, quantité, rayon, checked) |
| DELETE | /items/:id | Supprimer un article |

## Écrans (Vue Router)

1. **Accueil `/`** : listes existantes (nom, date, progression), créer, dupliquer,
   renommer, supprimer. Accès gestion des rayons.
2. **Édition `/lists/:id`** : ajout rapide d'articles (nom + quantité + rayon),
   articles groupés par rayon, modification/suppression.
3. **Courses `/lists/:id/courses`** : articles groupés par rayon, gros toggles.
   **Mode protégé actif par défaut à l'arrivée** : seul le cocher/décocher répond ;
   navigation, liens, boutons inertes. Déverrouillage par appui long sur le cadenas.
4. **Rayons `/sections`** : renommer, ajouter, supprimer, réordonner.

## Mode protégé (détail)

- Activé automatiquement en entrant sur l'écran Courses.
- Seuls les toggles d'articles restent interactifs ; tout le reste est inerte
  (overlay logique : les handlers vérifient l'état verrouillé).
- Cadenas en haut : appui long 1,5 s avec anneau de progression pour déverrouiller ;
  re-verrouillage par simple appui.
- `user-select: none`, `touch-action: manipulation`, pas de zoom, pas de navigation
  arrière par swipe gérable côté PWA standalone.

## Spécifique iOS / PWA

- `display: standalone`, `apple-mobile-web-app-capable`, status-bar translucide,
  `viewport-fit=cover` + safe-area insets, icône apple-touch-icon 180px,
  manifest + service worker (vite-plugin-pwa, autoUpdate).
- Design uniquement mobile portrait (max-width 480 px), pas de breakpoints
  tablette/desktop.

## Tests / vérification

- Tests d'API backend (node:test + fastify.inject) couvrant CRUD et duplication.
- Vérification manuelle : `docker compose up`, smoke tests HTTP sur l'API,
  build front sans erreur.
