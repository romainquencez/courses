# Notifications push (Web Push / PWA) — Design

**Date :** 2026-06-18

## Objectif

Envoyer une notification système (Web Push) aux appareils abonnés lorsqu'une liste
est modifiée — ajout, modification ou suppression d'un article — y compris quand
l'app est fermée ou en arrière-plan. Cible : PWA installée sur l'écran d'accueil iOS
(Safari ≥ 16.4) ainsi que les navigateurs supportant le Web Push.

Complète la notification in-app (toast via WebSocket) déjà livrée, qui ne fonctionne
que lorsque l'app est ouverte.

## Décisions de conception (validées)

- **Modèle d'abonnement : global.** Un seul interrupteur ; un appareil abonné reçoit
  les push de toutes les listes. (L'app n'a ni comptes utilisateurs ni appartenance
  aux listes ; les listes sont accessibles par leur ID.)
- **Événements : comme le toast.** Ajout, modification, suppression d'un article.
  PAS cocher/décocher.
- **App au premier plan : pousser quand même.** Le service worker affiche toujours
  la notification, même si une fenêtre de l'app est visible (fiabilité iOS, qui peut
  restreindre la livraison des push « silencieux »). Redondance toast + notif acceptée.
- **Émetteur exclu.** L'appareil qui fait la modification ne reçoit pas le push.
- **Chiffrement Web Push maison** (Web Crypto natif), sans dépendance npm.

## Architecture

### Identité d'appareil

- `deviceId` : UUID v4 persistant en `localStorage` (généré une fois par appareil),
  distinct du `clientId` par onglet existant.
- Transmis en en-tête `X-Device-Id` sur toutes les mutations (POST/PATCH/DELETE),
  comme l'est déjà `X-Client-Id`. Permet d'exclure l'appareil émetteur du fan-out push.

### Stockage (D1) — migration `0002_push_subscriptions.sql`

```sql
CREATE TABLE push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX push_subscriptions_device_id_idx ON push_subscriptions(device_id);
```

`endpoint` est l'URL unique fournie par le service de push du navigateur ; `p256dh` et
`auth` sont les clés de l'abonnement (base64url) nécessaires au chiffrement RFC 8291.

### Clés VAPID

- Paire ECDSA P-256 générée une fois.
- Clé **publique** (base64url, point non compressé) : embarquée au build front via
  `VITE_VAPID_PUBLIC_KEY`, utilisée comme `applicationServerKey` à l'abonnement.
- Clé **privée** : secret Cloudflare `VAPID_PRIVATE_KEY` (`wrangler secret put`).
- Sujet VAPID : `mailto:` configuré en variable d'env worker (`VAPID_SUBJECT`).

### Endpoints worker (`worker/src/routes/push.js`)

