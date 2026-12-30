#!/usr/bin/env bash
# Vérification du serveur, à lancer après un redémarrage, une mise à jour ou un déploiement.
# Ne modifie rien. Code de sortie 1 si une vérification échoue.
set -u

DOMAIN=${DOMAIN:-maboutique.example}
NAME=${MABOUTIQUE_NAME:-maboutique}
STAGING=$HOME/$NAME-staging
OTHER_SITES=${OTHER_SITES:-autre-site}
DKIM_SELECTOR=${DKIM_SELECTOR:-selecteur-dkim}

failures=0
warnings=0
title() { printf '\n== %s\n' "$1"; }
ok() { printf '  OK     %s\n' "$1"; }
warn() { printf '  ALERTE %s\n' "$1"; warnings=$((warnings + 1)); }
fail() { printf '  ECHEC  %s\n' "$1"; failures=$((failures + 1)); }

http_code() { curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$@"; }
expect_http() { # libellé, puis arguments de curl
  local label=$1 code
  shift
  code=$(http_code "$@")
  case $code in
    2??|3??) ok "$label ($code)" ;;
    *) fail "$label (code $code)" ;;
  esac
}
# Résolveur DNS public en HTTPS : indépendant du DNS local.
dns() { curl -s --max-time 15 "https://dns.google/resolve?name=$1&type=$2"; }

title "Système"
[ -f /var/run/reboot-required ] && warn "redémarrage demandé par le système" || ok "pas de redémarrage en attente"
updates=$(apt list --upgradable 2>/dev/null | grep -c '/')
[ "$updates" -eq 0 ] && ok "paquets à jour" || warn "$updates paquet(s) à mettre à jour"
failed=$(systemctl --failed --no-legend --plain 2>/dev/null | awk '{print $1}' | tr '\n' ' ')
[ -z "$failed" ] && ok "aucun service système en échec" || warn "services en échec : $failed"
for service in docker fail2ban; do
  systemctl is-active --quiet "$service" && ok "service $service actif" || fail "service $service arrêté"
done
disk=$(df --output=pcent / | tail -n 1 | tr -dc '0-9')
[ "$disk" -lt 85 ] && ok "disque utilisé à $disk %" || warn "disque utilisé à $disk %"
memory=$(awk '/MemAvailable/ {print int($2 / 1024)}' /proc/meminfo)
[ "$memory" -gt 300 ] && ok "mémoire disponible : $memory Mo" || warn "mémoire disponible : $memory Mo"

title "Conteneurs"
for container in "$NAME"-{prod,staging}-{api,web}-1; do
  docker inspect "$container" >/dev/null 2>&1 || fail "$container absent"
done
while read -r container; do
  read -r state health policy < <(docker inspect -f \
    '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}} {{.HostConfig.RestartPolicy.Name}}' "$container")
  if [ "$state" != running ] || [ "$health" = unhealthy ]; then
    fail "${container} : $state $health"
  elif [ "$health" = starting ]; then
    warn "${container} : démarrage en cours, relancer dans une minute"
  elif [ "$policy" = no ]; then
    warn "${container} : ne redémarrera pas seul"
  else
    ok "$container"
  fi
done < <(docker ps -a --format '{{.Names}}' | sort)

title "Sites"
expect_http "production locale" "http://127.0.0.1:80/"
expect_http "production publique" "https://www.$DOMAIN/"
expect_http "catalogue public" "https://www.$DOMAIN/catalogue.html"
expect_http "staging local" "http://127.0.0.1:8080/"
lan_ip=$(sed -n 's/^LAN_IP=//p' "$STAGING/.env" 2>/dev/null)
expect_http "staging HTTPS (certificat vérifié)" \
  --resolve "staging.$DOMAIN:443:${lan_ip:-192.168.1.10}" "https://staging.$DOMAIN/"
for site in $OTHER_SITES; do
  expect_http "$site.$DOMAIN" "https://$site.$DOMAIN/"
done

title "Sécurité et e-mail"
if openssl x509 -checkend $((14 * 86400)) -noout -in "$STAGING/certs/staging.crt" >/dev/null 2>&1; then
  ok "certificat staging valable plus de 14 jours"
else
  fail "certificat staging absent ou expirant sous 14 jours"
fi
if echo | openssl s_client -connect "www.$DOMAIN:443" -servername "www.$DOMAIN" -tls1_1 -cipher 'ALL:@SECLEVEL=0' 2>&1 |
  grep -q 'alert protocol version'; then
  ok "TLS 1.1 refusé"
else
  warn "refus de TLS 1.1 non confirmé"
fi
dns "$DOMAIN" A | grep -q '"AD":true' && ok "DNSSEC validé" || fail "DNSSEC non validé"
dns "$DOMAIN" TXT | grep -q 'v=spf1' && ok "SPF publié" || fail "SPF absent"
dns "$DKIM_SELECTOR._domainkey.$DOMAIN" TXT | grep -q 'v=DKIM1' && ok "DKIM publié" || fail "DKIM absent"
dmarc=$(dns "_dmarc.$DOMAIN" TXT)
if echo "$dmarc" | grep -Eq 'p=(quarantine|reject)'; then
  ok "DMARC actif"
else
  warn "DMARC absent ou en simple observation (p=none)"
fi

printf '\nRésultat : %d échec(s), %d alerte(s).\n' "$failures" "$warnings"
[ "$failures" -eq 0 ]
