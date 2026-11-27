#!/usr/bin/env bash
set -euo pipefail

# Run on the Linux executor host. build/start never change the Web service or a public route.
root=${LC_RUNTIME_DIR:-/srv/lengchuang-ai/staging/fullstack-runtime}
image=${LC_RUNTIME_IMAGE:-lengchuang-app-runtime:staging-v1}
name=${LC_RUNTIME_NAME:-lc-app-runtime-staging}
accel=${LC_APP_ACCEL:-kvm}
group=${LC_RUNTIME_WEB_GID:-1000}
code=$(cd "$(dirname "$0")/../services/app-runtime" && pwd)
case "$accel" in kvm|tcg) ;; *) exit 2;; esac
[[ "$group" =~ ^[0-9]+$ && "$root" = /* && "$root" != / ]]
umask 077

build_image() {
    install -d -m 0700 "$root"
    mkdir -p -m 700 "$root/build"
    local archive=alpine-minirootfs-3.22.8-x86_64.tar.gz
    local checksum=2d7f46af9b7e86ad64ebeba3fe9b75b62dd5b259e708afb2ab21268f627696e5
    if ! (cd "$root/build" && echo "$checksum  $archive" | sha256sum -c -) >/dev/null 2>&1; then
        curl --fail --location --retry 3 --proto '=https' \
            "https://dl-cdn.alpinelinux.org/alpine/v3.22/releases/x86_64/$archive" -o "$root/build/$archive.tmp"
        (cd "$root/build" && echo "$checksum  $archive.tmp" | sha256sum -c -)
        mv "$root/build/$archive.tmp" "$root/build/$archive"
    fi
    local context
    context=$(mktemp -d "$root/build/context.XXXXXX")
    trap 'rm -rf -- "$context"' EXIT
    cp -pR "$code"/. "$context/"
    ln "$root/build/$archive" "$context/$archive"
    # Docker 26's built-in builder works without contacting a Docker Hub frontend.
    DOCKER_BUILDKIT=0 docker build --cpuset-cpus="${LC_BUILD_CPU:-0}" --memory=640m \
        --memory-swap=640m --target "${LC_BUILD_TARGET:-stage-final}" -t "$image" "$context"
    rm -rf -- "$context"
    trap - EXIT
}

start_service() {
    install -d -m 0700 "$root"
    local devices=()
    if [ "$accel" = kvm ]; then
        [ -c /dev/kvm ] || { echo "KVM is unavailable" >&2; exit 1; }
        mkdir -p -m 700 "$root/devices"
        local major minor
        major=$((16#$(stat -c %t /dev/kvm)))
        minor=$((16#$(stat -c %T /dev/kvm)))
        [ -e "$root/devices/kvm" ] || mknod "$root/devices/kvm" c "$major" "$minor"
        [ -c "$root/devices/kvm" ] && [ "$(stat -c '%t:%T' "$root/devices/kvm")" = "$(stat -c '%t:%T' /dev/kvm)" ]
        chown 65532 "$root/devices/kvm"
        chmod 600 "$root/devices/kvm"
        devices=(--device "$root/devices/kvm:/dev/kvm:rw")
    fi
    install -d -m 0750 -o 65532 -g "$group" "$root/socket"
    # An already running executor is protected by Docker's unique container name.
    docker run -d --name "$name" --restart unless-stopped --network none \
        --read-only --user "65532:$group" --cap-drop ALL --security-opt no-new-privileges \
        --pids-limit 40 --cpus 1 --memory 640m --memory-swap 640m \
        --ulimit nofile=128:128 --ulimit core=0:0 \
        --log-driver json-file --log-opt max-size=1m --log-opt max-file=2 \
        --tmpfs /tmp:rw,nosuid,nodev,noexec,size=8m,mode=1777 \
        --mount "type=bind,source=$root/socket,target=/run/lc" \
        "${devices[@]}" -e "LC_APP_ACCEL=$accel" "$image"
    local attempts=32
    [ "$accel" != tcg ] || attempts=76
    for ((n=0; n<attempts; n++)); do
        if [ "$(docker inspect -f '{{.State.Running}} {{.RestartCount}}' "$name")" != 'true 0' ]; then
            echo "Executor failed its startup verification. Inspect this container's logs." >&2
            return 1
        fi
        if [ -S "$root/socket/executor.sock" ] && docker logs "$name" 2>/dev/null | grep -q '"slots": 1'; then
            echo "Private executor ready at $root/socket/executor.sock"
            return
        fi
        sleep 1
    done
    echo "Executor readiness deadline exceeded" >&2
    return 1
}

case "${1:-}" in
    build) build_image ;;
    start) start_service ;;
    smoke)
        docker run --rm -i --network none --read-only --user "1000:$group" --cap-drop ALL \
            --security-opt no-new-privileges --pids-limit 16 --cpus 0.25 --memory 64m --memory-swap 64m \
            --mount "type=bind,source=$root/socket,target=/run/lc,readonly" \
            -e "LC_APP_ACCEL=$accel" --entrypoint /usr/bin/python3 "$image" -B - /run/lc/executor.sock "${@:2}" < "$code/smoke.py" ;;
    *) echo "Usage: $0 build|start|smoke" >&2; exit 2 ;;
esac
