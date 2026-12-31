#!/usr/bin/env bash
# Déploiement sur le serveur, depuis le clone Git (voir HOWTO.md).
set -euo pipefail

NAME=${MABOUTIQUE_NAME:-maboutique}
PROD=$HOME/$NAME-prod
STAGING=$HOME/$NAME-staging
CATALOG=$HOME/$NAME-catalogue
# « boutique » : vente en ligne ; « vitrine » : catalogue publié depuis le test, sans compte ni commande.
MODE_PROD=boutique

usage() { echo "Usage : ./deploy.sh init | staging [branche] | prod" >&2; exit 2; }
die() { echo "Erreur : $*" >&2; exit 1; }
step() { echo "==> $*"; }

update() {
  [ -z "$(git status --porcelain)" ] || die "le clone contient des modifications locales (git status)"
  git fetch --quiet --prune origin
  git rev-parse --quiet --verify "origin/$1" >/dev/null || die "branche « $1 » absente de GitHub"
  git checkout --quiet "$1"
  git merge --quiet --ff-only "origin/$1"
}

run_tests() {
  step "Tests"
  local log
  log=$(mktemp)
  if ! docker run --rm -v "$PWD":/src:ro node:22-alpine sh -c \
    'mkdir /tmp/app && cd /src && tar -cf - --exclude=.git --exclude=node_modules . | tar -xf - -C /tmp/app && cd /tmp/app && npm ci --silent && npm test' >"$log" 2>&1; then
    tail -n 40 "$log"
    rm -f "$log"
    die "tests en échec, rien n'a été déployé"
  fi
  rm -f "$log"
}

copy_files() {
  mkdir -p "$1/nginx"
  rsync -rlt --delete --chmod=D755,F644 src public "$1/"
  rsync -rlt --chmod=D755,F644 nginx/ "$1/nginx/"
  rsync -lt --chmod=F644 Dockerfile .dockerignore package.json package-lock.json docker-compose.yml "$1/"
}

# Arguments : dossier, port local à vérifier, puis options de « docker compose ».
start() {
  local dir=$1 port=$2
  shift 2
  (
    cd "$dir"
    docker compose "$@" up -d --build --wait
    docker compose "$@" restart web
  )
  curl -fs -o /dev/null --retry 10 --retry-delay 1 --retry-all-errors "http://127.0.0.1:$port/" \
    || die "le site ne répond pas (voir « docker compose logs » dans $dir)"
}

deploy_staging() {
  [ -f "$STAGING/.env" ] || die "lancer d'abord ./deploy.sh init"
  step "Déploiement staging ($(git log -1 --format='%h %s'))"
  copy_files "$STAGING"
  rsync -lt --chmod=F644 docker-compose.staging.yml "$STAGING/docker-compose.override.yml"
  start "$STAGING" 8080 -p "$NAME-staging"
  step "Staging à jour : https://staging.maboutique.example"
}

deploy_prod() {
  [ -f "$PROD/.env" ] || die "lancer d'abord ./deploy.sh init"
  step "Déploiement production ($(git log -1 --format='%h %s'))"
  copy_files "$PROD"
  local compose=docker-compose.prod.yml
  [ "$MODE_PROD" = boutique ] || compose=docker-compose.vitrine.yml
  rsync -lt --chmod=F644 "$compose" "$PROD/"
  start "$PROD" 80 -p "$NAME-prod" -f docker-compose.yml -f "$compose"
  step "Production à jour : https://www.maboutique.example"
}

# Crée ce qui manque sans jamais remplacer une clé, un .env ou un certificat existant.
prepare() {
  local dir=$1 project=$2 url=$3
  mkdir -p "$dir/secrets"
  chmod 700 "$dir/secrets"
  if [ ! -f "$dir/secrets/data_key" ]; then
    ! docker volume inspect "${project}_dbdata" >/dev/null 2>&1 \
      || die "une base existe déjà : restaurer $dir/secrets/data_key depuis votre sauvegarde"
    (umask 077; openssl rand -base64 32 >"$dir/secrets/data_key")
    chmod 400 "$dir/secrets/data_key"
    echo "Clé créée : $dir/secrets/data_key (à sauvegarder hors du serveur !)"
  fi
  if [ ! -f "$dir/.env" ]; then
    # Un .env copié dans le clone (non suivi par Git) sert de point de départ.
    local modele=.env.example
    [ ! -f .env ] || modele=.env
    (umask 077; sed "s#^BASE_URL=.*#BASE_URL=$url#" "$modele" >"$dir/.env")
    NEW_ENV+=("$dir/.env")
  fi
}

init() {
  local command
  for command in docker rsync openssl curl git; do
    command -v "$command" >/dev/null || die "commande « $command » absente"
  done
  docker compose version >/dev/null
  # Les conteneurs lisent les fichiers privés avec l'utilisateur 1000.
  [ "$(id -u)" = 1000 ] || die "lancer avec l'utilisateur 1000, sans sudo"

  NEW_ENV=()
  [ -d "$CATALOG" ] || mkdir -m 700 "$CATALOG"
  prepare "$PROD" "$NAME-prod" https://www.maboutique.example
  grep -q '^CATALOG_PATH=' "$PROD/.env" || printf '\nCATALOG_PATH=%s\n' "$CATALOG" >>"$PROD/.env"
  prepare "$STAGING" "$NAME-staging" https://staging.maboutique.example
  if ! grep -q '^LAN_IP=' "$STAGING/.env"; then
    local ip
    ip=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p')
    [ -z "$ip" ] || printf '\nLAN_IP=%s\n' "$ip" >>"$STAGING/.env"
  fi

  if [ ! -f "$STAGING/certs/staging.crt" ]; then
    mkdir -p -m 700 "$STAGING/certs"
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 365 \
      -subj /CN=staging.maboutique.example -addext subjectAltName=DNS:staging.maboutique.example \
      -keyout "$STAGING/certs/staging.key" -out "$STAGING/certs/staging.crt" 2>/dev/null
    chmod 644 "$STAGING/certs/staging.key"
    echo "Certificat staging auto-signé créé (le navigateur affichera un avertissement)."
  fi

  if [ ${#NEW_ENV[@]} -gt 0 ]; then
    echo "Renseignez (SMTP, ADMIN_EMAILS…) puis relancez ./deploy.sh init :"
    printf '  nano %s\n' "${NEW_ENV[@]}"
    return
  fi
  deploy_staging
  deploy_prod
}

main() {
  cd "$(dirname "$(readlink -f "$0")")"
  case "${1:-}" in
    init) init ;;
    staging|prod)
      if [ -z "${MABOUTIQUE_UPDATED:-}" ]; then
        local branch=master
        [ "$1" = prod ] || branch=${2:-$(git branch --show-current)}
        step "Mise à jour du code (branche $branch)"
        update "$branch"
        # Relance pour exécuter la version du script qui vient d'être récupérée.
        MABOUTIQUE_UPDATED=1 exec bash deploy.sh "$@"
      fi
      run_tests
      "deploy_$1"
      ;;
    *) usage ;;
  esac
}

main "$@"; exit
