# Entité Produit et page de gestion des produits

**Date** : 2026-07-10
**Statut** : validé

## Objectif

Introduire une véritable entité « produit » en base de données et une page de
gestion listant tous les produits, triés du plus utilisé au moins utilisé.
Aujourd'hui, les produits n'existent qu'implicitement : chaque article d'une
liste porte son propre nom/rayon/prix, et la route `/products/popular` les
agrège par nom normalisé.

## Décisions validées

- **Vraie table `products`** : les articles des listes deviennent des
  références vers cette table (normalisation), pas une simple agrégation.
- **Le nom, le rayon et le prix vivent sur le produit** : modifier un produit
  se propage à toutes les listes par construction. La quantité, l'état coché
  et la position restent propres à chaque article.
- **Renommage depuis une liste = renommage global** : la modal « Modifier
  l'article » édite le produit (nom/rayon/prix) et l'article (quantité).
- **Pas de suppression de produit** depuis la page produits : édition
  seulement. Supprimer un article d'une liste ne supprime jamais le produit.
- **Fusion au renommage** : si le nouveau nom (normalisé) correspond à un
  produit existant, les articles sont rattachés au produit cible et le
  produit source est supprimé.

## Schéma — migration `0004_products.sql`

```sql
CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
  price_cents INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX products_name_norm_idx ON products (lower(trim(name)));
```

Backfill depuis les items existants, un produit par nom normalisé
(`lower(trim(name))`) :

- `name` : orthographe la plus récente (item au plus grand `id`) ;
- `section_id` : rayon non nul le plus fréquent ;
- `price_cents` : prix non nul le plus récent.

Puis normalisation de `items` :

- ajout de `product_id INTEGER NOT NULL REFERENCES products(id)`, peuplé par
  jointure sur le nom normalisé ;
- suppression des colonnes `name`, `section_id`, `price_cents` ;
- index `items_product_id_idx` sur `product_id`.

Un même produit peut apparaître plusieurs fois dans une même liste (pas de
contrainte d'unicité sur `(list_id, product_id)`), comme aujourd'hui.

## API worker

### `GET /products`

Tous les produits avec leur popularité :

```json
[{ "id": 1, "name": "Tomates", "section_id": 2, "section_name": "🍎 Fruits & Légumes",
   "price_cents": 250, "list_count": 7 }]
```

`list_count` = `count(DISTINCT list_id)` des items liés. Tri :
`list_count DESC, name ASC`. Les produits présents dans 0 liste (listes
supprimées) restent visibles en fin de liste.

Cette route **remplace** `GET /products/popular` (supprimée) ; l'accueil
prend les 30 premiers résultats.

### `PATCH /products/:id`

Corps : `name?`, `section_id?`, `price_cents?` (mêmes schémas zod que les
items actuels). Comportements :

- 404 si le produit n'existe pas ;
- si `name` normalisé correspond à un **autre** produit : fusion — les items
  du produit source sont rattachés au produit cible (`UPDATE items SET
  product_id`), le produit source est supprimé, les autres champs du PATCH
  sont appliqués au produit cible. Réponse : le produit cible ;
- sinon, mise à jour simple. Réponse : le produit mis à jour.

Les listes touchées par une fusion ou une édition ne déclenchent pas de
notification push ni de resync WebSocket ciblé (hors périmètre : l'édition de
produit est une opération de gestion, le rechargement des vues suffit).

### `POST /lists/:id/items`

Accepte soit `product_id`, soit `name` (+ `section_id`/`price_cents`
optionnels) :

- `product_id` fourni : 404 si inconnu, sinon création de l'item lié ;
- `name` fourni : find-or-create du produit par nom normalisé. `section_id`
  et `price_cents` ne sont appliqués **que si le produit est créé** ; un
  produit existant n'est pas modifié par un ajout.

`quantity` reste sur l'item. La réponse garde la forme actuelle d'un item
sérialisé (avec `name`, `section_id`, `price_cents` issus du produit).

### `PATCH /items/:id`

Ne gère plus que `quantity` et `checked`. Les champs produit passent par
`PATCH /products/:id`.

### `GET /lists/:id` et duplication

- `GET /lists/:id` : jointure `items → products → sections` ; la forme JSON
  des items est inchangée (`id`, `name`, `quantity`, `checked`, `position`,
  `price_cents`, `section_id`, `section_name`) — `ShoppingView` et la synchro
  WebSocket ne changent pas.
- `POST /lists/:id/duplicate` : copie `product_id` au lieu des champs
  dénormalisés.
- Les notifications (`notifyList`/`notifyPush`) qui citent le nom de
  l'article récupèrent le nom via jointure.

## Frontend

### `ProductsView.vue` (route `/produits`)

Calquée sur `SectionsView` : en-tête avec bouton retour, carte listant les
produits triés par `list_count` décroissant. Chaque ligne : nom, badge
« N liste(s) », prix éventuel. Clic → `SheetModal` « Modifier le produit »
avec champs Nom / Rayon (select) / Prix, boutons Annuler / Enregistrer. Pas
de suppression, pas d'ajout depuis cette page.

### `HomeView`

- Bouton `🏷️` (aria-label « Gérer les produits ») à côté des boutons
  notifications et rayons → `router.push('/produits')`.
- La modal « Nouvelle liste » consomme `GET /products` (30 premiers) et envoie
  `product_id` à la création des items.

### `ListEditView`

- Modal « Modifier l'article » : Enregistrer fait `PATCH /products/:id`
  (nom/rayon/prix) + `PATCH /items/:id` (quantité), puis recharge.
- Formulaire d'ajout inchangé visuellement (envoie `name` +
  `section_id`/`price_cents`, sémantique find-or-create côté serveur).
- Supprimer un article : inchangé (l'item seul).

### `api.js`

```js
products: {
  all: () => request('GET', '/products'),
  update: (id, data) => request('PATCH', `/products/${id}`, data)
}
```

## Tests (worker)

- Migration appliquée par `test/apply-migrations.js` (existant).
- Nouveaux tests : `GET /products` (tri, list_count, produit orphelin),
  `PATCH /products/:id` (édition simple, fusion, 404), find-or-create sur
  `POST /lists/:id/items` (avec `name` nouveau, `name` existant,
  `product_id`).
- Mise à jour des tests existants impactés (création/édition d'items,
  duplication, `/products/popular` supprimée).

## Hors périmètre

- Notion d'archive de listes.
- Suppression ou création manuelle de produits depuis la page produits.
- Notifications push lors de l'édition/fusion de produits.
