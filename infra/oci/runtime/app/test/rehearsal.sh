#!/usr/bin/env bash
# End-to-end local Docker rehearsal of the ILEAD 2027 onsite app canary release system.
# Runs in its own isolated Docker network and cleans only its own objects on exit.
set -euo pipefail

START_EPOCH="$(date -u +%s)"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_RUNTIME_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
RELEASE_SH="${APP_RUNTIME_DIR}/scripts/release.sh"

RUN_ID="reh$$"
WORK_DIR="$(mktemp -d "${APP_RUNTIME_DIR}/.rehearsal-${RUN_ID}.XXXXXX")"
APP_NETWORK="ilead-app-${RUN_ID}-net"
APP_COMPOSE_PROJECT="ilead-app-${RUN_ID}"
APP_CONTAINER_PREFIX="ilead-${RUN_ID}"
APP_PROXY_ALIAS="app-prod-${RUN_ID}-proxy"
PROXY_CTR="${APP_CONTAINER_PREFIX}-prod-proxy"

export APP_ROOT="${APP_RUNTIME_DIR}"
export APP_STATE_DIR="${WORK_DIR}/state"
export APP_COMPOSE_FILE="${APP_RUNTIME_DIR}/compose.yml"
export APP_COMPOSE_PROJECT
export APP_CONTAINER_PREFIX
export APP_NETWORK
export APP_ENV_FILE="${WORK_DIR}/prod.env"
export APP_PROXY_ALIAS
export BACKUP_CMD="touch '${WORK_DIR}/backup.ok'"
export SKIP_PULL=1
export HEARTBEAT_SEC=1
export STARTUP_TIMEOUT_SEC=30

BASE_IMG="ilead-app-${RUN_ID}:base"
STUB_TAGS=(v1 v2-good v3-5xx v4-slow v5-crash v6-ce v7-hold v8-kill)

