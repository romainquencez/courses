# Produits populaires à la création d'une liste

## Objectif

Sur la modale « Nouvelle liste » (`HomeView`), proposer à l'utilisateur la liste
des produits les plus présents dans ses listes existantes, triés du plus présent
au moins présent. Un clic sur un produit l'ajoute (le met de côté) à la liste en
cours de création ; il sera créé comme article au moment de la validation.

## Comportement

- À l'ouverture de la modale « Nouvelle liste », on charge les produits populaires.
- Ils sont affichés sous le champ « Nom de la liste » sous forme de **puces
  cliquables** (chips), triées du plus présent au moins présent.
- Un clic sur une puce la **sélectionne/désélectionne** (état visuel coché). Les
  produits sélectionnés sont mis de côté localement (pas d'appel réseau au clic).
- Au clic sur **« Créer »** : on crée la liste, puis on ajoute **séquentiellement**
  chaque produit sélectionné comme article (avec son `section_id`), puis on navigue
  vers l'écran d'édition.
- Si aucun produit populaire n'existe (première utilisation), la section est masquée.

## Backend

Nouvel endpoint **`GET /api/products/popular`** (ajouté à `worker/src/routes/lists.js`).

Réponse :
```json
[{ "name": "Lait", "section_id": 5, "list_count": 7 }, ...]
```

Règles :
- Regroupement **insensible à la casse et aux espaces** : `lower(trim(name))`, pour
  ne pas dédoubler « Lait » / « lait » / « Lait ».
- `list_count` = nombre de **listes distinctes** contenant le produit
  (`count(DISTINCT list_id)`).
- `name` = orthographe représentative : la plus récente (`ORDER BY id DESC LIMIT 1`).
- `section_id` = rayon le plus fréquent pour ce produit (le `section_id` non-null le
  plus courant ; `null` si le produit n'a jamais de rayon).
- Tri par `list_count` décroissant, puis `name` ; **limité à 30** résultats.

Esquisse SQL :
```sql
SELECT
  (SELECT i2.name FROM items i2
     WHERE lower(trim(i2.name)) = g.norm
     ORDER BY i2.id DESC LIMIT 1) AS name,
  (SELECT i3.section_id FROM items i3
     WHERE lower(trim(i3.name)) = g.norm AND i3.section_id IS NOT NULL
     GROUP BY i3.section_id ORDER BY count(*) DESC LIMIT 1) AS section_id,
  g.list_count
FROM (
  SELECT lower(trim(name)) AS norm, count(DISTINCT list_id) AS list_count
  FROM items
  GROUP BY norm
) g
ORDER BY g.list_count DESC, name
LIMIT 30;
```

## Frontend

- `api.js` : ajout de `api.products = { popular: () => request('GET', '/products/popular') }`.
- `HomeView.vue` :
  - État local : `popular` (liste chargée), `selectedProducts` (Set ou tableau des
    produits mis de côté).
  - `openCreate()` charge les produits populaires (en plus de réinitialiser le nom).
  - Rendu des puces avec état sélectionné, toggle au clic.
  - `create()` : après `api.lists.create`, boucle `for ... of` (séquentielle) sur les
    produits sélectionnés → `api.items.create(list.id, { name, section_id })`, puis
    navigation.
  - Réinitialiser `selectedProducts` à la fermeture/ouverture.

## Hors périmètre

- Pas de recherche/filtre dans les suggestions.
- Pas de quantités pré-remplies (ajout sans quantité).
- Pas de bulk-endpoint : réutilisation de `POST /lists/:id/items`.

## Tests

- Worker (`worker/test/api.test.js` ou nouveau bloc) : `GET /products/popular`
  - tri du plus présent au moins présent ;
  - regroupement insensible à la casse (« Lait »/« lait » comptés ensemble) ;
  - comptage par listes distinctes (deux fois le même produit dans une liste = 1) ;
  - limite à 30.
