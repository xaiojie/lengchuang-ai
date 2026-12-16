#!/usr/bin/env bash
set -euo pipefail

TAG="${1:?Usage: activate-prism-web.sh <release-tag>}"
IMAGE="lengchuang-web:${TAG}"
CONTAINER="lengchuang-ai-web-1"
ENV_FILE="/srv/lengchuang-ai/config/web.env"
SANDBOX_DIR="/srv/lengchuang-ai/sandboxes"

docker image inspect "$IMAGE" >/dev/null

DOCKER_GID="$(stat -c '%g' /var/run/docker.sock)"
install -d -m 755 -o 1000 -g 1000 "$SANDBOX_DIR"

PREV_IMAGE="$(docker inspect "$CONTAINER" --format '{{.Config.Image}}' 2>/dev/null || true)"

docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker run -d \
  --name "$CONTAINER" \
  --restart unless-stopped \
  --init \
  --network host \
  --user "1000:1000" \
  --group-add "$DOCKER_GID" \
  --env-file "$ENV_FILE" \
  -e HOSTNAME=172.17.0.1 \
  -e PORT=18753 \
  -e LC_SANDBOX_DATA_DIR="$SANDBOX_DIR" \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$SANDBOX_DIR:$SANDBOX_DIR" \
  "$IMAGE"

for i in $(seq 1 20); do
  code="$(curl -s -o /dev/null -w '%{http_code}' http://172.17.0.1:18753/ai || true)"
  if [[ "$code" == "200" ]]; then
    echo "Web container ready at attempt ${i} (HTTP 200)."
    break
  fi
  sleep 1
done

# Mandatory smoke check: verify UID 1000 inside container can access /var/run/docker.sock
docker exec "$CONTAINER" docker version --format '{{.Server.Version}}' >/dev/null
echo "Docker sandbox socket access verified (GID=${DOCKER_GID})."

# Keep active image + 1 rollback image, prune older lengchuang-web tags
KEEP_RE=":(${TAG}"
if [[ -n "$PREV_IMAGE" && "$PREV_IMAGE" != "$IMAGE" ]]; then
  KEEP_RE="${KEEP_RE}|${PREV_IMAGE#*:}"
fi
KEEP_RE="${KEEP_RE})$"
OLD_IMAGES="$(docker images lengchuang-web --format '{{.Repository}}:{{.Tag}}' | grep -Ev "$KEEP_RE" || true)"
if [[ -n "$OLD_IMAGES" ]]; then
  echo "$OLD_IMAGES" | xargs -r docker rmi >/dev/null 2>&1 || true
fi