# shellcheck disable=SC2317
cleanup() {
  local rc=$?
  echo "[rehearsal] Cleaning up ${RUN_ID}..."
  if [[ -f "${APP_STATE_DIR}/state.env" ]]; then
    local wpid
    wpid="$(awk -F= '/^WATCHER_PID=/{gsub(/'\''|"/,"",$2); print $2}' "${APP_STATE_DIR}/state.env" 2>/dev/null || true)"
    if [[ -n "${wpid}" ]]; then kill "${wpid}" 2>/dev/null || true; fi
  fi
  docker rm -f \
    "${APP_CONTAINER_PREFIX}-prod-blue" \
    "${APP_CONTAINER_PREFIX}-prod-green" \
    "${PROXY_CTR}" >/dev/null 2>&1 || true
  docker network rm "${APP_NETWORK}" >/dev/null 2>&1 || true
  for t in "${STUB_TAGS[@]}"; do
    docker rmi -f "ilead-app-${RUN_ID}:${t}" >/dev/null 2>&1 || true
  done
  docker rmi -f "${BASE_IMG}" >/dev/null 2>&1 || true
  rm -f "${WORK_DIR}/prod.env" "${WORK_DIR}/backup.ok" \
    "${WORK_DIR}/docker-cfg/config.json" \
    "${WORK_DIR}/stub/server.mjs" "${WORK_DIR}/stub/Dockerfile" \
    "${APP_STATE_DIR}"/* "${APP_STATE_DIR}"/nginx/* "${APP_STATE_DIR}"/public/* 2>/dev/null || true
  rmdir "${WORK_DIR}/docker-cfg" "${WORK_DIR}/stub" \
    "${APP_STATE_DIR}/nginx" "${APP_STATE_DIR}/public" "${APP_STATE_DIR}" \
    "${WORK_DIR}" 2>/dev/null || true
  exit "${rc}"
}
trap cleanup EXIT

# Use a clean temporary DOCKER_CONFIG if pulling base images fails with the host's credential helper.
ensure_image() {
  local img="$1"
  if docker image inspect "${img}" >/dev/null 2>&1; then
    return 0
  fi
  if docker pull "${img}" >/dev/null 2>&1; then
    return 0
  fi
  mkdir -p "${WORK_DIR}/docker-cfg"
  printf '{}\n' > "${WORK_DIR}/docker-cfg/config.json"
  export DOCKER_CONFIG="${WORK_DIR}/docker-cfg"
  docker pull "${img}" >/dev/null
}

ensure_image "nginx:1.27-alpine"
ensure_image "node:24-slim"

printf 'NODE_ENV=production\nPORT=8090\n' > "${APP_ENV_FILE}"
docker network create "${APP_NETWORK}" >/dev/null

# Build tiny stub server base image
mkdir -p "${WORK_DIR}/stub"
cat > "${WORK_DIR}/stub/server.mjs" <<'JS'
import http from "node:http";

const version = process.env.STUB_VERSION || "dev";
const mode = process.env.STUB_MODE || "good";
let reqCount = 0;

if (mode === "crash") {
  setTimeout(() => {
    console.error("stub intentional crash");
    process.exit(1);
  }, 2500);
}

const server = http.createServer((req, res) => {
  const url = (req.url || "/").split("?")[0];
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Stub-Version", version);

  if (url === "/api/app/health") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ ok: true, version }));
    return;
  }
  if (url === "/api/app/ready") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (url === "/api/app/bootstrap") {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "unauthorized" }));
    return;
  }
  if (url === "/api/app/client-errors" && req.method === "POST") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (url === "/sw.js") {
    res.writeHead(200, { "Content-Type": "application/javascript", "Cache-Control": "no-cache" });
    res.end("// sw " + version + "\n");
    return;
  }
  if (url === `/assets/${version}.js`) {
    res.writeHead(200, {
      "Content-Type": "application/javascript",
      "Cache-Control": "public, max-age=31536000, immutable"
    });
    res.end(`console.log("${version}");\n`);
    return;
  }
  if (url.startsWith("/assets/")) {
    res.writeHead(404);
    res.end("not found");
    return;
  }
  if (url === "/work") {
    reqCount++;
    if (mode === "5xx" && reqCount % 2 === 0) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("boom");
      return;
    }
    if (mode === "slow") {
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end(`ok:${version}`);
      }, 300);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end(`ok:${version}`);
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><script src="/assets/${version}.js"></script><h1>${version}</h1>`);
});

server.listen(8090, "0.0.0.0");
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
JS

cat > "${WORK_DIR}/stub/Dockerfile" <<'DOCKERFILE'
FROM node:24-slim
WORKDIR /app
COPY server.mjs ./
USER 1000:1000
EXPOSE 8090
HEALTHCHECK --interval=1s --timeout=2s --start-period=1s --retries=15 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8090/api/app/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.mjs"]
DOCKERFILE

echo "[rehearsal] Building stub images..."
docker build -q -t "${BASE_IMG}" "${WORK_DIR}/stub" >/dev/null

make_stub() {
  local tag="$1"
  local mode="$2"
  docker build -q -t "ilead-app-${RUN_ID}:${tag}" - <<EOF >/dev/null
FROM ${BASE_IMG}
ENV STUB_VERSION=${tag} STUB_MODE=${mode}
EOF
}

make_stub v1 good
make_stub v2-good good
make_stub v3-5xx 5xx
make_stub v4-slow slow
make_stub v5-crash crash
make_stub v6-ce good
make_stub v7-hold good
make_stub v8-kill good

proxy_get() {
  local path="$1"
  local cookie="${2:-}"
  if [[ -n "${cookie}" ]]; then
    docker exec "${PROXY_CTR}" wget -q -S -T 5 --header="Cookie: ${cookie}" -O - "http://127.0.0.1:8080${path}" 2>&1 || true
  else
    docker exec "${PROXY_CTR}" wget -q -S -T 5 -O - "http://127.0.0.1:8080${path}" 2>&1 || true
  fi
}

proxy_post() {
  local path="$1"
  local cookie="${2:-}"
  if [[ -n "${cookie}" ]]; then
    docker exec "${PROXY_CTR}" wget -q -T 5 --header="Cookie: ${cookie}" --post-data='{"msg":"err"}' -O /dev/null "http://127.0.0.1:8080${path}" 2>/dev/null || true
  else
    docker exec "${PROXY_CTR}" wget -q -T 5 --post-data='{"msg":"err"}' -O /dev/null "http://127.0.0.1:8080${path}" 2>/dev/null || true
  fi
}

rel_field() {
  local field="$1"
  local json
  json="$(cat "${APP_STATE_DIR}/public/release.json")"
  printf '%s' "${json}" | sed -n "s/.*\"${field}\":\"\([^\"]*\)\".*/\1/p"
}

