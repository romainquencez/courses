# Prix par magasin sur les produits

**Date** : 2026-07-13
**Statut** : validé

## Objectif

Remplacer le prix unique d'un produit (`products.price_cents`) par des prix
multiples : un produit a 0, 1 ou plusieurs prix, chacun obligatoirement lié à
un magasin. Les données de prix existantes sont supprimées (pas de backfill).

## Décisions validées

- **Table de liaison `product_prices`** (produit × magasin), remplacement
  complet des prix d'un produit via `PATCH /products/:id` (atomique).
- **Gestion des prix dans les modals produit** : la modal « Modifier le
  produit » (page Produits) et la modal « Modifier l'article » (édition de
  liste) affichent une ligne par magasin avec un champ prix (vide = pas de
  prix pour ce magasin).
- **Sélecteur de magasin** sur la page d'édition de liste ET en mode
  courses : les prix des articles et le total se mettent à jour selon le
  magasin choisi. Choix **non persisté** (état local du composant, perdu au
  rechargement ; non partagé entre appareils). Par défaut aucun magasin
  n'est sélectionné → aucun prix ni total affiché.
- **Champ « Prix € » supprimé** du formulaire d'ajout rapide d'article.
- **Suppression des données existantes** : la colonne `products.price_cents`
  est supprimée sans reprise.
- **Fusion de produits** : les prix du produit source sont supprimés avec
  lui (cascade) ; ceux du produit cible sont conservés. Pas de fusion de
  prix. Si le PATCH fusionnant fournit aussi `prices`, ces prix remplacent
  ceux du produit cible.
- **Suppression d'un magasin** : ses prix disparaissent en cascade.

## Schéma — migration `0006_product_prices.sql`

```sql
CREATE TABLE product_prices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  price_cents INTEGER NOT NULL,
  UNIQUE (product_id, store_id)
);
CREATE INDEX product_prices_product_id_idx ON product_prices(product_id);

ALTER TABLE products DROP COLUMN price_cents;
```

`price_cents` : entier ≥ 0 (même borne que l'actuel schéma zod,
`max(100_000_000)`). La colonne `products.price_cents` n'étant ni indexée ni
contrainte, `DROP COLUMN` est supporté par SQLite/D1.

## API worker

### `GET /products`

Chaque produit porte `prices` (tableau, vide si aucun prix), plus de
`price_cents` plat :

```json
[{ "id": 1, "name": "Tomates", "section_id": 2, "section_name": "🍎 Fruits & Légumes",
   "list_count": 7, "prices": [{ "store_id": 3, "price_cents": 250 }] }]
```

Implémentation : requête d'agrégat actuelle inchangée + seconde requête sur
`product_prices`, fusion en JS. Tri des `prices` : `store_id`.

### `PATCH /products/:id`

Corps : `name?`, `section_id?`, `prices?` — `price_cents` plat n'est plus
accepté (le schéma zod devient strict : champ inconnu → 400, cohérent avec le
PATCH items existant).

`prices` = tableau complet `[{ store_id, price_cents }]` (peut être vide) :

- validation zod : `store_id` entier > 0, `price_cents` entier 0..100_000_000,
  refus des `store_id` dupliqués dans le tableau (400) ;
- remplacement atomique : `DELETE FROM product_prices WHERE product_id = ?`
  puis INSERT des nouvelles lignes, dans le même `db.batch` que la mise à
  jour du produit (et que la fusion le cas échéant, appliqué au produit
  cible) ;
- `store_id` inconnu : la violation de FK est interceptée → 400
  `{ "error": "Magasin inconnu" }` ;
- `prices` absent : les prix existants ne sont pas touchés.

Réponse : le produit mis à jour avec son tableau `prices`.

### `GET /lists/:id` (et resync WebSocket)

`ITEM_SELECT` ne remonte plus `p.price_cents`. Chaque article sérialisé
porte `prices: [{ store_id, price_cents }]` (prix du produit lié), récupérés
par une requête sur `product_prices` pour les `product_id` de la liste et
attachés en JS. Les autres champs sont inchangés.

