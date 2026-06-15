# Synchronisation temps réel des listes de courses

**Date** : 2026-06-15
**Statut** : validé, prêt pour planification

## Objectif

Quand deux utilisateurs A et B consultent la même liste en même temps, les
modifications de l'un apparaissent chez l'autre quasi instantanément, sans
rechargement manuel. Couvre l'écran « courses » (cocher/décocher) et l'écran
« édition » (ajout, modification, suppression d'articles, renommage de liste).

## Décisions de conception

- **Transport** : WebSocket via un Durable Object (plan Cloudflare Free, backend
  SQLite — gratuit).
- **Source de vérité** : D1 reste la source de vérité. Le Durable Object est un
  **pur relais pub/sub**, sans donnée métier persistée.
- **Stratégie d'application** : « signal + recharge ». Le DO diffuse un simple
  signal « la liste a changé » ; chaque client re-exécute `load()`
  (GET `/lists/:id`), réutilisant le code de chargement existant.

## Architecture

```
Client A ──PATCH /items/:id (X-Client-Id: A)──▶ Worker (route REST)
                                                  │ écrit dans D1
                                                  │ notifyList(env, listId, "A")
                                                  ▼
                                          ListHub(listId)  [Durable Object]
                                                  │ broadcast({clientId:"A"})
                                   ┌──────────────┴──────────────┐
                              WebSocket A                    WebSocket B
                              (ignore: id==A)           (load() → voit le changement)
```

- Une instance de `ListHub` par liste, adressée par `idFromName(String(listId))`.
- Les mutations continuent de passer par les routes REST **inchangées** ; on
  ajoute uniquement un appel `notifyList()` après une écriture réussie.

## Composants

| Fichier | Rôle |
|---|---|
| `worker/src/list-hub.js` *(nouveau)* | Le Durable Object. Upgrade WebSocket hibernable, méthode RPC `broadcast(payload)`, gestion de la fermeture. Aucune donnée métier. |
| `worker/src/index.js` | Route `GET /api/lists/:id/ws` qui forwarde la requête au stub du `ListHub`. Déclare l'export du DO. |
| `worker/src/routes/helpers.js` | Helper `notifyList(env, listId, clientId)` : best-effort, appelle `broadcast` sur le DO. |
| `worker/src/routes/items.js` | Appelle `notifyList()` après create / update / delete d'article. |
| `worker/src/routes/lists.js` | Appelle `notifyList()` après renommage de liste. |
| `worker/wrangler.jsonc` | Binding `durable_objects` + migration `new_sqlite_classes`. |
| `frontend/src/composables/useListSync.js` *(nouveau)* | Ouvre le WebSocket, reconnexion auto (backoff), appelle `onChange()` sur signal distant, ferme au démontage. |
| `frontend/src/api.js` | Ajoute l'en-tête `X-Client-Id` sur les requêtes mutantes ; expose le `clientId`. |
| `frontend/src/views/ShoppingView.vue` | Utilise `useListSync(listId, load)`. |
| `frontend/src/views/ListEditView.vue` | Utilise `useListSync(listId, load)`. |

## Anti-écho (éviter le scintillement)

Chaque onglet génère un `clientId` stable (`crypto.randomUUID()`, gardé en mémoire
de module). Les requêtes mutantes envoient `X-Client-Id`. Le Worker transmet cet
id au `broadcast`, et le DO le réémet dans le signal. **Un client ignore tout
signal portant son propre clientId** — il a déjà l'état à jour (mise à jour
optimiste ou réponse REST). Cela évite un re-fetch de sa propre action, donc tout
scintillement sur le toggle optimiste de l'écran courses.

## Reconnexion & robustesse

- WebSocket avec reconnexion automatique, backoff exponentiel plafonné (~5 s).
- À **chaque (ré)ouverture** du WebSocket, déclencher un `load()` pour rattraper
  les changements survenus pendant une éventuelle coupure (verrouillage écran,
  changement de réseau sur mobile/PWA).
- WebSocket fermé proprement au démontage de la vue (`onBeforeUnmount`).
- **Dégradation gracieuse** : si le WebSocket échoue ou est indisponible, l'appli
  fonctionne normalement (REST inchangé) ; seule la synchro live est perdue.
- Si un `load()` déclenché par un signal renvoie **404** (liste supprimée par
  l'autre utilisateur) → toast « Liste supprimée » + redirection vers l'accueil.
- Échec d'un `notifyList()` côté route → **ignoré silencieusement** (best-effort) ;
  ne bloque jamais et ne fait jamais échouer la réponse de la mutation.

## Gestion des erreurs

| Situation | Comportement |
|---|---|
| WebSocket indisponible / échoue | Appli pleinement fonctionnelle ; synchro live perdue, reconnexion en arrière-plan. |
| `load()` distant → 404 (liste supprimée) | Toast + retour accueil. |
| `notifyList()` échoue | Avalé (best-effort), mutation déjà persistée en D1. |
| Signal portant son propre clientId | Ignoré (anti-écho). |

## Tests

- **Durable Object** : deux clients WebSocket simulés ; un `broadcast` est bien
  reçu par les deux ; le filtrage par clientId est correct. Via `runInDurableObject`
  du pool vitest Workers existant.
- **Worker** : une route de mutation déclenche bien un `broadcast` sur le DO de la
  bonne liste, avec le bon clientId.
- **Frontend** : la logique de reconnexion du composable `useListSync` (la partie
  la plus risquée) — garder le composable petit et testable.

## Hors périmètre (v1)

- Mise à jour live de l'écran d'accueil (liste des listes + compteurs d'articles).
- Mise à jour live des rayons globaux (sections).
- Ces éléments restent corrects au rechargement de la page.