wait_state() {
  local want="$1"
  local timeout="${2:-25}"
  local deadline=$(( $(date -u +%s) + timeout ))
  while (( $(date -u +%s) < deadline )); do
    local st
    st="$(rel_field state)"
    if [[ "${st}" == "${want}" ]]; then
      return 0
    fi
    sleep 1
  done
  echo "FAIL: expected state=${want}, got state=$(rel_field state) json=$(cat "${APP_STATE_DIR}/public/release.json")" >&2
  return 1
}

assert_eq() {
  local got="$1" want="$2" msg="$3"
  if [[ "${got}" != "${want}" ]]; then
    echo "FAIL: ${msg} (got='${got}', want='${want}')" >&2
    exit 1
  fi
}

drive_work() {
  local count="$1"
  local ring="${2:-}"
  local hdr=""
  [[ -n "${ring}" ]] && hdr="--header=Cookie: il_ring=${ring}"
  docker exec "${PROXY_CTR}" sh -c "
    i=0
    while [ \$i -lt ${count} ]; do
      wget -q -T 5 ${hdr:+\"${hdr}\"} --header=\"Cookie: il_rel=drv-\$i\" -O /dev/null http://127.0.0.1:8080/work 2>/dev/null || true
      i=\$((i + 1))
    done
  "
}

echo "[rehearsal] 1. First release (v1 -> straight to 100%)..."
"${RELEASE_SH}" prod start "ilead-app-${RUN_ID}:v1" v1
assert_eq "$(rel_field state)" "done" "first release state"
assert_eq "$(rel_field stable)" "v1" "first release stable"
[[ -f "${WORK_DIR}/backup.ok" ]] || { echo "FAIL: pre-release backup hook did not run" >&2; exit 1; }
REL_HDRS="$(proxy_get /release.json)"
printf '%s' "${REL_HDRS}" | grep -qi "Cache-Control: no-store" || { echo "FAIL: /release.json missing no-store" >&2; exit 1; }

echo "[rehearsal] 2. Good release (v2-good) + sticky cookie + split share + Set-Cookie + asset fallback..."
CANARY_STEPS="30:4 100:2" MIN_CANARY_REQUESTS=15 LOW_TRAFFIC=probe \
  "${RELEASE_SH}" prod start "ilead-app-${RUN_ID}:v2-good" v2-good
assert_eq "$(rel_field state)" "rolling" "v2-good rolling"

# Verify Set-Cookie behavior: absent -> sets il_rel; present -> no Set-Cookie; /assets/ -> never Set-Cookie
NO_CK="$(proxy_get /work)"
printf '%s' "${NO_CK}" | grep -qi "Set-Cookie: il_rel=.*HttpOnly; Secure; SameSite=Lax" \
  || { echo "FAIL: missing Set-Cookie il_rel when absent" >&2; exit 1; }
HAS_CK="$(proxy_get /work "il_rel=fixed-cookie-1")"
if printf '%s' "${HAS_CK}" | grep -qi "Set-Cookie:"; then
  echo "FAIL: unexpected Set-Cookie when il_rel already present" >&2
  exit 1
fi
ASSET_RESP="$(proxy_get /assets/v1.js "il_ring=canary")"
printf '%s' "${ASSET_RESP}" | grep -q 'console.log("v1");' \
  || { echo "FAIL: /assets/v1.js fallback from canary to stable failed" >&2; exit 1; }
if printf '%s' "${ASSET_RESP}" | grep -qi "Set-Cookie:"; then
  echo "FAIL: unexpected Set-Cookie on /assets/" >&2
  exit 1
fi
MISS_RESP="$(proxy_get /assets/does-not-exist.js "il_ring=canary")"
printf '%s' "${MISS_RESP}" | grep -q "404" \
  || { echo "FAIL: missing asset did not return 404" >&2; exit 1; }

# Verify /_ring/canary and /_ring/off (raw HTTP via nc so we inspect the 302 headers directly)
RING_ON="$(docker exec "${PROXY_CTR}" sh -c 'printf "GET /_ring/canary HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n" | nc 127.0.0.1 8080')"
printf '%s' "${RING_ON}" | grep -qi "Set-Cookie: il_ring=canary" \
  || { echo "FAIL: /_ring/canary did not set cookie: ${RING_ON}" >&2; exit 1; }
printf '%s' "${RING_ON}" | grep -qi "302" \
  || { echo "FAIL: /_ring/canary did not redirect 302: ${RING_ON}" >&2; exit 1; }
RING_OFF="$(docker exec "${PROXY_CTR}" sh -c 'printf "GET /_ring/off HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n" | nc 127.0.0.1 8080')"
printf '%s' "${RING_OFF}" | grep -qi "Set-Cookie: il_ring=;.*Max-Age=0" \
  || { echo "FAIL: /_ring/off did not clear cookie: ${RING_OFF}" >&2; exit 1; }

# Verify sticky cookie + split share near 30% across 50 unique cookies
SPLIT_RES="$(docker exec "${PROXY_CTR}" sh -c '
  canary=0
  total=50
  i=1
  while [ $i -le $total ]; do
    a="$(wget -q -T 3 --header="Cookie: il_rel=sticky-$i" -O - http://127.0.0.1:8080/work)"
    b="$(wget -q -T 3 --header="Cookie: il_rel=sticky-$i" -O - http://127.0.0.1:8080/work)"
    if [ "$a" != "$b" ]; then
      echo "NON_STICKY $i $a $b"
      exit 1
    fi
    if [ "$a" = "ok:v2-good" ]; then
      canary=$((canary + 1))
    fi
    i=$((i + 1))
  done
  echo "OK $canary $total"
')"
echo "[rehearsal]   sticky check: ${SPLIT_RES}"
CANARY_HITS="$(awk '{print $2}' <<< "${SPLIT_RES}")"
if (( CANARY_HITS < 5 || CANARY_HITS > 28 )); then
  echo "FAIL: canary share ${CANARY_HITS}/50 far from 30% target" >&2
  exit 1
fi

# Drive traffic through step 1 (30%) and step 2 (100%) until promoted
for _ in 1 2 3 4 5 6; do
  [[ "$(rel_field state)" == "done" ]] && break
  drive_work 30
  sleep 1
done
wait_state "done" 20
assert_eq "$(rel_field stable)" "v2-good" "v2-good promoted stable"
# Verify old slot (blue) stays running
BLUE_ST="$(docker inspect -f '{{.State.Status}}' "${APP_CONTAINER_PREFIX}-prod-blue")"
assert_eq "${BLUE_ST}" "running" "old slot blue stays running after promotion"

echo "[rehearsal] 3. 5xx release (v3-5xx -> auto abort)..."
CANARY_STEPS="50:15" MIN_CANARY_REQUESTS=100 \
  "${RELEASE_SH}" prod start "ilead-app-${RUN_ID}:v3-5xx" v3-5xx
drive_work 20 canary
wait_state aborted 15
assert_eq "$(rel_field stable)" "v2-good" "v3-5xx kept stable v2-good"

echo "[rehearsal] 4. Slow release (v4-slow -> auto abort)..."
CANARY_STEPS="50:15" MIN_CANARY_REQUESTS=100 MIN_LATENCY_REQUESTS=12 MAX_P95_MS=150 \
  "${RELEASE_SH}" prod start "ilead-app-${RUN_ID}:v4-slow" v4-slow
drive_work 15 canary
wait_state aborted 15
assert_eq "$(rel_field stable)" "v2-good" "v4-slow kept stable v2-good"

echo "[rehearsal] 5. Crash release (v5-crash -> auto abort)..."
CANARY_STEPS="50:15" MIN_CANARY_REQUESTS=100 \
  "${RELEASE_SH}" prod start "ilead-app-${RUN_ID}:v5-crash" v5-crash
wait_state aborted 15
assert_eq "$(rel_field stable)" "v2-good" "v5-crash kept stable v2-good"

echo "[rehearsal] 6. Client errors release (v6-ce -> auto abort)..."
CANARY_STEPS="50:15" MIN_CANARY_REQUESTS=100 \
  "${RELEASE_SH}" prod start "ilead-app-${RUN_ID}:v6-ce" v6-ce
for _ in 1 2 3 4 5 6; do
  proxy_post /api/app/client-errors "il_ring=canary"
done
wait_state aborted 15
assert_eq "$(rel_field stable)" "v2-good" "v6-ce kept stable v2-good"

echo "[rehearsal] 7. Low traffic hold + manual promote (v7-hold)..."
CANARY_STEPS="30:2 100:2" MIN_CANARY_REQUESTS=500 LOW_TRAFFIC=hold \
  "${RELEASE_SH}" prod start "ilead-app-${RUN_ID}:v7-hold" v7-hold
wait_state held 15
"${RELEASE_SH}" prod promote
assert_eq "$(rel_field state)" "done" "manual promote state"
assert_eq "$(rel_field stable)" "v7-hold" "manual promote stable"

echo "[rehearsal] 8. Killed watcher detection + abort (v8-kill)..."
CANARY_STEPS="30:30" MIN_CANARY_REQUESTS=500 \
  "${RELEASE_SH}" prod start "ilead-app-${RUN_ID}:v8-kill" v8-kill
WPID="$(awk -F= '/^WATCHER_PID=/{gsub(/'\''|"/,"",$2); print $2}' "${APP_STATE_DIR}/state.env")"
kill -9 "${WPID}" 2>/dev/null || true
sleep 1
set +e
"${RELEASE_SH}" prod status >/dev/null 2>&1
STATUS_RC=$?
set -e
assert_eq "${STATUS_RC}" "3" "status must detect dead watcher (exit 3)"
"${RELEASE_SH}" prod abort "detected dead watcher"
assert_eq "$(rel_field state)" "aborted" "aborted after dead watcher"

echo "[rehearsal] 9. Rollback (restarts stopped previous slot v2-good)..."
# Previous slot of v7-hold is green (v2-good); stop it first to verify rollback restarts it.
docker stop "${APP_CONTAINER_PREFIX}-prod-green" >/dev/null
"${RELEASE_SH}" prod rollback
assert_eq "$(rel_field state)" "rolled_back" "rollback state"
assert_eq "$(rel_field stable)" "v2-good" "rollback stable"
RB_BODY="$(docker exec "${PROXY_CTR}" wget -q -T 5 -O - http://127.0.0.1:8080/work)"
assert_eq "${RB_BODY}" "ok:v2-good" "rollback traffic served by v2-good"

ELAPSED=$(( $(date -u +%s) - START_EPOCH ))
echo "[rehearsal] ALL 9 SCENARIOS PASSED in ${ELAPSED}s!"
if (( ELAPSED > 120 )); then
  echo "FAIL: rehearsal took ${ELAPSED}s (>120s budget)" >&2
  exit 1
fi
