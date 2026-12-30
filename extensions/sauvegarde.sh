#!/usr/bin/env bash
# Sauvegarde des bases, des photos et du catalogue publié. À lancer sur le serveur.
# Les clés secrets/data_key se sauvegardent à part : sans elles, une base est illisible.
set -euo pipefail

NAME=@NOM@
DEST=${SAUVEGARDES:-$HOME/$NAME-sauvegardes}
JOURS=@JOURS@
DATE=$(date +%Y%m%d-%H%M%S)
umask 077
mkdir -p "$DEST"

for environnement in prod staging; do
  conteneur="$NAME-$environnement-api-1"
  [ "$(docker inspect -f '{{.State.Running}}' "$conteneur" 2>/dev/null)" = true ] || continue
  fichier="$DEST/$environnement-$DATE.tar.gz"
  # VACUUM INTO donne une copie cohérente même pendant que le site écrit.
  docker exec "$conteneur" sh -ec '
    rm -rf /tmp/copie && mkdir -p /tmp/copie
    node --disable-warning=ExperimentalWarning -e "
      const { DatabaseSync } = require(\"node:sqlite\");
      new DatabaseSync(process.env.DB_PATH).prepare(\"VACUUM INTO ?\").run(\"/tmp/copie/base.db\");
    "
    [ ! -d /data/uploads ] || cp -r /data/uploads /tmp/copie/
    tar -czf - -C /tmp/copie .
    rm -rf /tmp/copie
  ' >"$fichier.tmp"
  mv "$fichier.tmp" "$fichier"
  echo "Sauvegarde : $fichier"
done

catalogue="$HOME/$NAME-catalogue"
if [ -d "$catalogue" ]; then
  tar -czf "$DEST/catalogue-$DATE.tar.gz" -C "$catalogue" .
fi
find "$DEST" -name '*.tar.gz' -mtime +"$JOURS" -delete
