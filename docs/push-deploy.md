# Déploiement des notifications push

## 1. Générer les clés VAPID (une seule fois)

    cd worker && node scripts/generate-vapid-keys.mjs

Notez les deux valeurs affichées.

## 2. Configurer le worker

- Ajouter dans `worker/wrangler.jsonc` un bloc `vars` :

      "vars": {
        "VAPID_PUBLIC_KEY": "<VAPID_PUBLIC_KEY>",
        "VAPID_SUBJECT": "mailto:votre-email@exemple.com"
      }

- Enregistrer la clé privée en secret :

      cd worker && npx wrangler secret put VAPID_PRIVATE_KEY
      # coller la valeur JSON VAPID_PRIVATE_KEY

## 3. Configurer le build front

Créer `frontend/.env` (ou variable de build) :

    VITE_VAPID_PUBLIC_KEY=<VAPID_PUBLIC_KEY>

## 4. Appliquer la migration D1 en production

    cd worker && npx wrangler d1 migrations apply courses --remote

## 5. Déployer

    cd frontend && npm run build
    cd ../worker && npm run deploy

## iOS

Le push ne fonctionne que si la PWA est **ajoutée à l'écran d'accueil** (Safari ≥ 16.4),
et l'utilisateur doit appuyer sur l'interrupteur 🔕 pour autoriser (geste utilisateur requis).
