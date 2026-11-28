#!/usr/bin/env bash
# Build a candidate or boot a disposable project through the staging lifecycle.
# Usage: bash deploy/runner-vm.sh build|start|smoke [--extended]
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd -P)
repo=$(cd "$here/.." && pwd -P)
image=${LC_RUNNER_VM_IMAGE:-lengchuang-runner-vm:staging-v1}
die() { echo "$*" >&2; exit 1; }
[[ $image =~ ^lengchuang-runner-vm:[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]] || die 'Supply a tagged lengchuang-runner-vm image.'

build_image() (
    set -euo pipefail
    export DOCKER_HOST=${DOCKER_HOST:-unix:///var/run/docker.sock}
    [[ $DOCKER_HOST == unix:///* ]] || die 'Build candidates on the staging host using its local Docker socket.'
    unset DOCKER_CONTEXT
    root=${LC_RUNNER_VM_DIR:-/srv/lengchuang-ai/staging/runner-vm}
    [[ $root == /* && $root != *,* && $root != *$'\n'* && $root != *$'\r'* ]] || die 'Supply an absolute build directory.'
    root=$(readlink -m -- "$root")
    case "$root/" in
        /srv/lengchuang-ai/staging/*|"/srv/lengchuang-ai/releases/${image#*:}/vm-build/") ;;
        /srv/lengchuang-ai/*) die 'Choose a staging build directory or a fresh candidate release build.' ;;
        /var/tmp/*|/tmp/*|*/staging/*|*/stage/*) ;;
        *) die 'Use a private temporary or staging build directory.' ;;
    esac
    existing=$(docker image ls --no-trunc --quiet --filter "reference=$image")
    [[ -z $existing ]] || die 'This image tag already exists. Choose a new candidate tag.'
    base=${LC_VM_HARNESS_BASE:-${HARNESS_BASE:-}}
    base_args=()
    if [[ -n $base ]]; then
        [[ $base =~ ^lengchuang-runner:[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]] || die 'HARNESS_BASE must name a tagged local lengchuang-runner image.'
        base_id=$(docker image inspect --format '{{.Id}}' "$base")
        [[ $(docker image inspect --format '{{index .Config.Labels "io.lengchuang.isolation"}}' "$base_id") == unix-v1 ]] || die 'The Harness base lacks the unix-v1 label.'
        base_args+=(--build-arg "HARNESS_BASE=$base")
        echo "Using local Harness base $base ($base_id)."
    fi
    mkdir -p -- "$root/build"
    ctx=$(mktemp -d "$root/build/context.XXXXXXXX")
    trap 'rm -rf -- "$ctx"' EXIT
    archive=alpine-minirootfs-3.22.8-x86_64.tar.gz
    checksum=2d7f46af9b7e86ad64ebeba3fe9b75b62dd5b259e708afb2ab21268f627696e5
    cached=${LC_VM_ALPINE_ARCHIVE:-$root/build/$archive}
    if [[ -f $cached ]]; then
        cp -- "$cached" "$ctx/$archive"
    else
        [[ -z ${LC_VM_ALPINE_ARCHIVE:-} ]] || die 'The specified Alpine archive does not exist.'
        curl --fail --location --retry 3 --proto '=https' \
            "https://dl-cdn.alpinelinux.org/alpine/v3.22/releases/x86_64/$archive" -o "$ctx/$archive"
    fi
    (cd "$ctx" && echo "$checksum  $archive" | sha256sum -c -)
    if [[ ! -e $cached ]]; then ln -- "$ctx/$archive" "$cached"; fi
    mkdir -p "$ctx/services/runner-vm" "$ctx/services/harness" "$ctx/shared"
    rsync -a --exclude='*.test.mjs' --include='/Dockerfile' --include='/guest/' --include='/guest/init' \
        --include='*.mjs' --include='*.sh' --exclude='*' "$repo/services/runner-vm/" "$ctx/services/runner-vm/"
    rsync -a --exclude='*.test.mjs' --exclude='/smoke.mjs' --include='/*.mjs' \
        --include='/package*.json' --include='/models.json' --exclude='*' "$repo/services/harness/" "$ctx/services/harness/"
    rsync -a --include='/*.mjs' --exclude='*' "$repo/shared/" "$ctx/shared/"
    DOCKER_BUILDKIT=0 docker build --pull=false \
        --cpuset-cpus="${LC_BUILD_CPU:-0}" --memory=1280m --memory-swap=1280m \
        ${base_args[@]+"${base_args[@]}"} -f "$ctx/services/runner-vm/Dockerfile" -t "$image" "$ctx"
    [[ $(docker image inspect --format '{{index .Config.Labels "io.lengchuang.isolation"}}' "$image") == vm-v1 ]] || die 'Built candidate lacks the vm-v1 label.'
    if [[ -n $base ]]; then
        [[ $(docker image inspect --format '{{.Id}}' "$base") == "$base_id" ]] || die 'The Harness base tag changed during the build.'
    fi
)

case "${1:-}" in
    build)
        [[ $# == 1 ]] || die 'Usage: runner-vm.sh build'
        build_image ;;
    start|smoke)
        # Each managed project VM has its own disk, identity and sockets. The
        # private fixture starts it on demand and waits for the broker to reap it.
        case "${2:-}" in
            '') [[ $# == 1 ]] || die 'Usage: runner-vm.sh smoke [--extended]'
                exec bash "$here/verify-vm-isolation.sh" "$image" ;;
            --extended) [[ $# == 2 ]] || die 'Usage: runner-vm.sh smoke [--extended]'
                exec bash "$here/verify-vm-permissions.sh" "$image" ;;
            *) die 'Usage: runner-vm.sh smoke [--extended]' ;;
        esac ;;
    *) echo 'Usage: runner-vm.sh build|start|smoke [--extended]' >&2; exit 2 ;;
esac
