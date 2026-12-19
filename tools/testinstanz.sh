#!/usr/bin/env bash
# Lokale Testinstanz: https://fmis-test.riedackerhof.localhost — nur auf dem Entwicklungsrechner, nie auf einem Server.
#
# Eigenes Compose-Projekt (fmis-test) mit eigener Datenbank, Testdaten (DEV_SEED) und Anmeldung per Testpasswort
# (POST /auth/password-login, meldet als INITIAL_ADMIN_EMAIL an). Kein Portal, kein Mailversand, keine echten Daten.
# Unabhängig von der gewöhnlichen lokalen Instanz und ihrer .env: gelesen wird nur .env.test.
#
#   tools/testinstanz.sh            starten (baut neu, legt .env.test beim ersten Mal an)
#   tools/testinstanz.sh stop       anhalten, Daten bleiben
#   tools/testinstanz.sh leeren     anhalten und Datenbank verwerfen (nächster Start legt die Testdaten neu an)
#
# Voraussetzung: lokaler Traefik mit Netz «webproxy» und Zertifikat für *.riedackerhof.localhost (~/git/dev-traefik-localhost).
# Das Testpasswort steht in .env.test (TEST_LOGIN_PASSWORD), die Datei ist von git ausgenommen (.env.*).
set -euo pipefail
cd "$(dirname "$0")/.."

ENVDATEI=.env.test
NAME=fmis-test.riedackerhof.localhost
compose() { docker compose -p fmis-test --env-file "$ENVDATEI" -f docker-compose.yml "$@"; }

if [ ! -f "$ENVDATEI" ]; then
  umask 077
  cat > "$ENVDATEI" <<EOF
# Erzeugt von tools/testinstanz.sh — nur für die lokale Testinstanz https://$NAME
ROUTER=fmis-test
DOMAIN=$NAME
PUBLIC_URL=https://$NAME
TRAEFIK_NETWORK=webproxy
TRAEFIK_ENTRYPOINT=websecure
TRAEFIK_TLS=true
TRAEFIK_APP_MIDDLEWARES=fmis-test-noop@docker
TRAEFIK_MIDDLEWARES=fmis-test-noop@docker
INITIAL_ADMIN_EMAIL=test@fmis-test.invalid
DEV_SEED=true
SSO_ENABLED=
SMTP_HOST=
SMTP_USER=
SMTP_PASSWORD=
JWT_SECRET=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 32)
TEST_LOGIN_PASSWORD=$(openssl rand -hex 12)
EOF
  echo "$ENVDATEI angelegt."
fi

# Nie etwas anderes als die lokale Adresse bedienen (Testpasswort und Testdaten gehören auf keinen Server).
grep -qx "DOMAIN=$NAME" "$ENVDATEI" || { echo "Abbruch: $ENVDATEI zeigt nicht auf $NAME" >&2; exit 1; }

# KI-Schnittstelle /mcp (docs/ki-schnittstelle.md): Hier kommt jede Anfrage über das Docker-Netz des lokalen Traefik
# (Traefik sieht die Bridge des Netzes, das Backend den Traefik-Container, beides 172.16.0.0/12), nicht aus dem
# Heimnetz. Ohne eigenen Eintrag in .env.test darum dieses Netz zulassen; nur auf diesem Rechner.
grep -q '^KI_NETZ=' "$ENVDATEI" || export KI_NETZ=172.16.0.0/12
grep -q '^KI_NETZE=' "$ENVDATEI" || export KI_NETZE=172.16.0.0/12,127.0.0.0/8,::1/128

case "${1:-start}" in
  start)
    FMIS_COMMIT="$(git rev-parse HEAD 2>/dev/null || true)" compose up -d --build
    echo "Testinstanz: https://$NAME (Anmeldung mit TEST_LOGIN_PASSWORD aus $ENVDATEI)"
    ;;
  stop)   compose stop ;;
  leeren) compose down -v ;;
  *) echo "Aufruf: $0 [start|stop|leeren]" >&2; exit 2 ;;
esac
