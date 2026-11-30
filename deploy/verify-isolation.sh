#!/usr/bin/env bash
# Only synthetic data, credentials, sockets, ports, and explicitly labelled test units are used.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tag=${1:?usage: verify-isolation.sh candidate-tag}
[[ $tag =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]]
image=lengchuang-runner:$tag
stage=$(mktemp -d /var/tmp/lc-unit-check.XXXXXXXX)
scope=qa$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')
manager_pid= broker_pid=
a=$(cat /proc/sys/kernel/random/uuid)
b=$(cat /proc/sys/kernel/random/uuid)
name_a=lc-unit-$scope-$a
name_b=lc-unit-$scope-$b
fixture=$stage/fixture
cleanup() {
  local status=$?
  trap - EXIT
  set +e
  docker rm -f "lc-check-$scope" >/dev/null 2>&1
  if [[ -n $manager_pid ]]; then kill "$manager_pid" 2>/dev/null; wait "$manager_pid" 2>/dev/null; fi
  local ids
  ids=$(docker ps -aq --filter "label=io.lengchuang.runtime.scope=$scope")
  if [[ -n $ids ]]; then docker rm -f $ids >/dev/null; fi
  for mountpoint in "$stage"/store/mounted/*; do
    if mountpoint -q "$mountpoint"; then umount "$mountpoint" || { echo "Fixture mount cleanup needs attention at $stage" >&2; exit 1; }; fi
  done
  if ((status)); then
    tail -12 "$stage/manager.log" 2>/dev/null
    tail -55 "$stage/fixture.log" 2>/dev/null
  fi
  rm -rf -- "$stage"
  exit "$status"
}
trap cleanup EXIT
install -d -m 700 -o 1000 -g 1000 "$fixture"
install -d -m 700 "$stage/legacy/$a/workspace" "$stage/legacy/$a/state"
printf '%s' "$a" > "$stage/legacy/$a/workspace/.lingchuang-project"
printf '%s' "$a" > "$stage/legacy/$a/state/.lingchuang-project"
printf '%s' '<!doctype html><h1>legacy fixture</h1>' > "$stage/legacy/$a/workspace/index.html"
cat > "$stage/settings.json" <<JSON
{"scope":"$scope","agent_engine":"dsh","image":"$image","store":"$stage/store","legacy":"$stage/legacy","channels":"$stage/channels","max_units":2,"cpus":0.8,"memory_mb":480,"pids":72,"disk_mb":64,"lifetime_seconds":180,"turn_seconds":48,"secure":false}
JSON
start_manager() {
  /usr/bin/python "$here/unit-manager.py" "$stage/settings.json" >>"$stage/manager.log" 2>&1 &
  manager_pid=$!
  for _ in $(seq 1 120); do
    kill -0 "$manager_pid" || return 1
    if [[ -S $stage/channels/manager.sock ]]; then return; fi
    sleep 0.1
  done
  return 1
}
wait_checkpoint() {
  local name=$1
  for _ in $(seq 1 900); do
    if [[ -e $fixture/$name.json ]]; then return; fi
    if ! kill -0 "$broker_pid" 2>/dev/null; then return 1; fi
    sleep 0.12
  done
  echo "Timed out before $name" >&2; return 1
}
start_manager
docker run --rm --name "lc-check-$scope" --init --network host --read-only --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges \
  --memory 180m --memory-swap 180m --pids-limit 48 --cpus 0.7 \
  --tmpfs /tmp:rw,nodev,nosuid,noexec,size=16m \
  -v "$stage/channels:/channels" -v "$fixture:/fixture" -v "$here/verify-isolation.mjs:/verify.mjs:ro" \
  "$image" node /verify.mjs "$a" "$b" >"$stage/fixture.log" 2>&1 &
broker_pid=$!
wait_checkpoint parallel
port=$(/usr/bin/python -c 'import json,sys; print(json.load(open(sys.argv[1]))["modelPort"])' "$fixture/parallel.json")
identity_a=$(docker inspect --format '{{.Id}}' "$name_a")
identity_b=$(docker inspect --format '{{.Id}}' "$name_b")
for name in "$name_a" "$name_b"; do
  read -r network rootfs mem swap pids cpus user security <<< "$(docker inspect --format '{{.HostConfig.NetworkMode}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.Memory}} {{.HostConfig.MemorySwap}} {{.HostConfig.PidsLimit}} {{.HostConfig.NanoCpus}} {{.Config.User}} {{json .HostConfig.SecurityOpt}}' "$name")"
  [[ $network == none && $rootfs == true && $mem == 503316480 && $swap == 503316480 && $pids == 72 && $cpus == 800000000 && $user == 1000:1000 && $security == *no-new-privileges* ]]
  [[ $(docker inspect --format '{{len .Mounts}}' "$name") == 5 ]]
  pid=$(docker inspect --format '{{.State.Pid}}' "$name")
  memory_group=$(awk -F: '$2=="memory"{print $3}' "/proc/$pid/cgroup")
  cpu_group=$(awk -F: '$2 ~ /(^|,)cpu(,|$)/{print $3}' "/proc/$pid/cgroup")
  pid_group=$(awk -F: '$2=="pids"{print $3}' "/proc/$pid/cgroup")
  [[ $(cat "/sys/fs/cgroup/memory$memory_group/memory.limit_in_bytes") == 503316480 ]]
  [[ $(cat "/sys/fs/cgroup/cpu$cpu_group/cpu.cfs_quota_us") == 80000 ]]
  [[ $(cat "/sys/fs/cgroup/pids$pid_group/pids.max") == 72 ]]
  peak=$(cat "/sys/fs/cgroup/memory$memory_group/memory.max_usage_in_bytes")
  echo "Fixture unit peak memory through parallel admission: $((peak/1048576)) MiB"
done
docker exec -i "$name_a" node --input-type=module - "$b" "$port" < "$here/verify-runner.mjs"
docker stats --no-stream --format 'Simultaneous fixture unit: CPU {{.CPUPerc}}  memory {{.MemUsage}}  PIDs {{.PIDs}}' "$name_a" "$name_b"
touch "$fixture/parallel.ok"
wait_checkpoint adoption
kill "$manager_pid"; wait "$manager_pid" 2>/dev/null || :
orphan=$(cat /proc/sys/kernel/random/uuid)
docker create --name "lc-unit-$scope-$orphan" --network none --label "io.lengchuang.runtime.scope=$scope" --label "io.lengchuang.runtime.id=$orphan" --label "io.lengchuang.runtime.expires=1" "$image" /bin/true >/dev/null
rm -f "$stage/channels/manager.sock"
start_manager
[[ $(docker inspect --format '{{.Id}}' "$name_a") == "$identity_a" && $(docker inspect --format '{{.Id}}' "$name_b") == "$identity_b" ]]
if docker inspect "lc-unit-$scope-$orphan" >/dev/null 2>&1; then echo 'The stopped orphan was not collected.' >&2; exit 1; fi
touch "$fixture/adoption.ok"
wait_checkpoint idle
for _ in $(seq 1 160); do
  [[ -z $(docker ps -aq --filter "label=io.lengchuang.runtime.scope=$scope") ]] && break
  sleep 0.15
done
[[ -z $(docker ps -aq --filter "label=io.lengchuang.runtime.scope=$scope") ]]
[[ -s $stage/store/disks/$a.ext4 && -s $stage/store/disks/$b.ext4 ]]
/usr/bin/python - "$stage/store/usage.jsonl" "$a" "$b" <<'PYMETRICS'
import json, sys
with open(sys.argv[1]) as stream:
    text=stream.read()
assert all(uid not in text for uid in sys.argv[2:])
events=[json.loads(line) for line in text.splitlines()]
stops=[row for row in events if row['stop_reason']=='idle' and row.get('memory_peak_bytes',0)>0]
assert len(stops)==2
assert all(row.get('pids_peak_sampled',0)>0 and row.get('cpu_used_ms',0)>0 and len(row['runtime_hash'])==16 for row in stops)
assert any(row['stop_reason']=='exited' for row in events)
print('Recorded private, durable cgroup peaks for both idle workers and collected an expired orphan.')
PYMETRICS
touch "$fixture/idle.ok"
wait "$broker_pid"
cat "$stage/fixture.log"
[[ $(cat "$stage/legacy/$a/workspace/index.html") == '<!doctype html><h1>legacy fixture</h1>' ]]
echo 'Independent Linux isolation checks passed.'