- `POST /api/push/subscribe` — corps : `{ subscription }` (objet `PushSubscription`
  sérialisé : `endpoint`, `keys.p256dh`, `keys.auth`). Lit `X-Device-Id`. Upsert par
  `endpoint` (remplace device_id/clés si l'endpoint existe déjà). Réponse `201`.
- `POST /api/push/unsubscribe` — corps : `{ endpoint }`. Supprime la ligne. Réponse `204`.
- `GET /api/push/public-key` — renvoie la clé publique VAPID (`{ key }`) pour permettre
  au front de récupérer la clé sans rebuild si besoin. (Le front utilise en priorité
  `VITE_VAPID_PUBLIC_KEY` embarqué ; cet endpoint est un filet de secours.)

### Module d'envoi (`worker/src/webpush.js`)

Fonctions pures, testables, basées sur Web Crypto :

- `buildVapidAuth(endpoint, { publicKey, privateKey, subject })` → en-tête
  `Authorization: vapid t=<JWT>, k=<publicKey>`. Le JWT (ES256) a pour `aud` l'origine
  de l'endpoint, `exp` ~12 h, `sub` le sujet.
- `encryptPayload(payloadBytes, { p256dh, auth })` → `{ body, headers }` avec le corps
  chiffré en `aes128gcm` (RFC 8291 : ECDH P-256 éphémère, HKDF, clé/nonce dérivés) et
  les en-têtes `Content-Encoding: aes128gcm`, `Content-Length`.
- `sendPush(subscription, payload, vapid)` → `fetch(endpoint, { method: 'POST', headers,
  body })` avec en plus `TTL` et `Urgency`. Renvoie le statut HTTP.

### Fan-out (`worker/src/routes/helpers.js`)

- `notifyPush(env, ctx, listId, detail, originatorDeviceId)` :
  1. Charge le nom de la liste (`SELECT name FROM lists WHERE id = ?`).
  2. Charge les abonnements `WHERE device_id != ?` (ou tous si `originatorDeviceId`
     est absent).
  3. Construit le payload `{ listId, listName, action, itemName }`.
  4. Pour chaque abonnement, `sendPush(...)` ; sur réponse `404`/`410`, supprime
     l'abonnement de D1 (auto-nettoyage).
  5. Tout cela enveloppé dans `ctx.waitUntil(...)` → non bloquant pour la réponse API.
- Best-effort : ne doit jamais faire échouer la mutation appelante.

Les routes items (POST add, PATCH update — hors `item_checked` —, DELETE) appellent
`notifyPush` en plus du `notifyList` WebSocket existant, en passant `c.executionCtx`
et `c.req.header('X-Device-Id')`.

### Service worker (front)

- `vite.config.js` : ajouter `workbox.importScripts: ['push-sw.js']`.
- `frontend/public/push-sw.js` :
  - `push` : parse `event.data.json()`, affiche
    `self.registration.showNotification(listName, { body, data: { listId }, icon, badge })`.
    Corps selon l'action : `🛒 {itemName} ajouté`, `✏️ {itemName} modifié`,
    `🗑️ {itemName} supprimé`. Toujours affichée (même app au premier plan).
  - `notificationclick` : ferme la notif, ouvre/focus `'/lists/' + listId + '/courses'`
    via `clients.matchAll` puis `clients.openWindow`.

### UI & permission (front)

- Composable `frontend/src/composables/usePush.js` :
  - `isSupported()` — `'serviceWorker' in navigator && 'PushManager' in window`.
  - `permission` — réactif (`Notification.permission`).
  - `enable()` — demande la permission (doit être appelée sur un geste utilisateur),
    récupère le `ServiceWorkerRegistration`, `pushManager.subscribe({ userVisibleOnly:
    true, applicationServerKey })`, POST `/api/push/subscribe`. Persiste l'état activé.
  - `disable()` — `subscription.unsubscribe()` + POST `/api/push/unsubscribe`.
  - Conversion base64url → `Uint8Array` pour `applicationServerKey`.
- `frontend/src/api.js` : nouveau `deviceId` persistant (localStorage) ajouté en
  en-tête `X-Device-Id` sur les mutations (à côté de `X-Client-Id`).
- UI : interrupteur « 🔔 Notifications » dans l'en-tête de `HomeView.vue`. États :
  non supporté (masqué ou désactivé avec libellé), activable, activé. Toasts d'erreur
  réutilisant `showToast`.

## Contraintes iOS (documentées dans le code / README)

- Push fonctionne **uniquement** si la PWA est ajoutée à l'écran d'accueil
  (`display: standalone`, déjà configuré) sous Safari ≥ 16.4.
- La permission doit être demandée depuis un **geste utilisateur** (clic sur
  l'interrupteur).
- Une notification visible doit être affichée pour **chaque** push reçu
  (`userVisibleOnly: true`).

## Tests

### Worker
- `webpush.js` : structure du JWT VAPID (header `{alg:ES256}`, claims `aud`/`exp`/`sub`,
  signature vérifiable avec la clé publique) ; `encryptPayload` produit un corps non
  vide et les bons en-têtes ; round-trip de déchiffrement si faisable avec les vecteurs.
- Endpoints `subscribe`/`unsubscribe` : upsert par endpoint, suppression.
- Fan-out `notifyPush` : exclut l'émetteur (`device_id`), n'est pas déclenché pour
  `item_checked`, supprime les abonnements sur `410` (fetch mocké), n'échoue jamais la
  mutation.

### Front
- Build (`npm run build`) réussit, `push-sw.js` présent dans `dist`.
- Vérification manuelle sur iPhone réel : PWA installée, activer les notifications,
  faire une modif depuis un autre appareil → notification système reçue ; clic →
  ouverture sur l'écran courses de la bonne liste ; aucune notif pour cocher/décocher ;
  l'appareil émetteur ne reçoit rien.

## Risques / points d'attention

- **Chiffrement Web Push maison (RFC 8291)** : principal risque. Couvert par tests
  unitaires ; à valider en bout de chaîne sur un vrai service de push lors de la
  vérification manuelle.
- **Pas de comptes utilisateurs** : le modèle global signifie que tout appareil abonné
  reçoit les push de toutes les listes — acceptable pour un usage familial.
- **Rotation des clés VAPID** : changer la clé invalide tous les abonnements existants
  (les appareils devront se réabonner). Hors périmètre.
- **Nettoyage** : seuls les abonnements renvoyant 404/410 sont purgés ; pas de TTL
  proactif (YAGNI).
