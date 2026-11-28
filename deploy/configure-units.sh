#!/usr/bin/env bash
set -euo pipefail
base=/srv/lengchuang-ai
tag=${1:?built runner release required}
[[ $tag =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]]

# Older standalone callers supply only the tag. Activation supplies the exact repository.
label() { docker image inspect --format '{{index .Config.Labels "io.lengchuang.isolation"}}' "$1" 2>/dev/null; }
prefix=${2:-}
if [[ -z $prefix ]]; then
  if [[ $(label "lengchuang-runner-vm:$tag") == vm-v1 ]]; then prefix=lengchuang-runner-vm
  else prefix=lengchuang-runner; fi
fi
case "$prefix" in
  lengchuang-runner) expected=unix-v1 ;;
  lengchuang-runner-vm) expected=vm-v1 ;;
  *) echo "Unknown runner image repository." >&2; exit 1 ;;
esac
image="$prefix:$tag"
[[ $(label "$image") == "$expected" ]] || { echo "Runner $image requires the $expected isolation label." >&2; exit 1; }
install -d -m 700 "$base/config"
install -d -m 700 -o 1000 -g 1000 "$base/broker-state"
install -d -m 751 /run/lengchuang-units
config=$base/config/units.json
/usr/bin/python - "$config" "$image" <<'PY'
from __future__ import print_function
import json, os, sys, tempfile
path, image = sys.argv[1:]
data = {"scope":"live","store":"/srv/lengchuang-ai/unit-store","legacy":"/srv/lengchuang-ai/harness-data/projects",
        "channels":"/run/lengchuang-units","max_units":2,"cpus":1,"memory_mb":512,"pids":80,"disk_mb":128,
        "reserve_mb":2048,"lifetime_seconds":1800,"turn_seconds":600,"secure":True}
if os.path.exists(path):
    with open(path) as previous:
        data.update(json.load(previous))
data["image"] = image
fd, name = tempfile.mkstemp(dir=os.path.dirname(path))
with os.fdopen(fd, 'w') as handle:
    json.dump(data, handle); handle.flush(); os.fsync(handle.fileno())
os.rename(name,path)
PY
install -m 644 "$base/deploy/unit-manager.service" /etc/systemd/system/lengchuang-units.service
systemctl daemon-reload
systemctl enable lengchuang-units.service
systemctl restart lengchuang-units.service
# Wait for a response from this process, not the stale socket that can survive a restart.
for _ in $(seq 1 120); do
  if systemctl is-active --quiet lengchuang-units.service && /usr/bin/python - <<'PY'
import json, socket, sys
s=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
s.settimeout(2)
try:
    s.connect('/run/lengchuang-units/manager.sock')
    s.sendall(b'{"action":"list"}\n')
    sys.exit(0 if json.loads(s.makefile('rb').readline()).get('ok') else 1)
except (IOError,ValueError):
    sys.exit(1)
PY
  then exit 0; fi
  sleep 0.25
done
echo 'The isolated runtime manager did not become ready.' >&2
exit 1
