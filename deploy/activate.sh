#!/usr/bin/env bash
set -euo pipefail
base=/srv/lengchuang-ai
compose=$base/deploy/compose.yaml
current_script=$(cd "$(dirname "$0")" && pwd)
active=$base/config/releases.env
service=${1:-}
tag=${2:-}
# Compose must resolve these from the selected release file, including during rollback.
unset LC_WEB_RELEASE
cd "$base/deploy"
exec 9>"$base/config/deploy.lock"
flock 9
healthy() {
  local code
  code=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 3 "http://127.0.0.1:18753/" || :)
  [[ $code == 200 ]]
}
guard_apps() {
  [[ -e $base/config/web-apps-live ]] || return 0
  if [[ $(docker image inspect --format '{{index .Config.Labels "io.lengchuang.web-apps"}}' "$1") != v1 ]]; then
    echo 'Active projects use full-stack source. Select a release that preserves their code and API.' >&2
    return 1
  fi
}
guard_web() {
  local image=$1 contract
  guard_apps "$image" || return 1
  [[ -e $base/config/threads-live ]] || return 0
  contract=$(docker image inspect --format '{{index .Config.Labels "io.lengchuang.threads"}}' "$image" 2>/dev/null) || contract=
  if [[ $contract != mysql-v1 ]]; then
    echo 'The active MySQL data uses per-thread writes. To serve the read-only public window, run: bash /srv/lengchuang-ai/deploy/public-window.sh enter' >&2
    return 1
  fi
}
if [[ ${1:-} == publish && $# == 1 ]]; then
  if [[ -e $base/config/threads-live ]]; then
    guard_web "$(docker inspect --format '{{.Config.Image}}' lengchuang-ai-web-1)"
  fi
  healthy || { echo "Web backend is unavailable." >&2; exit 1; }
  previous=$(readlink routes.enabled)
  next=$(mktemp -d "$base/deploy/.route.XXXXXX")
  trap 'rmdir "$next"' EXIT
  ln -s routes-live.conf "$next/routes.enabled"
  mv -Tf "$next/routes.enabled" routes.enabled
  if ! nginx -t || ! nginx -s reload; then
    ln -s "$previous" "$next/routes.enabled"
    mv -Tf "$next/routes.enabled" routes.enabled
    exit 1
  fi
  site=lengchuang.papaclaoud.top
  for _ in {1..20}; do
    code=$(curl --noproxy '*' --resolve "$site:443:127.0.0.1" -s -o /dev/null -w '%{http_code}' \
      --max-time 3 "https://$site/workspace" || :)
    if [[ $code == 200 ]]; then echo "Published HTTPS routes. The studio is ready."; exit 0; fi
    sleep 1
  done
  if [[ $previous != routes-live.conf ]]; then
    ln -s "$previous" "$next/routes.enabled"
    mv -Tf "$next/routes.enabled" routes.enabled
    nginx -t && nginx -s reload
  fi
  echo "Public HTTPS studio did not become ready in the release window." >&2
  exit 1
fi
if [[ $# != 2 || $service != web || ! $tag =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]]; then
  echo "Usage: activate.sh web <built-release> | publish" >&2; exit 2
fi
image_name="lengchuang-web:${tag}"
docker image inspect "$image_name" >/dev/null
guard_web "$image_name"
bundle=$base/releases/$tag/deploy
if [[ -d $bundle && $current_script != "$bundle" ]]; then
  flock -u 9
  exec bash "$bundle/activate.sh" "$service" "$tag"
fi
if [[ $current_script != "$base/deploy" ]]; then rsync -a --exclude=routes.enabled "$current_script/" "$base/deploy/"; fi
umask 077
candidate=$(mktemp "$base/config/.releases.XXXXXX")
trap 'rm -f "$candidate"' EXIT
if [[ -f $active ]]; then cp "$active" "$candidate"
else echo 'LC_WEB_RELEASE=staged' > "$candidate"; fi
key=LC_WEB_RELEASE
if grep -q "^$key=" "$candidate"; then
  sed -i "s/^$key=.*/$key=$tag/" "$candidate"
else
  echo "$key=$tag" >> "$candidate"
fi
compose_up() {
  local chosen
  chosen=$(sed -n 's/^LC_WEB_RELEASE=//p' "$1")
  guard_web "lengchuang-web:$chosen" || return 1
  docker compose --env-file "$1" -f "$compose" up -d --no-deps --remove-orphans web
}
docker compose --env-file "$candidate" -f "$compose" config --quiet
if compose_up "$candidate"; then
  for _ in $(seq 1 35); do
    if healthy; then mv -f "$candidate" "$active"; echo "$service $tag ready."; exit 0; fi
    sleep 1
  done
fi
if [[ -f $active ]] && ! grep -Fqx "$key=staged" "$active"; then
  compose_up "$active"
fi
echo "The new $service did not pass its loopback health check." >&2
exit 1
