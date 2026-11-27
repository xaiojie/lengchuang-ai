#!/usr/bin/env bash
# Use exactly the same Compose environment parsing and database as the web service.
set -euo pipefail
base=/srv/lengchuang-ai
tag=${1:?web image tag required}
task=${2:?choose snapshot, migrate or verify}
[[ $tag =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]]
image=lengchuang-web:$tag
[[ $(docker image inspect -f '{{index .Config.Labels "io.lengchuang.threads"}}' "$image") == mysql-v1 ]]
opts=(--rm --no-deps -T --entrypoint node)
case "$task" in
  snapshot) command=(web scripts/verify-migration-state.mjs) ;;
  migrate) command=(web scripts/migrate-mysql.mjs) ;;
  verify)
    manifest=${3:?provide the private pre-upgrade manifest}
    [[ -f $manifest ]]
    opts+=(-v "$manifest:/verified-schema.json:ro")
    command=(web scripts/verify-migration-state.mjs /verified-schema.json)
    ;;
  *) exit 2 ;;
esac
export LC_WEB_RELEASE="$tag"
exec docker compose --env-file "$base/config/releases.env" -f "$base/releases/$tag/deploy/compose.yaml" \
  run "${opts[@]}" "${command[@]}" </dev/null
