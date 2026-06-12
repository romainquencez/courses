#!/usr/bin/env bash
# Envoie les assets buildés du frontend sur le serveur en FTP.
# Usage : FTP_HOST=… FTP_USER=… FTP_PASS=… FTP_DIR=/www/courses ./deploy-front.sh
set -euo pipefail

: "${FTP_HOST:?FTP_HOST manquant}"
: "${FTP_USER:?FTP_USER manquant}"
: "${FTP_PASS:?FTP_PASS manquant}"
: "${FTP_DIR:?FTP_DIR manquant (répertoire distant)}"

DIST="$(dirname "$0")/frontend/dist"

if [ ! -f "$DIST/index.html" ]; then
  echo "❌ $DIST/index.html introuvable : lancez d'abord « npm run build » dans frontend/" >&2
  exit 1
fi

command -v lftp >/dev/null || { echo "❌ lftp est requis (apt install lftp)" >&2; exit 1; }

echo "📤 Envoi de $DIST vers ftp://$FTP_HOST$FTP_DIR …"
lftp -u "$FTP_USER,$FTP_PASS" "$FTP_HOST" -e "
  set ftp:ssl-allow yes;
  mirror --reverse --delete --verbose '$DIST' '$FTP_DIR';
  bye
"
echo "✅ Déploiement terminé."
