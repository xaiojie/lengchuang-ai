#!/usr/bin/env bash
# Run on sub2api-US after draining writes. All data stays in root-only directories.
set -euo pipefail
umask 077
base=/srv/lengchuang-ai
source_db=lengchuang_ai
mysql_container=xiaoshitanji-admin-mysql
db_name=$(docker exec lengchuang-ai-web-1 node -p 'new URL(process.env.DATABASE_URL).pathname.slice(1)')
[[ $db_name == "$source_db" ]]
snapshot=$(mktemp -d "$base/migration-backups/multiuser-XXXXXXXX")
suffix=$(basename "$snapshot" | tr -cd 'a-zA-Z0-9')
rehearsal_db=lc_restore_${suffix}
sql() {
  docker exec -i "$mysql_container" sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --protocol=socket -uroot -NB "$@"' sh "$@"
}
dump() {
  docker exec "$mysql_container" sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysqldump --protocol=socket -uroot --single-transaction --quick --skip-comments --hex-blob --no-tablespaces --set-gtid-purged=OFF --order-by-primary --skip-add-locks --skip-add-drop-table "$1"' sh "$1"
}

dump "$source_db" | gzip -n >"$snapshot/platform.sql.gz"
# CREATE without IF NOT EXISTS makes reusing or modifying another database impossible.
sql <<<"CREATE DATABASE \`$rehearsal_db\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;"
gzip -dc "$snapshot/platform.sql.gz" | sql "$rehearsal_db"
digest_dump() {
  # MySQL can spell the same column collation with its redundant character
  # set after a restore. Canonicalize only DDL column definitions, never rows.
  LC_ALL=C sed -E '/^  `[[:alnum:]_]+` /s/ CHARACTER SET utf8mb4 COLLATE utf8mb4_/ COLLATE utf8mb4_/' | sha256sum
}
original=$(gzip -dc "$snapshot/platform.sql.gz" | digest_dump)
restored=$(dump "$rehearsal_db" | digest_dump)
[[ $original == "$restored" ]]
sql "$rehearsal_db" -e 'SELECT COUNT(*) FROM projects; SELECT COUNT(*) FROM publications;' </dev/null >"$snapshot/verified-counts"
# Store the archive and verify each restored entry with its original metadata and bytes.
# Runtime disk images are copied sparsely, after running units have been quiesced.
paths=(config/web.env config/runner.env config/releases.env harness-data)
if [[ -f "$base/config/units.json" ]]; then
  if mount | grep -Fq " $base/unit-store/mounted/"; then
    echo 'Drain and release mounted production units before taking the runtime snapshot.' >&2
    exit 1
  fi
  paths+=(config/units.json)
fi
for extra in broker-state unit-store/disks config/public-apps.env config/web-apps-live; do
  [[ ! -e "$base/$extra" ]] || paths+=("$extra")
done
tar --sparse -C "$base" -czf "$snapshot/runtime.tar.gz" "${paths[@]}"
mkdir -m 700 "$snapshot/restore"
tar --sparse -C "$snapshot/restore" -xzf "$snapshot/runtime.tar.gz"
tar -C "$snapshot/restore" -d -z -f "$snapshot/runtime.tar.gz"
(cd "$snapshot" && sha256sum platform.sql.gz runtime.tar.gz >sha256sums)
printf 'Database round-trip and archive restore verified. Private snapshot %s\n' "$snapshot"
# This database was created by this invocation and is never used by an application.
sql <<<"DROP DATABASE \`$rehearsal_db\`;"
