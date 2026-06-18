# Notification de modification de liste en mode courses

**Date :** 2026-06-18

## Objectif

Un utilisateur consultant une liste en **mode courses** (`ShoppingView`) reçoit une
notification (toast) lorsqu'un **autre** utilisateur modifie la liste :
ajout, modification ou suppression d'un article. Le fait de cocher/décocher un
article ne déclenche **aucune** notification (mais continue de déclencher la
resynchronisation existante).

La notification est **détaillée par action** et inclut le nom de l'article concerné.

## Périmètre

- **Inclus :** ajout, modification, suppression d'un article (`item`).
- **Exclus :** cocher/décocher un article (resync silencieux), renommage et
  suppression de liste (hors « un élément »), notifications dans la vue d'édition
  (`ListEditView`).

## Approche

Le **worker** est la source de vérité : il enrichit le signal de synchro diffusé
par le Durable Object `ListHub` avec l'action et le nom de l'article. Le **front**
lit ce signal et affiche le toast. (Alternative écartée : diffusion générique puis
diff ancienne/nouvelle liste côté front — fragile et lourd.)

## Conception détaillée

### 1. Worker — payload de broadcast enrichi

Le payload diffusé passe de :

```js
{ type: 'changed', clientId }
```

à :

```js
{ type: 'changed', clientId, action, itemName }
```

- `action` ∈ `'item_added'` | `'item_updated'` | `'item_deleted'` | `'item_checked'` | `null`
- `itemName` : nom de l'article (présent pour added/updated/deleted), sinon absent/`null`

Ajout de champs uniquement → **rétrocompatible** : un client ne lisant que `type`
et `clientId` continue de fonctionner.

`notifyList(env, listId, clientId, detail)` (helpers.js) gagne un 4ᵉ paramètre
`detail = { action, itemName }` (optionnel, défaut `{ action: null }`), inclus dans
le payload `broadcast`.

### 2. Worker — détermination de l'action par route

- **POST `/lists/:id/items`** (ajout) → `{ action: 'item_added', itemName: name }`
- **PATCH `/items/:id`** : distinction selon le corps de requête validé.
  - Si le corps contient **uniquement** `checked` (ni `name`, ni `quantity`, ni
    `section_id`) → `{ action: 'item_checked' }` (resync, pas de toast).
  - Sinon → `{ action: 'item_updated', itemName: row.name }` (nom après mise à jour).
- **DELETE `/items/:id`** → `{ action: 'item_deleted', itemName: item.name }`.
  Le `SELECT` actuel ne récupère que `list_id` ; il faut aussi sélectionner `name`.
- **PATCH/DELETE liste** → inchangé, `action: null` (hors périmètre).

### 3. Front — propagation du message

`useListSync(listId, onChange)` appelle aujourd'hui `onChange()`. On le fait
appeler `onChange(msg)` avec le message parsé. Le filtre anti-écho existant
(`msg.clientId !== clientId`) est conservé. Rétrocompatible : `ListEditView` passe
`load` en callback, `load(msg)` ignore simplement l'argument.

### 4. Front — affichage du toast (ShoppingView uniquement)

Dans `ShoppingView.vue`, le callback de sync déclenche `load()` puis, selon
`msg.action` :

- `item_added` → `🛒 {itemName} ajouté à la liste`
- `item_updated` → `✏️ {itemName} modifié`
- `item_deleted` → `🗑️ {itemName} supprimé`
- `item_checked` / `null` → resync silencieux, **pas de toast**

Le toast s'affiche que le mode courses soit verrouillé ou déverrouillé (on est « en
mode courses » dans les deux cas).

### 5. Toast en rafale

Comportement actuel conservé : un seul toast à la fois, le dernier écrase le
précédent (2,2 s). Aucune modification de `useToast`.

## Fichiers impactés

- `worker/src/routes/helpers.js` — `notifyList` gagne le paramètre `detail`.
- `worker/src/routes/items.js` — calcul de `action`/`itemName` pour POST/PATCH/DELETE ;
  ajout de `name` au `SELECT` du DELETE.
- `frontend/src/composables/useListSync.js` — `onChange(msg)` au lieu de `onChange()`.
- `frontend/src/views/ShoppingView.vue` — callback de sync qui mappe `action` → toast.
- `worker/test/sync.test.js` — couverture du payload enrichi et de la distinction
  cocher/décocher.

## Tests

Extension de `worker/test/sync.test.js` :

- Ajout d'article → broadcast `{ action: 'item_added', itemName }`.
- Modification (name/quantity/section) → `{ action: 'item_updated', itemName }`.
- Suppression → `{ action: 'item_deleted', itemName }`.
- PATCH avec `checked` seul → `{ action: 'item_checked' }`, sans `itemName`.

## Risques / points d'attention

- La distinction cocher/éditer repose sur l'hypothèse que l'UI envoie `checked`
  isolément (toggle) et `name`/`quantity`/`section_id` pour l'édition. Conforme au
  comportement actuel du front.
- Pas de gestion de rafale : plusieurs modifs rapprochées peuvent masquer des
  toasts (accepté).
