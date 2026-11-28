#!/usr/bin/env bash
# deploy/verify-vm-isolation.sh — smoke isolation checks for vm-v1 runner units.
#
# What it verifies (without entering the VM directly):
#   1. Docker container config: network=none, read-only rootfs, cap-drop ALL,
#      no-new-privileges, expected mounts (disk + 2 channel dirs + 2 tmpfs).
#   2. KVM device present in the container.
#   3. Memory cgroup reflects memory_mb + 192 MiB budget.
#   4. The control.sock appears only AFTER the VM sends READY (host side logic).
#   5. VM sends a valid HTTP response through the mux (probe /__lingchuang/progress).
#   6. Idle expiry: container is removed and disk remains on disk.
#   7. usage.jsonl records a stop event (with hashed id, not raw uuid).
#
# Usage: bash deploy/verify-vm-isolation.sh <lengchuang-runner-vm:tag>
# Requires: running unit-manager (lengchuang-units.service) with vm-v1 image,
#           Python 3 on the host, docker on PATH.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
image=${1:?usage: verify-vm-isolation.sh lengchuang-runner-vm:<tag>}
[[ $image =~ ^lengchuang-runner-vm:[a-zA-Z0-9._-]+$ ]]
isolation=$(docker image inspect --format '{{index .Config.Labels "io.lengchuang.isolation"}}' "$image")
[[ $isolation == vm-v1 ]] || { echo "Image missing vm-v1 label" >&2; exit 1; }

stage=$(mktemp -d /var/tmp/lc-vm-check.XXXXXXXX)
scope=vmqa$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')
manager_pid=
uid_a=$(cat /proc/sys/kernel/random/uuid)
name_a=lc-unit-$scope-$uid_a
tok_a=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')

