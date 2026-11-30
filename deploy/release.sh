#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
target=${LC_SSH_HOST:-sub2api-US}
base=/srv/lengchuang-ai
service=${1:-}
tag=${2:-}
if [[ $# != 2 || ! $service =~ ^(runner|runner-vm|web)$ || ! $tag =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ || ! $target =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*$ ]]; then
  echo "Usage: deploy/release.sh {web|runner|runner-vm} <new-release-tag>" >&2; exit 2
fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if [[ $service == web ]]; then
  test -s .next/standalone/server.js && test -s .next/standalone/.next/BUILD_ID && test -d .next/static
  mkdir -p "$tmp/app/.next/static" "$tmp/app/public"
  # Install server modules from the lock on Linux. The compiled routes and browser assets are portable.
  rsync -a --exclude='/node_modules/' --exclude='.env*' --exclude='.dev.vars*' --exclude='*.pem' --exclude='.DS_Store' .next/standalone/ "$tmp/app/"
  rsync -a .next/static/ "$tmp/app/.next/static/"
  rsync -a --exclude='.DS_Store' public/ "$tmp/app/public/"
  mkdir -p "$tmp/app/docker/sandbox-base/template"
  rsync -a --exclude='.DS_Store' --exclude='node_modules/' docker/sandbox-base/template/ "$tmp/app/docker/sandbox-base/template/"
  cp package.json package-lock.json "$tmp/"
  cp deploy/Web.Dockerfile "$tmp/Dockerfile"
  mkdir -p "$tmp/app/scripts" "$tmp/app/db/mysql"
  cp scripts/migrate-mysql.mjs scripts/mysql-maintenance.mjs scripts/verify-migration-state.mjs "$tmp/app/scripts/"
  cp db/connection.mjs db/legacy-threads.mjs "$tmp/app/db/"
  cp db/mysql/*.sql "$tmp/app/db/mysql/"
  cp scripts/verify-server-backup.sh "$tmp/app/scripts/"
else
  cp shared/inference-failure.mjs shared/web-build.mjs shared/web-bundle.mjs shared/job-activity.mjs shared/thread-goal.mjs shared/browser-check.mjs "$tmp/"
  for file in Dockerfile .dockerignore package.json package-lock.json lc-agent.mjs lc-llm.mjs lc-responses.mjs lc-tools.mjs lc-prompt.mjs start.mjs profile.mjs project.mjs source.mjs access.mjs activity.mjs check-app.mjs source-check.mjs models.json local-broker.mjs editor-proxy.mjs isolated-units.mjs unit-entry.mjs; do
    cp "services/harness/$file" "$tmp/"
  done
fi
dest="$base/releases/$tag/$service"
ssh -o BatchMode=yes "$target" "set -eu; docker_name='lengchuang-${service}:${tag}'; if docker image inspect \"\$docker_name\" >/dev/null 2>&1; then echo 'Choose a new release tag or activate the existing image.' >&2; exit 1; fi; install -d -m 700 '$base/deploy' '$base/releases/$tag'; mkdir -m 700 '$dest'"
rsync -a deploy/ "$target:$base/releases/$tag/deploy/"
if [[ $service == web ]]; then
  ssh -o BatchMode=yes "$target" "install -d -m 700 '$base/releases/$tag/services/app-runtime' '$base/releases/$tag/services/browser-runtime' '$base/releases/$tag/shared' '$base/releases/$tag/public'"
  rsync -a --exclude='__pycache__' --exclude='*.pyc' --exclude='.DS_Store' services/browser-runtime/ "$target:$base/releases/$tag/services/browser-runtime/"
  rsync -a shared/browser-check.mjs "$target:$base/releases/$tag/shared/"
  rsync -a public/lc-app-frame-v1.js "$target:$base/releases/$tag/public/"
  rsync -a --exclude='__pycache__' --exclude='*.pyc' --exclude='.DS_Store' services/app-runtime/ "$target:$base/releases/$tag/services/app-runtime/"
fi
if [[ $service == runner-vm ]]; then
  # runner-vm needs harness + shared + runner-vm sources; Dockerfile is in services/runner-vm/
  ssh -o BatchMode=yes "$target" "install -d -m 700 '$base/releases/$tag/services/runner-vm' '$base/releases/$tag/services/harness' '$base/releases/$tag/shared'"
  rsync -a --exclude='.DS_Store' services/runner-vm/ "$target:$base/releases/$tag/services/runner-vm/"
  rsync -a --exclude='.DS_Store' --exclude='node_modules/' services/harness/ "$target:$base/releases/$tag/services/harness/"
  rsync -a --exclude='.DS_Store' shared/ "$target:$base/releases/$tag/shared/"
fi
rsync -az "$tmp/" "$target:$dest/"
# Determine image name and Dockerfile path per service type
if [[ $service == runner-vm ]]; then
  ssh -o BatchMode=yes "$target" "set -eu; LC_RUNNER_VM_DIR='$base/releases/$tag/vm-build' LC_RUNNER_VM_IMAGE='lengchuang-runner-vm:$tag' bash '$base/releases/$tag/deploy/runner-vm.sh' build >'$base/releases/$tag/runner-vm-build.log' 2>&1 || { tail -20 '$base/releases/$tag/runner-vm-build.log'; exit 1; }"
else
  ssh -o BatchMode=yes "$target" "set -eu; docker build --memory=850m --cpu-period=100000 --cpu-quota=150000 -t 'lengchuang-$service:$tag' '$dest' >'$base/releases/$tag/$service-build.log' 2>&1 || { tail -20 '$base/releases/$tag/$service-build.log'; exit 1; }"
fi
if [[ $service == runner ]]; then
  ssh -o BatchMode=yes "$target" "bash '$base/releases/$tag/deploy/verify-isolation.sh' '$tag'"
fi
if [[ ${LC_BUILD_ONLY:-0} == 1 ]]; then
  echo "Built $service $tag. The active service continues running."
else
  ssh -o BatchMode=yes "$target" "bash '$base/releases/$tag/deploy/activate.sh' '$service' '$tag'"
fi
