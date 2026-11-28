#!/usr/bin/env bash
set -euo pipefail
base=/srv/lengchuang-ai
compose=$base/deploy/compose.yaml
current_script=$(cd "$(dirname "$0")" && pwd)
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
guard_runner() {
  local contract
  guard_apps "$1" || return 1
  contract=$(docker image inspect --format '{{index .Config.Labels "io.lengchuang.isolation"}}' "$1" 2>/dev/null) || contract=
  if [[ $contract != unix-v1 && $contract != vm-v1 ]]; then
    echo 'This runner lacks per-runtime container isolation. Keep the read-only public window until a verified isolated release is available.' >&2
    return 1
  fi
}
guard_apps() {
  [[ -e $base/config/web-apps-live ]] || return 0
  if [[ $(docker image inspect --format '{{index .Config.Labels "io.lengchuang.web-apps"}}' "$1") != v1 ]]; then
    echo 'Active projects use full-stack source. Select a release that preserves their code and API.' >&2
    return 1
  fi
}
if [[ ${1:-} == publish && $# == 1 ]]; then
  guard_runner "$(docker inspect --format '{{.Config.Image}}' lengchuang-ai-runner-1)"
  if [[ -e $base/config/threads-live ]]; then
    guard_web "$(docker inspect --format '{{.Config.Image}}' lengchuang-ai-web-1)"
  fi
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
  # Nginx acknowledges reload before its new workers begin serving requests.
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
if [[ $# != 2 || ! $service =~ ^(runner|runner-vm|web)$ || ! $tag =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]]; then
  echo "Usage: activate.sh {web|runner|runner-vm} <built-release> | publish" >&2; exit 2
fi
# runner-vm uses a distinct image name but the same runner compose service
image_name="lengchuang-${service}:${tag}"
docker image inspect "$image_name" >/dev/null
if [[ $service == web ]]; then guard_web "lengchuang-web:$tag"
else guard_runner "$image_name"; fi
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
else echo -e 'LC_WEB_RELEASE=staged\nLC_RUNNER_RELEASE=staged\nLC_RUNNER_IMAGE=lengchuang-runner' > "$candidate"; fi
if [[ $service == runner || $service == runner-vm ]]; then key=LC_RUNNER_RELEASE; else key=LC_WEB_RELEASE; fi
# For runner-vm, record which image prefix to use in the compose env file.
runner_image_prefix="lengchuang-runner"
if [[ $service == runner-vm ]]; then runner_image_prefix="lengchuang-runner-vm"; fi
sed -i "s/^$key=.*/$key=$tag/" "$candidate"
if [[ $service == runner || $service == runner-vm ]]; then
  if grep -q '^LC_RUNNER_IMAGE=' "$candidate"; then
    sed -i "s|^LC_RUNNER_IMAGE=.*|LC_RUNNER_IMAGE=$runner_image_prefix|" "$candidate"
  else
    echo "LC_RUNNER_IMAGE=$runner_image_prefix" >> "$candidate"
  fi
fi
compose_up() {
  local chosen runner_prefix
  if [[ $service == web ]]; then
    chosen=$(sed -n 's/^LC_WEB_RELEASE=//p' "$1")
    guard_web "lengchuang-web:$chosen" || return 1
  else
    chosen=$(sed -n 's/^LC_RUNNER_RELEASE=//p' "$1")
    runner_prefix=$(sed -n 's/^LC_RUNNER_IMAGE=//p' "$1")
    runner_prefix=${runner_prefix:-lengchuang-runner}
    guard_runner "$runner_prefix:$chosen" || return 1
  fi
  # runner-vm units still run under the "runner" compose service name
  local compose_svc=$service
  if [[ $compose_svc == runner-vm ]]; then compose_svc=runner; fi
  docker compose --env-file "$1" -f "$compose" up -d --no-deps "$compose_svc"
}
docker compose --env-file "$candidate" -f "$compose" config --quiet
if [[ $service == runner || $service == runner-vm ]]; then bash "$base/deploy/configure-units.sh" "$tag"; fi
if compose_up "$candidate"; then
  healthy_svc=$service
  if [[ $healthy_svc == runner-vm ]]; then healthy_svc=runner; fi
  for _ in $(seq 1 35); do
    if healthy "$healthy_svc"; then mv -f "$candidate" "$active"; echo "$service $tag ready."; exit 0; fi
    sleep 1
  done
fi
if [[ -f $active ]] && ! grep -Fqx "$key=staged" "$active"; then
  if [[ $service == runner || $service == runner-vm ]]; then
    previous=$(sed -n 's/^LC_RUNNER_RELEASE=//p' "$active")
    if bash "$base/deploy/configure-units.sh" "$previous"; then compose_up "$active"; fi
  else compose_up "$active"; fi
fi
echo "The new $service did not pass its loopback health check." >&2
exit 1
