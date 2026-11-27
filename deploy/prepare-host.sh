#!/usr/bin/env bash
set -euo pipefail
base=/srv/lengchuang-ai
site=lengchuang.papaclaoud.top
conf=/etc/nginx/conf.d/$site.conf
webroot=/var/www/letsencrypt
cd "$base/deploy"
install -d -m 750 "$base"
install -d -m 700 "$base/config" "$base/releases"
install -d -m 700 -o 1000 -g 1000 "$base/harness-data"
install -d -m 755 "$webroot/.well-known/acme-challenge"
if [[ -f $conf ]] && ! grep -Fqx '# Managed by lengchuang-ai.' "$conf"; then
  echo "The domain already has an unmanaged Nginx configuration." >&2
  exit 1
fi
# A failed configuration test restores the previous file before returning.
install_site() {
  local input=$1 backup pending
  backup=$(mktemp)
  pending=$(mktemp /etc/nginx/conf.d/.lengchuang.XXXXXX)
  if [[ -f $conf ]]; then cp -p "$conf" "$backup"; fi
  install -m 644 "$input" "$pending"
  mv -f "$pending" "$conf"
  if ! nginx -t || ! nginx -s reload; then
    if [[ -s $backup ]]; then cp -p "$backup" "$conf"; else rm -f "$conf"; fi
    rm -f "$backup"
    return 1
  fi
  rm -f "$backup"
}
if [[ ! -e $conf ]]; then
  bootstrap=$(mktemp)
  cat > "$bootstrap" <<'NGINX'
# Managed by lengchuang-ai.
server {
    listen 80;
    listen [::]:80;
    server_name lengchuang.papaclaoud.top;
    location ^~ /.well-known/acme-challenge/ { root /var/www/letsencrypt; try_files $uri =404; }
    location / { return 503; }
}
NGINX
  install_site "$bootstrap"
  rm -f "$bootstrap"
fi
if [[ ! -s /etc/letsencrypt/live/$site/fullchain.pem ]]; then
  docker run --rm -v /etc/letsencrypt:/etc/letsencrypt -v "$webroot:$webroot" certbot/certbot:latest \
    certonly --non-interactive --agree-tos --webroot -w "$webroot" --cert-name "$site" -d "$site"
fi
if [[ ! -e routes.enabled ]]; then ln -s routes-staging.conf routes.enabled; fi
if ! cmp -s nginx.conf "$conf"; then install_site nginx.conf; else nginx -t; fi
openssl x509 -in "/etc/letsencrypt/live/$site/fullchain.pem" -noout -subject -dates
