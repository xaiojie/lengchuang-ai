#!/usr/bin/env bash
# Prepare the public app service independently of the studio. Its account can write only generated app data.
set -euo pipefail
umask 077
base=/srv/lengchuang-ai
tag=${1:?web release required}
[[ $tag =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]]
image=lengchuang-web:$tag
name=lc-public-apps-standby
env_file=$base/config/public-apps.env
[[ $(docker image inspect -f '{{index .Config.Labels "io.lengchuang.web-apps"}}' "$image") == v1 ]]
test -S "$base/app-runtime/socket/executor.sock"
if [[ ! -s $env_file ]]; then
  password=$(openssl rand -hex 32)
  pending=$(mktemp "$base/config/.public-apps.XXXXXX")
  trap 'rm -f "$pending"' EXIT
  printf 'DATABASE_URL=mysql://lc_app_public:%s@127.0.0.1:13317/lengchuang_ai\n' "$password" >"$pending"
  docker exec -i xiaoshitanji-admin-mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --protocol=socket -uroot' <<SQL
CREATE USER 'lc_app_public'@'%' IDENTIFIED BY '$password';
GRANT SELECT (id) ON lengchuang_ai.projects TO 'lc_app_public'@'%';
GRANT SELECT ON lengchuang_ai.publications TO 'lc_app_public'@'%';
GRANT SELECT (id,project_id,html) ON lengchuang_ai.versions TO 'lc_app_public'@'%';
GRANT SELECT ON lengchuang_ai.version_bundles TO 'lc_app_public'@'%';
GRANT SELECT, INSERT, UPDATE ON lengchuang_ai.app_write_locks TO 'lc_app_public'@'%';
GRANT SELECT, INSERT, UPDATE ON lengchuang_ai.app_states TO 'lc_app_public'@'%';
GRANT SELECT, INSERT, DELETE ON lengchuang_ai.app_requests TO 'lc_app_public'@'%';
SQL
  mv "$pending" "$env_file"
fi
if docker inspect "$name" >/dev/null 2>&1; then
  [[ $(docker inspect -f '{{.Config.Image}}' "$name") == "$image" ]] || {
    echo 'An existing standby uses a different release. Switch back to the live web service before replacing that standby.' >&2; exit 1; }
  docker start "$name" >/dev/null
else
  docker run -d --name "$name" --restart unless-stopped --init --network host --read-only --user 1000:1000     --cap-drop ALL --security-opt no-new-privileges --pids-limit 65 --memory 195m --memory-swap 195m --cpus .65     --log-opt max-size=3m --log-opt max-file=2 --tmpfs /tmp:rw,nosuid,nodev,size=16m     --tmpfs /app/.next/cache:rw,nosuid,nodev,size=12m,uid=1000,gid=1000     --env-file "$env_file" -v "$base/app-runtime/socket:/run/lc-app:ro" -e LC_APP_EXECUTOR_SOCKET=/run/lc-app/executor.sock     -e HOSTNAME=127.0.0.1 -e PORT=18757 -e LC_SITE_ORIGIN=https://lengchuang.papaclaoud.top "$image" >/dev/null
fi
for _ in {1..25}; do
  if curl --noproxy '*' -fs --max-time 2 http://127.0.0.1:18757/lc-app-frame-v1.js >/dev/null; then break; fi
  sleep 1
done
curl --noproxy '*' -fsS --max-time 3 http://127.0.0.1:18757/lc-app-frame-v1.js >/dev/null
# Exercise the publication lock with its actual least-privilege account and roll it back.
docker exec -i "$name" node --input-type=module - <<'JS'
import mysql from "mysql2/promise";
const db=await mysql.createConnection(process.env.DATABASE_URL);
try {
  await db.beginTransaction();
  await db.query("SELECT id FROM projects LIMIT 1 FOR SHARE");
  await db.query("SELECT p.project_id FROM publications p JOIN versions v ON v.id=p.version_id LEFT JOIN version_bundles b ON b.version_id=v.id LIMIT 1");
  await db.rollback();
} finally { await db.end(); }
JS
echo "Public app standby ready on loopback."
