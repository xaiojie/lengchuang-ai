#!/usr/bin/env bash
# deploy/runner-vm.sh — build, start, and smoke-test the VM-isolated runner image.
# Run from the repository root on the Linux executor host.
# Usage:  bash deploy/runner-vm.sh build|start|smoke [--extended]
set -euo pipefail

root=${LC_RUNNER_VM_DIR:-/srv/lengchuang-ai/staging/runner-vm}
image=${LC_RUNNER_VM_IMAGE:-lengchuang-runner-vm:staging-v1}
name=${LC_RUNNER_VM_NAME:-lc-runner-vm-staging}
accel=${LC_VM_ACCEL:-kvm}
memory_mb=${LC_VM_MEMORY_MB:-512}
code=$(cd "$(dirname "$0")/../services/runner-vm" && pwd)
harness=$(cd "$(dirname "$0")/../services/harness" && pwd)
shared=$(cd "$(dirname "$0")/../shared" && pwd)

[[ "$accel" =~ ^(kvm|tcg)$ ]]
[[ "$root" = /* && "$root" != / ]]
umask 077

build_image() {
    install -d -m 0700 "$root"
    mkdir -p -m 700 "$root/build"

    local archive=alpine-minirootfs-3.22.8-x86_64.tar.gz
    local checksum=2d7f46af9b7e86ad64ebeba3fe9b75b62dd5b259e708afb2ab21268f627696e5
    if ! (cd "$root/build" && echo "$checksum  $archive" | sha256sum -c -) >/dev/null 2>&1; then
        curl --fail --location --retry 3 --proto '=https' \
            "https://dl-cdn.alpinelinux.org/alpine/v3.22/releases/x86_64/$archive" \
            -o "$root/build/$archive.tmp"
        (cd "$root/build" && echo "$checksum  $archive.tmp" | sha256sum -c -)
        mv "$root/build/$archive.tmp" "$root/build/$archive"
    fi

    local ctx
    ctx=$(mktemp -d "$root/build/context.XXXXXX")
    trap 'rm -rf -- "$ctx"' EXIT

    # Lay out the build context matching Dockerfile COPY sources
    mkdir -p "$ctx/services/runner-vm/guest" "$ctx/services/harness" "$ctx/shared"
    cp -r "$code"/. "$ctx/services/runner-vm/"
    cp -r "$harness"/. "$ctx/services/harness/"
    cp -r "$shared"/. "$ctx/shared/"
    ln "$root/build/$archive" "$ctx/$archive"

    DOCKER_BUILDKIT=0 docker build \
        --cpuset-cpus="${LC_BUILD_CPU:-0}" --memory=1280m --memory-swap=1280m \
        -f "$ctx/services/runner-vm/Dockerfile" \
        -t "$image" "$ctx"
    rm -rf -- "$ctx"
    trap - EXIT
}

start_service() {
    install -d -m 0700 "$root"
    local devices=()
    if [ "$accel" = kvm ]; then
        [ -c /dev/kvm ] || { echo "KVM unavailable" >&2; exit 1; }
        mkdir -p -m 700 "$root/devices"
        local major minor
        major=$((16#$(stat -c %t /dev/kvm)))
        minor=$((16#$(stat -c %T /dev/kvm)))
        [ -e "$root/devices/kvm" ] || mknod "$root/devices/kvm" c "$major" "$minor"
        chown 1000 "$root/devices/kvm"
        chmod 600  "$root/devices/kvm"
        devices=(--device "$root/devices/kvm:/dev/kvm:rw")
    fi

    # Verify image label
    local isolation
    isolation=$(docker image inspect --format \
        '{{index .Config.Labels "io.lengchuang.isolation"}}' "$image")
    [ "$isolation" = "vm-v1" ] || { echo "Image missing vm-v1 isolation label" >&2; exit 1; }

    docker run -d --name "$name" --restart unless-stopped --network none \
        --read-only --user "1000:1000" --cap-drop ALL --security-opt no-new-privileges \
        --pids-limit 60 --cpus 1 --memory "$((memory_mb + 192))m" \
        --memory-swap "$((memory_mb + 192))m" \
        --ulimit nofile=512:512 --ulimit core=0:0 \
        --log-driver json-file --log-opt max-size=1m --log-opt max-file=2 \
        --tmpfs /tmp:rw,nosuid,nodev,noexec,size=32m,mode=1777 \
        --tmpfs /run/lc-serial:rw,nosuid,nodev,noexec,size=1m,mode=0700 \
        "${devices[@]}" \
        -e "LC_VM_ACCEL=$accel" \
        -e "LC_VM_MEMORY_MB=$memory_mb" \
        "$image" echo "container-ready"
    echo "Runner-VM image verified: $image"
}

smoke_test() {
    echo "Smoke: checking image label and node binary..."
    local isolation
    isolation=$(docker image inspect --format \
        '{{index .Config.Labels "io.lengchuang.isolation"}}' "$image")
    [ "$isolation" = "vm-v1" ] || { echo "FAIL: missing vm-v1 label" >&2; exit 1; }
    docker run --rm --network none --read-only \
        --user "1000:1000" --cap-drop ALL --security-opt no-new-privileges \
        --pids-limit 8 --cpus 0.1 --memory 64m \
        "$image" node --version
    echo "Smoke: image OK"
}

case "${1:-}" in
    build) build_image ;;
    start) start_service ;;
    smoke) smoke_test ;;
    *) echo "Usage: $0 build|start|smoke" >&2; exit 2 ;;
esac
