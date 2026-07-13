# Entité Magasin et page de gestion des magasins

**Date** : 2026-07-13
**Statut** : validé

## Objectif

Introduire une notion de « magasin » : une entité qui possède uniquement un
libellé texte, avec une page de gestion permettant d'en ajouter, d'en modifier
et d'en supprimer, à l'image des pages Rayons et Produits.

## Décisions validées

- **Un magasin = un libellé texte**, rien d'autre (pas de position, pas de
  lien avec les listes ou les produits pour l'instant).
- **Tri alphabétique** insensible à la casse sur la page de gestion : pas de
  réordonnancement manuel.
- **Unicité du libellé** (normalisé `lower(trim(name))`) comme pour les
  produits : un doublon renvoie une erreur 409 « Ce magasin existe déjà ».
- **Suppression libre** : aucun objet ne référence les magasins, la
  suppression ne demande qu'une confirmation dans la modal.

## Schéma — migration `0005_stores.sql`

```sql
CREATE TABLE stores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX stores_name_norm_idx ON stores (lower(trim(name)));
```

## API worker — `worker/src/routes/stores.js`

Calquée sur `sections.js` (Hono + zod, `intId` de `helpers.js`), montée dans
`index.js`. Libellé : `z.string().trim().min(1).max(100)`.

- `GET /stores` : `[{ id, name }]`, tri `ORDER BY name COLLATE NOCASE, id`.
- `POST /stores` : corps `{ name }`. 201 avec `{ id, name }`. 409
  « Ce magasin existe déjà » si le nom normalisé existe (violation de
  l'index unique interceptée, ou vérification préalable).
- `PATCH /stores/:id` : corps `{ name }`. 404 « Magasin introuvable » si
  absent, 409 si le nouveau nom normalisé appartient à un autre magasin
  (pas de fusion : contrairement aux produits, rien ne référence un magasin).
- `DELETE /stores/:id` : 204, 404 si absent.

Comme pour les rayons : pas de notification push ni de synchro WebSocket.

## Frontend

### `StoresView.vue` (route `/magasins`)

Calquée sur `SectionsView.vue`, sans les boutons ↑/↓ ni la colonne position :

- en-tête avec bouton retour et titre « Magasins » ;
- carte listant les magasins (tri alphabétique renvoyé par l'API), chaque
  ligne est cliquable → modal « Modifier le magasin » ;
- modal d'édition : champ Nom, boutons Supprimer / Enregistrer ; la
  suppression bascule sur une confirmation en deux temps comme les rayons ;
- bouton « ＋ Nouveau magasin » dans la barre du bas → modal de création ;
- l'erreur 409 est affichée via `showToast` avec le message renvoyé par l'API.

### `main.js` et `HomeView`

- Route `{ path: '/magasins', component: StoresView }`.
- Bouton `btn-round` 🏬 (aria-label « Gérer les magasins ») sur l'accueil, à
  côté des boutons produits et rayons → `router.push('/magasins')`.

### `api.js`

```js
stores: {
  all: () => request('GET', '/stores'),
  create: (name) => request('POST', '/stores', { name }),
  update: (id, data) => request('PATCH', `/stores/${id}`, data),
  remove: (id) => request('DELETE', `/stores/${id}`)
}
```

## Tests (worker) — `worker/test/stores.test.js`

- `GET /stores` : liste vide puis triée alphabétiquement (casse mélangée).
- `POST /stores` : création, validation (nom vide → 400), doublon → 409
  (y compris avec casse/espaces différents).
- `PATCH /stores/:id` : renommage, 404, doublon → 409, renommage vers son
  propre nom (changement de casse) accepté.
- `DELETE /stores/:id` : 204 puis 404 sur le même id.

## Hors périmètre

- Rattachement des magasins aux listes, produits ou prix.
- Ordre manuel des magasins.
- Notifications push et synchro temps réel.
