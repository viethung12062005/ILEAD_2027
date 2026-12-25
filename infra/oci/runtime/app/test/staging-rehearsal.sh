#!/usr/bin/env bash
# Rehearsal of the staging path for CI: prepare twice, check the push keys, release, smoke test.
# Uses its own network, its own throwaway database and a temporary folder. Usage: staging-rehearsal.sh <local image> <version>
set -euo pipefail
R="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../../.." && pwd)"
IMAGE="${1:?local image}"; VERSION="${2:?version}"
NET=ilead-prov-net; DB=ilead-prov-db; PFX=ilead-prov
W="$(mktemp -d)"
export APP_ROOT="$W/app" APP_NETWORK=$NET DB_CONTAINER=$DB SKIP_PULL=1 MIN_FREE_MB=100
export APP_CONTAINER_PREFIX=$PFX APP_COMPOSE_PROJECT=ilead-prov CANARY_STEPS="100:3" HEARTBEAT_SEC=1
clean() { docker rm -f $DB $PFX-staging-blue $PFX-staging-green $PFX-staging-proxy >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; }
trap clean EXIT; clean
docker network create $NET >/dev/null
docker run -d --name $DB --network $NET --network-alias db-staging -e POSTGRES_USER=ilead_staging -e POSTGRES_PASSWORD=x -e POSTGRES_DB=ilead_staging postgres:17-alpine >/dev/null
for _ in $(seq 40); do docker exec $DB pg_isready -h 127.0.0.1 -U ilead_staging >/dev/null 2>&1 && break; sleep 0.5; done
bash "$R"/infra/oci/runtime/app/scripts/provision.sh staging "$IMAGE"
echo "--- env keys"; cut -d= -f1 "$APP_ROOT/env/staging.env" | grep -v '^#' | tr '\n' ' '; stat -c %a "$APP_ROOT/env/staging.env"
H1="$(sha256sum < "$APP_ROOT/env/staging.env")"
echo "--- second run"; bash "$R"/infra/oci/runtime/app/scripts/provision.sh staging "$IMAGE"
[[ "$H1" == "$(sha256sum < "$APP_ROOT/env/staging.env")" ]] || { echo "FAIL: the second run changed the env file" >&2; exit 1; }
echo "--- key check"
# shellcheck disable=SC2016
docker run --rm --env-file "$APP_ROOT/env/staging.env" "$IMAGE" node -e 'const w=require("/app/node_modules/web-push"),c=require("crypto"),e=process.env;w.setVapidDetails(e.VAPID_SUBJECT,e.VAPID_PUBLIC_KEY,e.VAPID_PRIVATE_KEY);const d=c.createECDH("prime256v1");d.setPrivateKey(Buffer.from(e.VAPID_PRIVATE_KEY,"base64url"));if(d.getPublicKey("base64url")!==e.VAPID_PUBLIC_KEY)throw new Error("push keys do not match")'
echo "--- release"; bash "$R"/infra/oci/runtime/app/scripts/release.sh staging start "$IMAGE" "$VERSION"
for _ in $(seq 40); do grep -q '"state":"done"' "$APP_ROOT/state/staging/public/release.json" && break; sleep 1; done
cat "$APP_ROOT/state/staging/public/release.json"
docker run --rm --network $NET -v "$R/app/scripts:/s:ro" node:24-slim node /s/smoke.mjs http://app-staging-proxy:8080 --version "$VERSION"
docker exec $DB psql -U ilead_staging -Atc "select count(*)>100 from app.participants" | grep -qx t
docker logs $PFX-staging-blue 2>&1 | tail -8
