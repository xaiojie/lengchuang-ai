#!/usr/bin/env bash
set -euo pipefail
# Run on the Linux KVM host. The verifier is reachable only through its private Unix socket.
project=$(cd "$(dirname "$0")/.." && pwd)
root=${LC_BROWSER_DIR:-/srv/lengchuang-ai/staging/browser-runtime}
image=${LC_BROWSER_IMAGE:-lengchuang-browser:staging-v1}
name=${LC_BROWSER_NAME:-lc-browser-staging}
app=${LC_BROWSER_APP_SOCKET_DIR:-/srv/lengchuang-ai/staging/fullstack-runtime/socket}
group=${LC_RUNTIME_WEB_GID:-1000}
[[ "$root" = /* && "$root" != / && "$app" = /* && "$group" =~ ^[0-9]+$ ]]
umask 077

build_image() {
    local archive=alpine-minirootfs-3.22.8-x86_64.tar.gz
    local alpine=2d7f46af9b7e86ad64ebeba3fe9b75b62dd5b259e708afb2ab21268f627696e5
    local pw_version=1.65.1
    local pw_sha='hqPpz7blSMPxWVdoeE1yiBSzXsKiVOd2k+kjCvmUywD2GPO2Dd9HfcWnq9NN0GHbNZDFgZ9JfBFr+X5/BLo0qw=='
    install -d -m 700 "$root/build"
    cd "$root/build"
    if ! echo "$alpine  $archive" | sha256sum -c - >/dev/null 2>&1; then
        curl --fail --silent --show-error --location --retry 3 --proto '=https' \
            "https://dl-cdn.alpinelinux.org/alpine/v3.22/releases/x86_64/$archive" -o "$archive.tmp"
        echo "$alpine  $archive.tmp" | sha256sum -c -
        mv "$archive.tmp" "$archive"
    fi
    if [[ ! -f playwright-core.tgz ]] || [[ $(openssl dgst -sha512 -binary playwright-core.tgz | openssl base64 -A) != "$pw_sha" ]]; then
        curl --fail --silent --show-error --location --retry 3 --proto '=https' \
            "https://registry.npmjs.org/playwright-core/-/playwright-core-$pw_version.tgz" -o playwright-core.tmp
        [[ $(openssl dgst -sha512 -binary playwright-core.tmp | openssl base64 -A) = "$pw_sha" ]]
        mv playwright-core.tmp playwright-core.tgz
    fi
    ctx=$(mktemp -d "$root/build/context.XXXXXXXX")
    trap 'rm -rf -- "$ctx"' EXIT
    ln "$archive" playwright-core.tgz "$ctx/"
    cp "$project"/services/browser-runtime/{Dockerfile,init,pack-boot.sh,browser-service.py,driver.mjs,guest.mjs} "$ctx/"
    cp "$project"/services/app-runtime/{executor.py,protocol.py} "$project"/shared/browser-check.mjs "$project"/public/lc-app-frame-v1.js "$ctx/"
    DOCKER_BUILDKIT=0 docker build --cpuset-cpus="${LC_BUILD_CPU:-0}" --memory 540m --memory-swap 540m -t "$image" "$ctx/"
}

smoke() {
    docker exec -i --user "1000:$group" "$name" /usr/bin/python3 -B - <<'PYTHON'
import http.client
import json
import socket

document = ('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">'
            '<style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style>'
            '<iframe sandbox="allow-scripts allow-forms" srcdoc="<h1>就绪</h1>"></iframe>')
body = json.dumps({"document": document, "bundle": None, "viewport": "mobile",
                   "steps": [{"action": "expectText", "target": "就绪"}, {"action": "layout"}]}).encode()
with socket.socket(socket.AF_UNIX) as transport:
    transport.settimeout(128)
    transport.connect("/run/lc/browser.sock")
    conn = http.client.HTTPConnection("private")
    conn.sock = transport
    conn.request("POST", "/check", body, {"Content-Type": "application/json"})
    res = conn.getresponse()
    receipt = json.load(res)
    print(res.status, receipt)
    assert res.status == 200 and receipt == {"ok": True, "code": "ok", "viewport": "mobile", "passed": 2, "total": 2}
PYTHON
}

start_service() {
    [[ -c /dev/kvm && -S "$app/executor.sock" && $(docker image inspect -f '{{index .Config.Labels "io.lengchuang.browser-check"}}' "$image") = vm-v1 ]]
    install -d -m 700 "$root" "$root/devices"
    install -d -m 0750 -o 65532 -g "$group" "$root/socket"
    local device="$root/devices/kvm"
    if [[ ! -e "$device" ]]; then
        mknod "$device" c "$((16#$(stat -c %t /dev/kvm)))" "$((16#$(stat -c %T /dev/kvm)))"
    fi
    [[ -c "$device" && $(stat -c '%t:%T' "$device") = "$(stat -c '%t:%T' /dev/kvm)" ]]
    chown 65532 "$device"; chmod 600 "$device"
    docker run -d --name "$name" --restart unless-stopped --read-only --network none --user "65532:$group" \
        --cap-drop ALL --security-opt no-new-privileges --device "$device:/dev/kvm:rw" \
        --pids-limit 48 --cpus 1 --memory 640m --memory-swap 640m --ulimit nofile=128:128 --ulimit core=0:0 \
        --tmpfs /tmp:rw,nosuid,nodev,noexec,size=8m,mode=1777 --log-opt max-size=1m --log-opt max-file=2 \
        --mount "type=bind,source=$root/socket,target=/run/lc" \
        --mount "type=bind,source=$app,target=/run/app,readonly" "$image"
    # The ready event includes Chromium. Allow time for recovery from one failed cold boot.
    for _ in {1..70}; do
        [[ $(docker inspect -f '{{.State.Running}} {{.RestartCount}}' "$name") = 'true 0' ]] || return 1
        if [[ -S "$root/socket/browser.sock" ]] && docker logs "$name" 2>/dev/null | grep -q '"mode":"warm-vm"'; then
            smoke; return
        fi
        sleep 1
    done
    echo "Browser verifier did not become ready." >&2; return 1
}
case "${1:-}" in
    build) build_image ;;
    start) start_service ;;
    smoke) smoke ;;
    *) echo "Usage: $0 build|start|smoke" >&2; exit 2 ;;
esac
