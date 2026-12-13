# Dünnes Image über postgis/postgis:16-3.6 (docker-compose.yml, Dienst postgres).
# - apt-get upgrade nur aus den Debian-Quellen: Sicherheits-Updates (OpenSSL, glibc, Kerberos, MariaDB-Client …)
#   beim Bauen nachziehen. Die PGDG-Quelle bleibt dabei aussen vor, sonst kämen PostGIS 3.7, libpq 19 usw. mit:
#   PostgreSQL- und PostGIS-Version bleiben die des Basis-Images.
# - setpriv statt gosu: gosu ist ein Go-Programm mit alter Go-Standardbibliothek, die der Lückenscan als kritisch
#   und hoch meldet. Der Ersatz versteht denselben Aufruf «gosu BENUTZER[:GRUPPE] BEFEHL …» von docker-entrypoint.sh.
#   Das alte gosu wird gelöscht, der Ersatz liegt unter /usr/local/sbin (in PATH vor /usr/local/bin): ein Ersatz am
#   selben Ort liesse den Scanner weiter das gosu der Basis-Schicht melden.
FROM postgis/postgis:16-3.6
RUN set -eux; \
    mkdir /tmp/pgdg; \
    mv /etc/apt/sources.list.d/pgdg.list /tmp/pgdg/; \
    apt-get update; \
    apt-get upgrade -y; \
    mv /tmp/pgdg/pgdg.list /etc/apt/sources.list.d/; \
    rmdir /tmp/pgdg; \
    rm -rf /var/lib/apt/lists/*; \
    rm /usr/local/bin/gosu; \
    mkdir -p /usr/local/sbin; \
    printf '%s\n' '#!/bin/sh' \
      '# gosu-Ersatz (docker/postgres/Dockerfile): gosu BENUTZER[:GRUPPE] BEFEHL [ARG …]' \
      'set -e' \
      'u="${1%%:*}"; g="${1#*:}"; [ "$g" != "$1" ] || g="$u"; shift' \
      'HOME="$(getent passwd "$u" | cut -d: -f6)"; export HOME' \
      'exec setpriv --reuid="$u" --regid="$g" --init-groups -- "$@"' \
      > /usr/local/sbin/gosu; \
    chmod 755 /usr/local/sbin/gosu; \
    [ "$(command -v gosu)" = /usr/local/sbin/gosu ]; \
    gosu postgres true
