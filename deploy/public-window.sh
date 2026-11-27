#!/usr/bin/env bash
# Keep published pages online during this first, cross-schema release and its rollback.
set -euo pipefail
umask 077
base=/srv/lengchuang-ai
mysql_container=xiaoshitanji-admin-mysql
reader=$base/config/standby.env
name=lc-public-standby
cmd=${1:-}
port=18756
route=routes-public-window.conf
if [[ -e $base/config/web-apps-live && $cmd != prepare ]]; then
  port=18757
  route=routes-app-window.conf
fi
sql() {
  docker exec -i "$mysql_container" sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --protocol=socket -uroot -NB "$@"' sh "$@"
}
verify() {
  local count=0 id current previous
  local ids
  ids=$(sql lengchuang_ai -e 'SELECT project_id FROM publications ORDER BY project_id' </dev/null)
  while IFS= read -r id; do
    [[ -n $id ]] || continue
    [[ $id =~ ^[a-zA-Z0-9_-]+$ ]]
    previous=$(curl --noproxy '*' -fsS --max-time 10 "http://127.0.0.1:$port/p/$id" | sha256sum)
    if [[ ${1:-} == compare ]]; then
      current=$(curl --noproxy '*' -fsS --max-time 10 "http://127.0.0.1:18753/p/$id" | sha256sum)
      [[ $current == "$previous" ]] || { echo 'Published renderers returned different documents.' >&2; return 1; }
    fi
    count=$((count+1))
  done <<<"$ids"
  local absent
  absent=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 4 ""http://127.0.0.1:$port/p/unpublished-standby-probe"")
  [[ $absent == 404 ]]
  echo "Standby verified for $count existing public links."
}

case "$cmd" in
  prepare)
    tag=${2:?previous verified web release required}
    [[ $tag =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]]
    docker image inspect "lengchuang-web:$tag" >/dev/null
    if [[ ! -f $reader ]]; then
      password=$(openssl rand -hex 32)
      sql <<SQL
CREATE USER 'lc_public_reader'@'%' IDENTIFIED BY '$password';
GRANT SELECT ON lengchuang_ai.publications TO 'lc_public_reader'@'%';
GRANT SELECT ON lengchuang_ai.versions TO 'lc_public_reader'@'%';
SQL
      printf 'DATABASE_URL=mysql://lc_public_reader:%s@127.0.0.1:13317/lengchuang_ai\n' "$password" >"$reader"
    fi
    if ! docker container inspect "$name" >/dev/null 2>&1; then
      docker run -d --name "$name" --restart unless-stopped --init --network host --read-only --user 1000:1000 \
        --cap-drop ALL --security-opt no-new-privileges --pids-limit 55 --memory 170m --memory-swap 170m --cpus .6 \
        --tmpfs /tmp:rw,nosuid,nodev,size=16m --tmpfs /app/.next/cache:rw,nosuid,nodev,size=12m,uid=1000,gid=1000 \
        --env-file "$reader" -e HOSTNAME=127.0.0.1 -e PORT=18756 -e LC_QUEUE_SINCE= -e DSH_LOCAL_BROKER= \
        "lengchuang-web:$tag" >/dev/null
    fi
    [[ $(docker inspect -f '{{.Config.Image}}' "$name") == "lengchuang-web:$tag" ]]
    for _ in {1..20}; do
      if curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:18756/ >/dev/null 2>&1; then break; fi
      sleep 1
    done
    verify compare
    ;;
  verify) verify compare ;;
  enter)
    exec 9>"$base/config/deploy.lock"; flock 9
    cd "$base/deploy"
    if [[ $port == 18757 ]]; then
      curl --noproxy '*' -fsS --max-time 3 http://127.0.0.1:18757/lc-app-frame-v1.js >/dev/null
      [[ -S $base/app-runtime/socket/executor.sock ]]
    fi
    verify
    previous=$(readlink routes.enabled)
    next=$(mktemp -d .window.XXXXXXXX)
    trap 'rmdir "$next"' EXIT
    ln -s "$route" "$next/routes.enabled"
    mv -Tf "$next/routes.enabled" routes.enabled
    if ! nginx -t || ! nginx -s reload; then
      ln -s "$previous" "$next/routes.enabled"; mv -Tf "$next/routes.enabled" routes.enabled
      exit 1
    fi
    echo 'Public links are served by the standby. Studio access is in maintenance.'
    ;;
  leave) exec bash "$base/deploy/activate.sh" publish ;;
  *) echo 'Usage: public-window.sh prepare <previous-web-tag> | verify | enter | leave' >&2; exit 2 ;;
esac
