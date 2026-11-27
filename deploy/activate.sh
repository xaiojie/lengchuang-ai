#!/usr/bin/env bash
set -euo pipefail
base=/srv/lengchuang-ai
compose=$base/deploy/compose.yaml
active=$base/config/releases.env
cd "$base/deploy"
exec 9>"$base/config/deploy.lock"
flock 9
healthy() {
  local service=$1 code url expected
  if [[ $service == runner ]]; then url=http://127.0.0.1:18664/; expected=404
  else url=http://127.0.0.1:18753/; expected=200; fi
  code=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 3 "$url" || :)
  [[ $code == "$expected" ]]
}
if [[ ${1:-} == publish && $# == 1 ]]; then
  healthy runner && healthy web || { echo "A backend is unavailable." >&2; exit 1; }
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
  echo "Published HTTPS routes."
  exit 0
fi
service=${1:-}
tag=${2:-}
if [[ $# != 2 || ! $service =~ ^(runner|web)$ || ! $tag =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]]; then
  echo "Usage: activate.sh {web|runner} <built-release> | publish" >&2; exit 2
fi
docker image inspect "lengchuang-$service:$tag" >/dev/null
umask 077
candidate=$(mktemp "$base/config/.releases.XXXXXX")
trap 'rm -f "$candidate"' EXIT
if [[ -f $active ]]; then cp "$active" "$candidate"
else echo -e 'LC_WEB_RELEASE=staged\nLC_RUNNER_RELEASE=staged' > "$candidate"; fi
if [[ $service == runner ]]; then key=LC_RUNNER_RELEASE; else key=LC_WEB_RELEASE; fi
sed -i "s/^$key=.*/$key=$tag/" "$candidate"
compose_up() { docker compose --env-file "$1" -f "$compose" up -d --no-deps "$service"; }
docker compose --env-file "$candidate" -f "$compose" config --quiet
if compose_up "$candidate"; then
  for _ in $(seq 1 35); do
    if healthy "$service"; then mv -f "$candidate" "$active"; echo "$service $tag ready."; exit 0; fi
    sleep 1
  done
fi
if [[ -f $active ]] && ! grep -Fqx "$key=staged" "$active"; then compose_up "$active"; fi
echo "The new $service did not pass its loopback health check." >&2
exit 1