### `POST /lists/:id/items`

N'accepte plus `price_cents` (schéma strict → 400 si présent).
`findOrCreateProduct` perd son paramètre `priceCents`. `section_id` reste
appliqué à la création du produit uniquement, comme aujourd'hui.

### Inchangé

`PATCH /items/:id` (quantity/checked), duplication de liste (copie de
`product_id`), notifications push et synchro temps réel, routes stores.

## Frontend

### Composant `StorePriceFields.vue` (nouveau)

Bloc de saisie des prix par magasin, utilisé par les deux modals produit :

- props : `stores` (tableau `{ id, name }`), `modelValue` (objet
  `{ [store_id]: string }` — valeur de champ en euros, `''` = pas de prix) ;
- une ligne par magasin : libellé + champ de saisie (mêmes conventions que
  `price.js` : saisie libre en euros, conversion par le parent au save) ;
- si aucun magasin n'existe, affiche « Créez des magasins pour saisir des
  prix. » ;
- émet `update:modelValue`.

Les parents construisent `modelValue` depuis `product.prices` avec
`centsToInput`, et au save convertissent avec `parsePriceToCents` en ignorant
les champs vides ou invalides (comme aujourd'hui), puis envoient
`prices: [{ store_id, price_cents }]`.

### `ProductsView`

- Ligne produit : le prix unique est remplacé par un badge « N prix »
  (masqué si 0).
- Modal : Nom / Rayon / bloc `StorePriceFields` (magasins via
  `api.stores.all()`, chargés à l'ouverture de la page).

### `ListEditView`

- Formulaire d'ajout rapide : champ « Prix € » supprimé (plus de
  `price_cents` envoyé au POST).
- Modal « Modifier l'article » : Nom / Rayon / Quantité / bloc
  `StorePriceFields` ; Enregistrer envoie `PATCH /products/:id`
  (name/section_id/prices) + `PATCH /items/:id` (quantity).
- Sélecteur de magasin (`<select>` : « — Magasin — » + magasins) affiché
  au-dessus de la liste, à côté du total. Aucun magasin sélectionné →
  aucun prix affiché, pas de total. Magasin choisi → chaque article affiche
  son prix pour ce magasin (rien si absent) et le total = somme de ces prix.

### `ShoppingView`

Même sélecteur de magasin (état local indépendant) ; le prix affiché sur
chaque ligne est celui du magasin choisi (rien sans sélection ou sans prix).

### `api.js` et `price.js`

Signatures d'`api.js` inchangées (`products.update` transporte `prices`,
`stores.all()` alimente les sélecteurs et les modals). `price.js` conserve
ses fonctions et gagne deux convertisseurs partagés par les deux modals :
`pricesToInputs(prices)` (tableau API → objet `{ store_id: saisie }`) et
`inputsToPrices(inputs)` (objet de saisies → tableau API, champs vides ou
invalides ignorés).

## Tests (worker)

- `PATCH /products/:id` avec `prices` : création, remplacement, vidage
  (`[]`), `store_id` inconnu → 400 « Magasin inconnu », `store_id` dupliqué
  → 400, `price_cents` plat → 400 (schéma strict), `prices` absent →
  prix inchangés.
- `GET /products` : forme `prices` (vide et non vide, tri par `store_id`).
- `GET /lists/:id` : articles avec `prices` du produit.
- `POST /lists/:id/items` avec `price_cents` → 400.
- Cascade : suppression d'un magasin supprime ses prix (visible via
  `GET /products`) ; fusion de produits — les prix du produit source
  disparaissent, ceux de la cible restent.
- Mise à jour des tests existants qui utilisaient `price_cents`
  (`products.test.js`, `api.test.js`, `sync.test.js`…).

## Hors périmètre

- Persistance du magasin choisi (en base ou localStorage).
- Fusion des prix lors d'une fusion de produits.
- Historique ou comparaison de prix entre magasins.
