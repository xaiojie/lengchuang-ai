#!/usr/bin/env bash
# Boots disposable units with the real manager and broker on a Linux KVM host.
# Usage: bash deploy/verify-vm-isolation.sh lengchuang-runner-vm:<tag> [--permissions]
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd -P)
die() { echo "$*" >&2; exit 1; }

image=${1:-}
mode=${2:-isolation}
[[ $# -le 2 && $image =~ ^lengchuang-runner-vm:[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]] || die 'Supply a tagged lengchuang-runner-vm candidate image.'
case "$mode" in isolation) count=1 ;; --permissions) count=2 ;; *) die 'Unrecognized verification mode.' ;; esac
[[ $(uname -s) == Linux && $EUID == 0 && -c /dev/kvm ]] || die 'Run on the Linux KVM staging host as root.'
[[ ${LC_VM_ACCEL:-kvm} == kvm ]] || die 'Managed VM verification requires KVM.'
export DOCKER_HOST=${DOCKER_HOST:-unix:///var/run/docker.sock}
[[ $DOCKER_HOST == unix:///* ]] || die 'Use the staging host local Docker socket.'
unset DOCKER_CONTEXT
for utility in mountpoint debugfs; do command -v "$utility" >/dev/null || die "Missing host utility: $utility"; done
memory_mb=${LC_VM_MEMORY_MB:-512}
[[ $memory_mb =~ ^[1-9][0-9]{2,3}$ ]] && ((memory_mb >= 128 && memory_mb <= 2048)) || die 'LC_VM_MEMORY_MB must be 128–2048.'
base=${LC_VM_VERIFY_DIR:-/var/tmp}
[[ $base == /* && $base != *,* && $base != *$'\n'* && $base != *$'\r'* && -d $base ]] || die 'LC_VM_VERIFY_DIR must be an existing absolute staging or temporary directory.'
base=$(cd "$base" && pwd -P)
case "$base/" in
    /srv/lengchuang-ai/staging/*) ;;
    /srv/lengchuang-ai/*) die 'The live deployment and release directories cannot host verification fixtures.' ;;
    /var/tmp/*|/tmp/*|*/stage/*|*/staging/*) ;;
    *) die 'Place LC_VM_VERIFY_DIR under a temporary, stage, or staging directory.' ;;
esac
python=
for candidate in python3 python2.7 python2 python; do
    if command -v "$candidate" >/dev/null && "$candidate" -E -c 'import sys; sys.exit(int(sys.version_info < (2, 7)))'; then
        python=$(command -v "$candidate")
        break
    fi
done
[[ -n $python ]] || die 'Python 3 or Python 2.7 is required for the host manager.'
image_id=$(docker image inspect --format '{{.Id}}' "$image")
[[ $(docker image inspect --format '{{index .Config.Labels "io.lengchuang.isolation"}}' "$image_id") == vm-v1 ]] || die 'The candidate image lacks the vm-v1 label.'

scope=vmqa$(od -An -N5 -tx1 /dev/urandom | tr -d ' \n')
existing=$(docker ps -aq --filter "label=io.lengchuang.runtime.scope=$scope")
[[ -z $existing ]] || die 'Fixture scope already in use.'
stage=$(mktemp -d "$base/lc-vm.XXXXXXXX")
fixture="$stage/fixture"
manager_pid=
driver_pid=
driver_name=lc-check-$scope
log_pids=()
cleanup() {
    local status=$? remaining check_ok=1
    trap - EXIT INT TERM HUP
    set +e
    if [[ -n $driver_pid ]]; then
        remaining=$(docker ps -aq --filter "label=io.lengchuang.fixture.scope=$scope") || check_ok=0
        if [[ -n $remaining ]]; then docker rm -f $remaining >/dev/null || check_ok=0; fi
        wait "$driver_pid" 2>/dev/null
    fi
    if [[ -n $manager_pid ]]; then kill "$manager_pid" 2>/dev/null; wait "$manager_pid" 2>/dev/null; fi
    for pid in ${log_pids[@]+"${log_pids[@]}"}; do kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; done
    remaining=$(docker ps -aq --filter "label=io.lengchuang.runtime.scope=$scope") || check_ok=0
    if [[ -n $remaining ]]; then docker rm -f $remaining >/dev/null || check_ok=0; fi
    for path in "$stage"/store/mounted/*; do
        [[ -d $path ]] || continue
        if mountpoint -q "$path"; then umount "$path" || check_ok=0; fi
    done
    if (( status )); then
        tail -n 20 "$stage/manager.log" 2>/dev/null
        tail -n 30 "$stage/fixture.log" 2>/dev/null
        for path in "$stage"/guest-*.log; do
            [[ -f $path ]] && tail -n 12 "$path" | sed -r 's/[[:xdigit:]]{64}/[fixture-key]/g'
        done
    fi
    if (( !check_ok )); then echo "Fixture cleanup incomplete. Retained $stage" >&2; exit 1; fi
    rm -rf -- "$stage" || exit 1
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
install -d -m 700 "$stage/legacy" "$stage/channels"
install -d -m 700 -o 1000 -g 1000 "$fixture"
install -m 0444 "$here/verify-vm-control.mjs" "$stage/verify.mjs"
ids=()
for ((i=0; i<count; i++)); do
    id=$(cat /proc/sys/kernel/random/uuid)
    ids+=("$id")
    install -d -m 700 "$stage/legacy/$id/workspace" "$stage/legacy/$id/state"
    printf '%s' "$id" > "$stage/legacy/$id/workspace/.lingchuang-project"
    printf '%s' "$id" > "$stage/legacy/$id/state/.lingchuang-project"
    printf '<h1>boot fixture %s</h1>' "$id" > "$stage/legacy/$id/workspace/index.html"
done
# JSON encoding also supports quoted characters in a private directory name.
"$python" -E - "$stage" "$scope" "$image" "$count" "$memory_mb" <<'PY'
import json, os, sys
stage, scope, image, count, memory = sys.argv[1:]
if sys.version_info[0] == 2:
    stage = stage.decode('utf-8')
if len(os.path.join(stage, 'channels/manager.sock').encode('utf-8')) >= 108:
    sys.exit('The private manager socket needs a shorter staging path.')
config = dict(scope=scope, image=image, agent_engine='dsh', max_units=int(count), cpus=1, memory_mb=int(memory),
              pids=60, disk_mb=64, reserve_mb=2048, lifetime_seconds=600, turn_seconds=150, secure=False)
config.update((name, os.path.join(stage, name)) for name in ('store', 'legacy', 'channels'))
with open(os.path.join(stage, 'settings.json'), 'w') as stream:
    json.dump(config, stream)
PY
"$python" -E "$here/unit-manager.py" "$stage/settings.json" >"$stage/manager.log" 2>&1 &
manager_pid=$!
deadline=$((SECONDS + 30))
until [[ -S $stage/channels/manager.sock ]]; do
    kill -0 "$manager_pid" 2>/dev/null && (( SECONDS < deadline )) || die 'Private unit manager did not start.'
    sleep 0.2
done

# This coordinator can reach only its own loopback model and the new manager's sockets.
docker run --rm --init --name "$driver_name" --label "io.lengchuang.fixture.scope=$scope" \
    --network none --read-only --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges \
    --pids-limit 64 --cpus 1 --memory 256m --memory-swap 256m \
    --tmpfs /tmp:rw,nosuid,nodev,noexec,size=16m \
    --mount "type=bind,src=$stage/channels,dst=/channels" \
    --mount "type=bind,src=$fixture,dst=/fixture" \
    --mount "type=bind,src=$stage/verify.mjs,dst=/verify.mjs,readonly" \
    "$image_id" node /verify.mjs "${ids[@]}" >"$stage/fixture.log" 2>&1 &
driver_pid=$!
# A failed boot can be collected before the broker times out. Keep only this
# fixture's boot output so the failed stage remains visible in that case.
for id in "${ids[@]}"; do
    (
        while kill -0 "$driver_pid" 2>/dev/null; do
            found=$(docker ps -aq --filter "label=io.lengchuang.runtime.scope=$scope" --filter "label=io.lengchuang.runtime.id=$id")
            if [[ -n $found ]]; then exec docker logs --follow "$found"; fi
            sleep 0.5
        done
    ) >"$stage/guest-$id.log" 2>&1 &
    log_pids+=("$!")
done
deadline=$((SECONDS + 240))
until [[ -f $fixture/ready ]]; do
    kill -0 "$manager_pid" 2>/dev/null && kill -0 "$driver_pid" 2>/dev/null && (( SECONDS < deadline )) || die 'VM control or admission failed before host inspection.'
    sleep 0.25
done
"$python" -E "$here/verify-vm-host.py" live "$stage" "$image_id" "${ids[@]}"
touch "$fixture/measured"
wait "$driver_pid" || die 'VM control, isolation, or idle verification failed.'
driver_pid=
"$python" -E "$here/verify-vm-host.py" stopped "$stage" "$image_id" "${ids[@]}"
cat "$stage/fixture.log"
echo "Verified $count KVM guest(s) with managed DSH, idle collection, persistent disks and measured cgroup usage."