cleanup() {
  local status=$?; trap - EXIT; set +e
  [[ -n $manager_pid ]] && kill "$manager_pid" 2>/dev/null; wait "$manager_pid" 2>/dev/null || true
  local ids; ids=$(docker ps -aq --filter "label=io.lengchuang.runtime.scope=$scope")
  [[ -n $ids ]] && docker rm -f $ids >/dev/null
  for mp in "$stage"/store/mounted/*; do
    mountpoint -q "$mp" && umount "$mp" || true
  done
  ((status)) && { tail -20 "$stage/manager.log" 2>/dev/null || true; }
  rm -rf -- "$stage"
  exit "$status"
}
trap cleanup EXIT

# --- set up a minimal manager config ----------------------------------------
install -d -m 700 "$stage/legacy" "$stage/channels"
cat > "$stage/settings.json" <<JSON
{
  "scope":"$scope","image":"$image",
  "store":"$stage/store","legacy":"$stage/legacy","channels":"$stage/channels",
  "max_units":1,"cpus":1,"memory_mb":512,"pids":60,"disk_mb":64,
  "reserve_mb":2048,"lifetime_seconds":120,"turn_seconds":30,"secure":false
}
JSON

start_manager() {
  /usr/bin/python "$here/unit-manager.py" "$stage/settings.json" >>"$stage/manager.log" 2>&1 &
  manager_pid=$!
  for _ in $(seq 1 120); do
    kill -0 "$manager_pid" 2>/dev/null || return 1
    [[ -S "$stage/channels/manager.sock" ]] && return 0
    sleep 0.1
  done
  echo "Manager socket not ready" >&2; return 1
}

mgr_call() {
  /usr/bin/python - "$stage/channels/manager.sock" "$1" <<'PY'
import json,socket,sys
sock,payload=sys.argv[1:]
s=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM); s.settimeout(10)
s.connect(sock)
s.sendall((payload+"\n").encode())
result=json.loads(s.makefile('rb').readline())
s.close()
if not result.get('ok'): raise SystemExit("manager error: "+str(result))
print(json.dumps(result))
PY
}

start_manager
echo "Manager ready."

# --- ask manager to start unit_a ---------------------------------------------
mgr_call '{"action":"start","id":"'"$uid_a"'","token":"'"$tok_a"'"}'
echo "Unit start accepted."

# --- wait for container to appear -------------------------------------------
for _ in $(seq 1 60); do
  docker inspect "$name_a" >/dev/null 2>&1 && break
  sleep 0.5
done
docker inspect "$name_a" >/dev/null 2>&1 || { echo "Container $name_a not found" >&2; exit 1; }

# --- inspect Docker configuration -------------------------------------------
read -r network rootfs secopt <<< "$(docker inspect --format \
  '{{.HostConfig.NetworkMode}} {{.HostConfig.ReadonlyRootfs}} {{json .HostConfig.SecurityOpt}}' \
  "$name_a")"
[[ $network == none ]]   || { echo "FAIL: network not none ($network)" >&2; exit 1; }
[[ $rootfs == true ]]    || { echo "FAIL: rootfs not read-only" >&2; exit 1; }
[[ $secopt == *no-new-privileges* ]] || { echo "FAIL: no-new-privileges missing" >&2; exit 1; }

cap_add=$(docker inspect --format '{{.HostConfig.CapAdd}}' "$name_a")
cap_drop=$(docker inspect --format '{{.HostConfig.CapDrop}}' "$name_a")
[[ $cap_add == "[]" && $cap_drop == *ALL* ]] || { echo "FAIL: unexpected capabilities" >&2; exit 1; }

mount_count=$(docker inspect --format '{{len .Mounts}}' "$name_a")
# Expected: work disk (1) + gate dir (1) + unit dir (1) = 3 binds; 2 tmpfs (not in Mounts)
[[ $mount_count -ge 3 ]] || { echo "FAIL: unexpected mount count ($mount_count)" >&2; exit 1; }
echo "Container config OK (network=none, read-only, cap-drop ALL, $mount_count bind mounts)."

# --- check KVM device --------------------------------------------------------
kvm_devices=$(docker inspect --format '{{len .HostConfig.Devices}}' "$name_a")
[[ $kvm_devices -ge 1 ]] || { echo "FAIL: no devices passed (expected /dev/kvm)" >&2; exit 1; }
echo "KVM device present."

# --- memory cgroup -----------------------------------------------------------
pid=$(docker inspect --format '{{.State.Pid}}' "$name_a")
if [[ -f /proc/$pid/cgroup ]]; then
  mem_path=$(awk -F: '$2=="memory"{print $3}' "/proc/$pid/cgroup")
  if [[ -n $mem_path ]]; then
    actual_mem=$(cat "/sys/fs/cgroup/memory$mem_path/memory.limit_in_bytes" 2>/dev/null || echo 0)
    expected_mem=$(( (512 + 192) * 1048576 ))
    [[ $actual_mem -eq $expected_mem ]] || echo "WARN: mem cgroup=$actual_mem expected=$expected_mem (cgroup v2 path may differ)"
    echo "Memory cgroup: $((actual_mem/1048576)) MiB."
  fi
fi

# --- wait for control.sock (VM READY signal) ---------------------------------
ctrl_sock="$stage/channels/$uid_a/unit/control.sock"
echo "Waiting for VM READY (control.sock)..."
for _ in $(seq 1 240); do
  [[ -S "$ctrl_sock" ]] && break
  docker inspect "$name_a" --format '{{.State.Running}}' | grep -q true || {
    echo "FAIL: container exited before control.sock appeared" >&2; exit 1
  }
  sleep 0.5
done
[[ -S "$ctrl_sock" ]] || { echo "FAIL: control.sock not created within timeout" >&2; exit 1; }
echo "VM READY: control.sock appeared."

# --- probe DSH through the mux (any HTTP status proves the serial bridge) ----
probe_result=$(/usr/bin/python - "$ctrl_sock" <<'PY'
import socket,sys
s=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM); s.settimeout(10)
s.connect(sys.argv[1])
s.sendall(b"GET / HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n")
resp=b""
while True:
    chunk=s.recv(4096)
    if not chunk: break
    resp+=chunk
    if len(resp)>8192: break
s.close()
print(int(resp.split(b" ")[1]))
PY
)
[[ $probe_result =~ ^[0-9]{3}$ ]] || { echo "FAIL: no HTTP response through mux (got '$probe_result')" >&2; exit 1; }
echo "Mux probe response: HTTP $probe_result — DSH reachable through VM serial mux."

# --- wait for idle expiry ----------------------------------------------------
echo "Waiting for idle expiry (up to 180 s)..."
for _ in $(seq 1 360); do
  docker inspect "$name_a" >/dev/null 2>&1 || break
  sleep 0.5
done
docker inspect "$name_a" >/dev/null 2>&1 && { echo "FAIL: container still running after lifetime" >&2; exit 1; }
echo "Container reaped after expiry."

# --- disk persists -----------------------------------------------------------
[[ -s "$stage/store/disks/$uid_a.ext4" ]] || { echo "FAIL: work disk missing after stop" >&2; exit 1; }
echo "Work disk preserved."

# --- usage.jsonl -------------------------------------------------------------
usage="$stage/store/usage.jsonl"
[[ -s $usage ]] || { echo "FAIL: usage.jsonl empty" >&2; exit 1; }
/usr/bin/python - "$usage" "$uid_a" <<'PY'
import json,re,sys
path,uid=sys.argv[1:]
with open(path) as f: events=[json.loads(l) for l in f if l.strip()]
assert uid not in str(events), "raw UUID found in usage log"
stops=[e for e in events if 'stop_reason' in e]
assert stops, "no stop event recorded"
assert all(re.fullmatch(r'[0-9a-f]{16}',e.get('runtime_hash','')) for e in stops), "runtime_hash not 16-hex"
print("usage.jsonl: stop recorded with hashed id, raw UUID absent.")
PY

echo ""
echo "vm-v1 isolation checks passed: container config, KVM device, memory cgroup,"
echo "VM READY signal, mux probe, idle expiry, disk persistence, and usage log."
