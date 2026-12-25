#!/usr/bin/env bash
# Canary release controller for the ILEAD 2027 onsite app.
# Usage:
#   release.sh <prod|staging> start <image> <version>
#   release.sh <prod|staging> status
#   release.sh <prod|staging> promote
#   release.sh <prod|staging> abort [reason]
#   release.sh <prod|staging> rollback
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_ROOT="${APP_ROOT:-$(cd "${SCRIPT_DIR}/.." && pwd)}"

ENV_NAME="${1:-}"
CMD="${2:-}"
shift 2 || true

if [[ "${ENV_NAME}" != "prod" && "${ENV_NAME}" != "staging" ]]; then
  echo "Usage: $0 <prod|staging> <start|status|promote|abort|rollback> [args...]" >&2
  exit 2
fi

if [[ -z "${CMD}" ]]; then
  echo "Usage: $0 <prod|staging> <start|status|promote|abort|rollback> [args...]" >&2
  exit 2
fi

STATE_DIR="${APP_STATE_DIR:-${APP_ROOT}/state/${ENV_NAME}}"
NGINX_DIR="${STATE_DIR}/nginx"
PUBLIC_DIR="${STATE_DIR}/public"
LOCK_FILE="${STATE_DIR}/lock"
STATE_FILE="${STATE_DIR}/state.env"
IMAGES_ENV="${STATE_DIR}/images.env"
WATCHER_LOG="${STATE_DIR}/watcher.log"

COMPOSE_FILE="${APP_COMPOSE_FILE:-${APP_ROOT}/compose.yml}"
COMPOSE_PROJECT="${APP_COMPOSE_PROJECT:-ilead-app-${ENV_NAME}}"
CONTAINER_PREFIX="${APP_CONTAINER_PREFIX:-ilead-app}"
APP_NETWORK="${APP_NETWORK:-ilead-net}"
APP_ENV_FILE="${APP_ENV_FILE:-${APP_ROOT}/env/${ENV_NAME}.env}"
PROXY_ALIAS="${APP_PROXY_ALIAS:-app-${ENV_NAME}-proxy}"

PROXY_CONTAINER="${CONTAINER_PREFIX}-${ENV_NAME}-proxy"

if [[ "${ENV_NAME}" == "staging" ]]; then
  DEFAULT_STEPS="100:20"
else
  DEFAULT_STEPS="10:600 30:600 60:600 100:900"
fi

CANARY_STEPS="${CANARY_STEPS:-${DEFAULT_STEPS}}"
LOW_TRAFFIC="${LOW_TRAFFIC:-probe}"
MIN_CANARY_REQUESTS="${MIN_CANARY_REQUESTS:-150}"
MAX_5XX_COUNT="${MAX_5XX_COUNT:-3}"
MAX_5XX_RATE="${MAX_5XX_RATE:-0.01}"
MAX_5XX_RATIO="${MAX_5XX_RATIO:-2.0}"
MIN_LATENCY_REQUESTS="${MIN_LATENCY_REQUESTS:-50}"
MAX_P95_MS="${MAX_P95_MS:-800}"
MAX_P95_RATIO="${MAX_P95_RATIO:-1.5}"
MAX_CLIENT_ERRORS="${MAX_CLIENT_ERRORS:-5}"
MAX_CLIENT_ERROR_RATIO="${MAX_CLIENT_ERROR_RATIO:-2.0}"
PROBE_FAIL_LIMIT="${PROBE_FAIL_LIMIT:-3}"
HEARTBEAT_SEC="${HEARTBEAT_SEC:-10}"
STARTUP_TIMEOUT_SEC="${STARTUP_TIMEOUT_SEC:-90}"
SKIP_PULL="${SKIP_PULL:-0}"

mkdir -p "${STATE_DIR}" "${NGINX_DIR}" "${PUBLIC_DIR}"
touch "${IMAGES_ENV}"

log() {
  printf '[app-release:%s] %s %s\n' "${ENV_NAME}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

now_iso() {
  date -u +%Y-%m-%dT%H:%M:%SZ
}

now_epoch() {
  date -u +%s
}

json_escape() {
  printf '%s' "$1" | tr '\r\n\t' '   ' | sed 's/\\/\\\\/g; s/"/\\"/g'
}

validate_image() {
  local img="$1"
  if [[ ! "${img}" =~ ^[a-zA-Z0-9._/:@-]{1,256}$ ]] || [[ "${img}" == -* ]]; then
    echo "Invalid image reference: ${img}" >&2
    exit 2
  fi
}

validate_version() {
  local ver="$1"
  if [[ ! "${ver}" =~ ^[a-zA-Z0-9._+-]{1,64}$ ]]; then
    echo "Invalid version: ${ver}" >&2
    exit 2
  fi
}

slot_container() {
  printf '%s-%s-%s' "${CONTAINER_PREFIX}" "${ENV_NAME}" "$1"
}

slot_upstream() {
  printf 'app-%s-%s:8090' "${ENV_NAME}" "$1"
}

other_slot() {
  if [[ "$1" == "blue" ]]; then
    printf 'green'
  else
    printf 'blue'
  fi
}

dc() {
  APP_ENV="${ENV_NAME}" \
  APP_ENV_FILE="${APP_ENV_FILE}" \
  APP_STATE_DIR="${STATE_DIR}" \
  APP_CONTAINER_PREFIX="${CONTAINER_PREFIX}" \
  APP_PROXY_ALIAS="${PROXY_ALIAS}" \
  APP_NETWORK="${APP_NETWORK}" \
  docker compose -p "${COMPOSE_PROJECT}" -f "${COMPOSE_FILE}" --env-file "${IMAGES_ENV}" "$@"
}

set_slot_image() {
  local slot="$1"
  local img="$2"
  local key="APP_BLUE_IMAGE"
  [[ "${slot}" == "green" ]] && key="APP_GREEN_IMAGE"
  local tmp
  tmp="$(mktemp "${STATE_DIR}/.images.XXXXXX")"
  grep -v "^${key}=" "${IMAGES_ENV}" > "${tmp}" || true
  printf '%s=%s\n' "${key}" "${img}" >> "${tmp}"
  mv -f "${tmp}" "${IMAGES_ENV}"
}

# State defaults
STATE="idle"
PERCENT="0"
STABLE_SLOT=""
CANARY_SLOT=""
STABLE_VERSION=""
CANARY_VERSION=""
STABLE_IMAGE=""
CANARY_IMAGE=""
PREV_SLOT=""
PREV_VERSION=""
PREV_IMAGE=""
BASIS=""
REASON=""
UPDATED_AT=""
STEP_INDEX="0"
STEP_STARTED_EPOCH="0"
STEP_STARTED_ISO=""
WATCHER_PID=""
INITIAL_RESTARTS="0"
CONSEC_PROBE_FAILS="0"

load_state() {
  STATE="idle"
  PERCENT="0"
  STABLE_SLOT=""
  CANARY_SLOT=""
  STABLE_VERSION=""
  CANARY_VERSION=""
  STABLE_IMAGE=""
  CANARY_IMAGE=""
  PREV_SLOT=""
  PREV_VERSION=""
  PREV_IMAGE=""
  BASIS=""
  REASON=""
  UPDATED_AT=""
  STEP_INDEX="0"
  STEP_STARTED_EPOCH="0"
  STEP_STARTED_ISO=""
  WATCHER_PID=""
  INITIAL_RESTARTS="0"
  CONSEC_PROBE_FAILS="0"
  if [[ -f "${STATE_FILE}" ]]; then
    # shellcheck disable=SC1090
    source "${STATE_FILE}"
  fi
}

save_state() {
  UPDATED_AT="$(now_iso)"
  local tmp
  tmp="$(mktemp "${STATE_DIR}/.state.XXXXXX")"
  {
    printf 'STATE=%q\n' "${STATE}"
    printf 'PERCENT=%q\n' "${PERCENT}"
    printf 'STABLE_SLOT=%q\n' "${STABLE_SLOT}"
    printf 'CANARY_SLOT=%q\n' "${CANARY_SLOT}"
    printf 'STABLE_VERSION=%q\n' "${STABLE_VERSION}"
    printf 'CANARY_VERSION=%q\n' "${CANARY_VERSION}"
    printf 'STABLE_IMAGE=%q\n' "${STABLE_IMAGE}"
    printf 'CANARY_IMAGE=%q\n' "${CANARY_IMAGE}"
    printf 'PREV_SLOT=%q\n' "${PREV_SLOT}"
    printf 'PREV_VERSION=%q\n' "${PREV_VERSION}"
    printf 'PREV_IMAGE=%q\n' "${PREV_IMAGE}"
    printf 'BASIS=%q\n' "${BASIS}"
    printf 'REASON=%q\n' "${REASON}"
    printf 'UPDATED_AT=%q\n' "${UPDATED_AT}"
    printf 'STEP_INDEX=%q\n' "${STEP_INDEX}"
    printf 'STEP_STARTED_EPOCH=%q\n' "${STEP_STARTED_EPOCH}"
    printf 'STEP_STARTED_ISO=%q\n' "${STEP_STARTED_ISO}"
    printf 'WATCHER_PID=%q\n' "${WATCHER_PID}"
    printf 'INITIAL_RESTARTS=%q\n' "${INITIAL_RESTARTS}"
    printf 'CONSEC_PROBE_FAILS=%q\n' "${CONSEC_PROBE_FAILS}"
  } > "${tmp}"
  mv -f "${tmp}" "${STATE_FILE}"
  write_release_json
}

write_release_json() {
  local ver="${CANARY_VERSION:-${STABLE_VERSION}}"
  if [[ "${STATE}" == "done" || "${STATE}" == "rolled_back" ]]; then
    ver="${STABLE_VERSION}"
  fi
  local pct="${PERCENT:-0}"
  [[ "${pct}" =~ ^[0-9]+$ ]] || pct=0
  local tmp
  tmp="$(mktemp "${PUBLIC_DIR}/.release.XXXXXX")"
  printf '{"env":"%s","state":"%s","percent":%s,"version":"%s","stable":"%s","basis":"%s","reason":"%s","updatedAt":"%s"}\n' \
    "$(json_escape "${ENV_NAME}")" \
    "$(json_escape "${STATE}")" \
    "${pct}" \
    "$(json_escape "${ver}")" \
    "$(json_escape "${STABLE_VERSION}")" \
    "$(json_escape "${BASIS}")" \
    "$(json_escape "${REASON}")" \
    "$(json_escape "${UPDATED_AT}")" \
    > "${tmp}"
  chmod 0644 "${tmp}"
  mv -f "${tmp}" "${PUBLIC_DIR}/release.json"
}

write_routing_conf() {
  local stable_s="$1"
  local canary_s="$2"
  local pct="$3"
  local canary_active="$4"
  local reload_proxy="${5:-1}"

  local stable_up canary_up
  stable_up="$(slot_upstream "${stable_s}")"
  canary_up="$(slot_upstream "${canary_s}")"

  local target="${NGINX_DIR}/routing.conf"
  local backup=""
  if [[ -f "${target}" ]]; then
    backup="$(mktemp "${NGINX_DIR}/.routing.bak.XXXXXX")"
    cp -p "${target}" "${backup}"
  fi

  local tmp
  tmp="$(mktemp "${NGINX_DIR}/.routing.XXXXXX")"
  # shellcheck disable=SC2016
  {
    printf '# Generated by release.sh (%s)\n' "$(now_iso)"
    printf 'split_clients "${rel_key}ilead" $split_slot {\n'
    if [[ "${canary_active}" == "1" && "${pct}" -gt 0 && "${pct}" -lt 100 ]]; then
      printf '  %s%% canary;\n' "${pct}"
      printf '  * stable;\n'
    elif [[ "${canary_active}" == "1" && "${pct}" -ge 100 ]]; then
      printf '  * canary;\n'
    else
      printf '  * stable;\n'
    fi
    printf '}\n\n'

    printf 'map $cookie_il_ring $target_slot {\n'
    if [[ "${canary_active}" == "1" ]]; then
      printf '  "canary" canary;\n'
    fi
    printf '  "stable" stable;\n'
    printf '  default  $split_slot;\n'
    printf '}\n\n'

    printf 'map $target_slot $target_upstream {\n'
    if [[ "${canary_active}" == "1" ]]; then
      printf '  canary  "%s";\n' "${canary_up}"
    fi
    printf '  default "%s";\n' "${stable_up}"
    printf '}\n\n'

    printf 'map $target_slot $fallback_upstream {\n'
    if [[ "${canary_active}" == "1" ]]; then
      printf '  canary  "%s";\n' "${stable_up}"
      printf '  default "%s";\n' "${canary_up}"
    else
      printf '  default "%s";\n' "${canary_up}"
    fi
    printf '}\n'
  } > "${tmp}"
  chmod 0644 "${tmp}"
  mv -f "${tmp}" "${target}"

  if [[ "${reload_proxy}" == "1" ]]; then
    if ! docker exec "${PROXY_CONTAINER}" nginx -t >/dev/null 2>&1; then
      log "ERROR: nginx -t failed; restoring previous routing.conf" >&2
      if [[ -n "${backup}" && -f "${backup}" ]]; then
        mv -f "${backup}" "${target}"
      fi
      return 1
    fi
    docker exec "${PROXY_CONTAINER}" nginx -s reload >/dev/null
  fi

  [[ -n "${backup}" ]] && rm -f "${backup}"
  return 0
}

container_running() {
  local name="$1"
  local st
  st="$(docker inspect -f '{{.State.Status}}' "${name}" 2>/dev/null || echo missing)"
  [[ "${st}" == "running" ]]
}

container_health() {
  local name="$1"
  docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${name}" 2>/dev/null || echo missing
}

container_restarts() {
  local name="$1"
  docker inspect -f '{{.RestartCount}}' "${name}" 2>/dev/null || echo 0
}

wait_healthy() {
  local name="$1"
  local timeout="${2:-${STARTUP_TIMEOUT_SEC}}"
  local deadline=$(( $(now_epoch) + timeout ))
  while (( $(now_epoch) < deadline )); do
    local st
    st="$(container_health "${name}")"
    if [[ "${st}" == "healthy" ]]; then
      return 0
    fi
    if [[ "${st}" == "exited" || "${st}" == "dead" || "${st}" == "missing" ]]; then
      log "ERROR: ${name} stopped during startup (status=${st})" >&2
      docker logs --tail 30 "${name}" >&2 || true
      return 1
    fi
    sleep 1
  done
  log "ERROR: ${name} did not become healthy within ${timeout}s" >&2
  docker logs --tail 30 "${name}" >&2 || true
  return 1
}

probe_slot() {
  local ring="$1"
  local expected_version="$2"
  local hdr="Cookie: il_ring=${ring}"
  docker exec "${PROXY_CONTAINER}" wget -q -T 4 --header="${hdr}" -O /dev/null "http://127.0.0.1:8080/" 2>/dev/null || return 1
  docker exec "${PROXY_CONTAINER}" wget -q -T 4 --header="${hdr}" -O /dev/null "http://127.0.0.1:8080/api/app/ready" 2>/dev/null || return 1
  local health
  health="$(docker exec "${PROXY_CONTAINER}" wget -q -T 4 --header="${hdr}" -O - "http://127.0.0.1:8080/api/app/health" 2>/dev/null)" || return 1
  if ! grep -Eq "\"version\"[[:space:]]*:[[:space:]]*\"${expected_version}\"" <<< "${health}"; then
    return 1
  fi
  return 0
}

kill_watcher() {
  local pid="${WATCHER_PID:-}"
  if [[ -n "${pid}" && "${pid}" != "$$" ]]; then
    if kill -0 "${pid}" 2>/dev/null; then
      kill "${pid}" 2>/dev/null || true
    fi
  fi
  WATCHER_PID=""
}

run_pre_release_backup() {
  if [[ "${ENV_NAME}" != "prod" ]]; then
    return 0
  fi
  if [[ -n "${BACKUP_CMD:-}" ]]; then
    log "Running custom pre-release backup hook..."
    bash -c "${BACKUP_CMD}"
    return 0
  fi
  local db_container="${PROD_DB_CONTAINER:-ilead-db-prod}"
  local db_user="${PROD_DB_USER:-ilead}"
  local db_name="${PROD_DB_NAME:-ilead}"
  local backup_dir="${ILEAD_DATA_DIR:-/opt/shp/ilead}/backups"
  local stamp
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "${backup_dir}"
  chmod 0700 "${backup_dir}"
  local out="${backup_dir}/ilead_prod_pre_release_${stamp}.dump"
  log "Backing up ${db_container} -> ${out}"
  docker exec "${db_container}" pg_dump -U "${db_user}" -d "${db_name}" -Fc --no-owner --no-privileges > "${out}"
  chmod 0600 "${out}"
}

pull_image_if_needed() {
  local img="$1"
  if [[ "${SKIP_PULL}" == "1" ]]; then
    docker image inspect "${img}" >/dev/null 2>&1 || {
      echo "Image not found locally (SKIP_PULL=1): ${img}" >&2
      exit 1
    }
    return 0
  fi
  if [[ "${img}" == */* ]]; then
    log "Pulling ${img}..."
    docker pull "${img}" >/dev/null
  else
    docker image inspect "${img}" >/dev/null 2>&1 || {
      echo "Local image not found: ${img}" >&2
      exit 1
    }
  fi
}

parse_step() {
  local idx="$1"
  local -a arr=()
  read -r -a arr <<< "${CANARY_STEPS}"
  if (( idx >= ${#arr[@]} )); then
    return 1
  fi
  printf '%s' "${arr[${idx}]}"
}

step_count() {
  local -a arr=()
  read -r -a arr <<< "${CANARY_STEPS}"
  printf '%d' "${#arr[@]}"
}

# Parse nginx metric logs since STEP_STARTED_ISO using mawk-compatible awk.
# Prints: canary_req canary_5xx canary_p95_ms canary_lat_n canary_ce stable_req stable_5xx stable_p95_ms stable_lat_n stable_ce
collect_metrics() {
  local since_iso="$1"
  docker logs --since "${since_iso}" "${PROXY_CONTAINER}" 2>/dev/null | awk '
    function shell_sort(arr, n,    gap, i, j, tmp) {
      gap = int(n / 2)
      while (gap > 0) {
        for (i = gap + 1; i <= n; i++) {
          tmp = arr[i]
          j = i
          while (j > gap && arr[j - gap] > tmp) {
            arr[j] = arr[j - gap]
            j -= gap
          }
          arr[j] = tmp
        }
        gap = int(gap / 2)
      }
    }
    function p95(arr, n,    idx) {
      if (n <= 0) return 0
      shell_sort(arr, n)
      idx = int((95 * n + 99) / 100)
      if (idx < 1) idx = 1
      if (idx > n) idx = n
      return arr[idx]
    }
    $1 == "rel" && ($3 == "canary" || $3 == "stable") {
      slot = $3
      code = $4 + 0
      method = $5
      urt = $6
      uri = $7
      if (slot == "canary") {
        c_req++
        if (code >= 500 && code < 600) c_5xx++
        if (method == "POST" && uri == "/api/app/client-errors") c_ce++
        if (urt ~ /^[0-9]+(\.[0-9]+)?$/) {
          c_lat_n++
          c_lat[c_lat_n] = urt * 1000.0
        }
      } else {
        s_req++
        if (code >= 500 && code < 600) s_5xx++
        if (method == "POST" && uri == "/api/app/client-errors") s_ce++
        if (urt ~ /^[0-9]+(\.[0-9]+)?$/) {
          s_lat_n++
          s_lat[s_lat_n] = urt * 1000.0
        }
      }
    }
    END {
      printf "%d %d %.2f %d %d %d %d %.2f %d %d\n", \
        c_req + 0, c_5xx + 0, p95(c_lat, c_lat_n + 0), c_lat_n + 0, c_ce + 0, \
        s_req + 0, s_5xx + 0, p95(s_lat, s_lat_n + 0), s_lat_n + 0, s_ce + 0
    }
  '
}

evaluate_gates() {
  local metrics="$1"
  awk \
    -v max_5xx_cnt="${MAX_5XX_COUNT}" \
    -v max_5xx_rate="${MAX_5XX_RATE}" \
    -v max_5xx_ratio="${MAX_5XX_RATIO}" \
    -v min_lat_req="${MIN_LATENCY_REQUESTS}" \
    -v max_p95_ms="${MAX_P95_MS}" \
    -v max_p95_ratio="${MAX_P95_RATIO}" \
    -v max_ce="${MAX_CLIENT_ERRORS}" \
    -v max_ce_ratio="${MAX_CLIENT_ERROR_RATIO}" \
    '
    {
      c_req=$1+0; c_5xx=$2+0; c_p95=$3+0; c_ln=$4+0; c_ce=$5+0
      s_req=$6+0; s_5xx=$7+0; s_p95=$8+0; s_ln=$9+0; s_ce=$10+0

      if (c_req > 0) {
        c_5xx_rate = c_5xx / c_req
        s_5xx_rate = (s_req > 0) ? (s_5xx / s_req) : 0
        if (c_5xx >= max_5xx_cnt && c_5xx_rate > max_5xx_rate && c_5xx_rate > max_5xx_ratio * s_5xx_rate) {
          printf "ABORT 5xx rate exceeded (canary=%d/%d stable=%d/%d)\n", c_5xx, c_req, s_5xx, s_req
          exit 0
        }
      }

      if (c_ln >= min_lat_req && c_p95 > max_p95_ms) {
        if (s_ln == 0 || c_p95 > max_p95_ratio * s_p95) {
          printf "ABORT p95 latency exceeded (canary=%.0fms stable=%.0fms n=%d)\n", c_p95, s_p95, c_ln
          exit 0
        }
      }

      if (c_ce >= max_ce) {
        c_ce_rate = (c_req > 0) ? (c_ce / c_req) : c_ce
        s_ce_rate = (s_req > 0) ? (s_ce / s_req) : 0
        if (c_ce_rate > max_ce_ratio * s_ce_rate) {
          printf "ABORT client errors exceeded (canary=%d stable=%d)\n", c_ce, s_ce
          exit 0
        }
      }

      printf "OK %d\n", c_req
    }
    ' <<< "${metrics}"
}

do_promote_locked() {
  local basis="${1:-traffic}"
  local old_slot="${STABLE_SLOT}"
  local old_ver="${STABLE_VERSION}"
  local old_img="${STABLE_IMAGE}"

  PREV_SLOT="${old_slot}"
  PREV_VERSION="${old_ver}"
  PREV_IMAGE="${old_img}"

  STABLE_SLOT="${CANARY_SLOT}"
  STABLE_VERSION="${CANARY_VERSION}"
  STABLE_IMAGE="${CANARY_IMAGE}"

  write_routing_conf "${STABLE_SLOT}" "${PREV_SLOT}" 0 0 1
  kill_watcher
  STATE="done"
  PERCENT="100"
  BASIS="${basis}"
  REASON=""
  save_state
  log "Promoted ${STABLE_VERSION} on slot ${STABLE_SLOT} (basis=${basis}; old slot ${PREV_SLOT} kept running)"
}

do_abort_locked() {
  local reason="${1:-manual abort}"
  if [[ -n "${STABLE_SLOT}" ]]; then
    local other
    other="$(other_slot "${STABLE_SLOT}")"
    write_routing_conf "${STABLE_SLOT}" "${other}" 0 0 1 || true
  fi
  if [[ -n "${CANARY_SLOT}" && "${CANARY_SLOT}" != "${STABLE_SLOT}" ]]; then
    dc --profile "${CANARY_SLOT}" stop "app-${CANARY_SLOT}" >/dev/null 2>&1 || true
  fi
  kill_watcher
  STATE="aborted"
  PERCENT="0"
  REASON="${reason}"
  save_state
  log "Aborted release ${CANARY_VERSION}: ${reason}"
}

cmd_start() {
  local image="${1:-}"
  local version="${2:-}"
  if [[ -z "${image}" || -z "${version}" ]]; then
    echo "Usage: $0 ${ENV_NAME} start <image> <version>" >&2
    exit 2
  fi
  validate_image "${image}"
  validate_version "${version}"

  exec 9>"${LOCK_FILE}"
  flock -x 9

  load_state
  if [[ "${STATE}" == "starting" || "${STATE}" == "rolling" || "${STATE}" == "held" ]]; then
    echo "Refusing start: another release is active (state=${STATE}, version=${CANARY_VERSION}). Abort it first." >&2
    exit 1
  fi

  run_pre_release_backup
  pull_image_if_needed "${image}"

  local first_release=0
  if [[ -z "${STABLE_SLOT}" ]] || ! container_running "$(slot_container "${STABLE_SLOT}")"; then
    first_release=1
    STABLE_SLOT=""
    CANARY_SLOT="blue"
  else
    CANARY_SLOT="$(other_slot "${STABLE_SLOT}")"
  fi

  CANARY_IMAGE="${image}"
  CANARY_VERSION="${version}"
  STATE="starting"
  PERCENT="0"
  BASIS=""
  REASON=""
  STEP_INDEX="0"
  CONSEC_PROBE_FAILS="0"
  save_state

  # Ensure proxy has a valid routing.conf before starting
  if [[ ! -f "${NGINX_DIR}/routing.conf" ]]; then
    local init_stable="${STABLE_SLOT:-blue}"
    write_routing_conf "${init_stable}" "$(other_slot "${init_stable}")" 0 0 0
  fi

  if ! container_running "${PROXY_CONTAINER}"; then
    log "Starting proxy ${PROXY_CONTAINER}..."
    dc up -d proxy >/dev/null
    wait_healthy "${PROXY_CONTAINER}" 30
  fi

  set_slot_image "${CANARY_SLOT}" "${image}"
  log "Starting slot ${CANARY_SLOT} (${image}, version=${version})..."
  dc --profile "${CANARY_SLOT}" up -d --force-recreate --no-deps "app-${CANARY_SLOT}" >/dev/null

  local canary_ctr
  canary_ctr="$(slot_container "${CANARY_SLOT}")"
  if ! wait_healthy "${canary_ctr}" "${STARTUP_TIMEOUT_SEC}"; then
    do_abort_locked "canary container failed startup healthcheck"
    exit 1
  fi

  if [[ "${first_release}" == "1" ]]; then
    write_routing_conf "${CANARY_SLOT}" "$(other_slot "${CANARY_SLOT}")" 0 0 1
    if ! probe_slot "stable" "${version}"; then
      do_abort_locked "initial release probe failed"
      exit 1
    fi
    STABLE_SLOT="${CANARY_SLOT}"
    STABLE_VERSION="${version}"
    STABLE_IMAGE="${image}"
    PREV_SLOT=""
    PREV_VERSION=""
    PREV_IMAGE=""
    STATE="done"
    PERCENT="100"
    BASIS="initial"
    REASON=""
    save_state
    log "Initial release ${version} live at 100% on slot ${STABLE_SLOT}"
    return 0
  fi

  # Normal canary release: enable ring 0 & step 0
  local first_step pct
  first_step="$(parse_step 0)"
  pct="${first_step%%:*}"

  INITIAL_RESTARTS="$(container_restarts "${canary_ctr}")"
  STEP_INDEX="0"
  STEP_STARTED_EPOCH="$(now_epoch)"
  STEP_STARTED_ISO="$(now_iso)"
  PERCENT="${pct}"
  STATE="rolling"
  BASIS="traffic"

  if ! write_routing_conf "${STABLE_SLOT}" "${CANARY_SLOT}" "${PERCENT}" 1 1; then
    do_abort_locked "nginx reload failed"
    exit 1
  fi

  # Spawn detached watcher
  setsid env \
    APP_ROOT="${APP_ROOT}" \
    APP_STATE_DIR="${STATE_DIR}" \
    APP_COMPOSE_FILE="${COMPOSE_FILE}" \
    APP_COMPOSE_PROJECT="${COMPOSE_PROJECT}" \
    APP_CONTAINER_PREFIX="${CONTAINER_PREFIX}" \
    APP_NETWORK="${APP_NETWORK}" \
    APP_ENV_FILE="${APP_ENV_FILE}" \
    APP_PROXY_ALIAS="${PROXY_ALIAS}" \
    CANARY_STEPS="${CANARY_STEPS}" \
    LOW_TRAFFIC="${LOW_TRAFFIC}" \
    MIN_CANARY_REQUESTS="${MIN_CANARY_REQUESTS}" \
    MAX_5XX_COUNT="${MAX_5XX_COUNT}" \
    MAX_5XX_RATE="${MAX_5XX_RATE}" \
    MAX_5XX_RATIO="${MAX_5XX_RATIO}" \
    MIN_LATENCY_REQUESTS="${MIN_LATENCY_REQUESTS}" \
    MAX_P95_MS="${MAX_P95_MS}" \
    MAX_P95_RATIO="${MAX_P95_RATIO}" \
    MAX_CLIENT_ERRORS="${MAX_CLIENT_ERRORS}" \
    MAX_CLIENT_ERROR_RATIO="${MAX_CLIENT_ERROR_RATIO}" \
    PROBE_FAIL_LIMIT="${PROBE_FAIL_LIMIT}" \
    HEARTBEAT_SEC="${HEARTBEAT_SEC}" \
    "${BASH_SOURCE[0]}" "${ENV_NAME}" _watch </dev/null >>"${WATCHER_LOG}" 2>&1 &

  WATCHER_PID="$!"
  save_state
  log "Started canary ${version} on ${CANARY_SLOT} at ${PERCENT}% (watcher pid=${WATCHER_PID})"
}

cmd_watch() {
  log "Watcher started (pid=$$)"
  while true; do
    sleep "${HEARTBEAT_SEC}"
    exec 9>"${LOCK_FILE}"
    flock -x 9
    load_state

    if [[ "${STATE}" != "rolling" && "${STATE}" != "held" ]]; then
      log "Watcher exiting (state=${STATE})"
      flock -u 9
      exit 0
    fi

    if [[ -n "${WATCHER_PID}" && "${WATCHER_PID}" != "$$" ]]; then
      log "Watcher exiting (superseded by pid=${WATCHER_PID})"
      flock -u 9
      exit 0
    fi

    local canary_ctr
    canary_ctr="$(slot_container "${CANARY_SLOT}")"

    # Gate 1: container health / restart
    local h restarts
    h="$(container_health "${canary_ctr}")"
    restarts="$(container_restarts "${canary_ctr}")"
    if [[ "${h}" != "healthy" && "${h}" != "running" ]] || (( restarts > INITIAL_RESTARTS )); then
      do_abort_locked "container unhealthy or restarted (health=${h}, restarts=${restarts})"
      flock -u 9
      exit 0
    fi

    # Heartbeat update
    if [[ "${STATE}" == "held" ]]; then
      save_state
      flock -u 9
      continue
    fi

    # Gate 2: probes through proxy
    if probe_slot "canary" "${CANARY_VERSION}"; then
      CONSEC_PROBE_FAILS="0"
    else
      CONSEC_PROBE_FAILS=$(( CONSEC_PROBE_FAILS + 1 ))
      log "Canary probe failed (${CONSEC_PROBE_FAILS}/${PROBE_FAIL_LIMIT})"
      if (( CONSEC_PROBE_FAILS >= PROBE_FAIL_LIMIT )); then
        do_abort_locked "canary probe failed ${CONSEC_PROBE_FAILS} times in a row"
        flock -u 9
        exit 0
      fi
    fi

    # Gate 3, 4, 5: metrics from nginx stdout logs
    local metrics verdict
    metrics="$(collect_metrics "${STEP_STARTED_ISO}")"
    verdict="$(evaluate_gates "${metrics}")"
    if [[ "${verdict}" == ABORT* ]]; then
      do_abort_locked "${verdict#ABORT }"
      flock -u 9
      exit 0
    fi

    local canary_req="${verdict#OK }"
    local step_spec step_dur elapsed
    step_spec="$(parse_step "${STEP_INDEX}")"
    step_dur="${step_spec#*:}"
    elapsed=$(( $(now_epoch) - STEP_STARTED_EPOCH ))

    local advance=0
    local step_basis="${BASIS:-traffic}"
    if (( elapsed >= step_dur )); then
      if (( canary_req >= MIN_CANARY_REQUESTS )); then
        advance=1
        step_basis="traffic"
      elif (( elapsed >= step_dur * 3 )); then
        if [[ "${LOW_TRAFFIC}" == "probe" ]]; then
          advance=1
          step_basis="probes"
        else
          STATE="held"
          BASIS="low_traffic"
          REASON="low traffic (${canary_req}/${MIN_CANARY_REQUESTS} reqs): waiting for promote or abort"
          save_state
          log "Held at ${PERCENT}% due to low traffic"
          flock -u 9
          continue
        fi
      fi
    fi

    if [[ "${advance}" == "1" ]]; then
      local next_idx=$(( STEP_INDEX + 1 ))
      local total_steps
      total_steps="$(step_count)"
      if (( next_idx >= total_steps )); then
        do_promote_locked "${step_basis}"
        flock -u 9
        exit 0
      else
        local next_spec next_pct
        next_spec="$(parse_step "${next_idx}")"
        next_pct="${next_spec%%:*}"
        STEP_INDEX="${next_idx}"
        PERCENT="${next_pct}"
        BASIS="${step_basis}"
        STEP_STARTED_EPOCH="$(now_epoch)"
        STEP_STARTED_ISO="$(now_iso)"
        if ! write_routing_conf "${STABLE_SLOT}" "${CANARY_SLOT}" "${PERCENT}" 1 1; then
          do_abort_locked "nginx reload failed at ${PERCENT}%"
          flock -u 9
          exit 0
        fi
        save_state
        log "Advanced canary ${CANARY_VERSION} to ${PERCENT}% (step $((next_idx + 1))/${total_steps}, basis=${step_basis})"
      fi
    else
      save_state
    fi

    flock -u 9
  done
}

cmd_status() {
  load_state
  if [[ -f "${PUBLIC_DIR}/release.json" ]]; then
    cat "${PUBLIC_DIR}/release.json"
  else
    printf '{"env":"%s","state":"idle","percent":0,"version":"","stable":"","basis":"","reason":"","updatedAt":""}\n' "${ENV_NAME}"
  fi
  if [[ "${STATE}" == "rolling" || "${STATE}" == "held" ]]; then
    if [[ -z "${WATCHER_PID}" ]] || ! kill -0 "${WATCHER_PID}" 2>/dev/null; then
      echo "WARNING: watcher is not running (pid=${WATCHER_PID:-none})" >&2
      return 3
    fi
  fi
  return 0
}

cmd_promote() {
  exec 9>"${LOCK_FILE}"
  flock -x 9
  load_state
  if [[ "${STATE}" != "rolling" && "${STATE}" != "held" ]]; then
    echo "Cannot promote: state is ${STATE}" >&2
    exit 1
  fi
  do_promote_locked "manual"
}

cmd_abort() {
  local reason="${*:-manual abort}"
  exec 9>"${LOCK_FILE}"
  flock -x 9
  load_state
  if [[ "${STATE}" == "aborted" ]]; then
    log "Already aborted."
    return 0
  fi
  if [[ "${STATE}" != "starting" && "${STATE}" != "rolling" && "${STATE}" != "held" ]]; then
    echo "Cannot abort: state is ${STATE}" >&2
    exit 1
  fi
  do_abort_locked "${reason}"
}

cmd_rollback() {
  exec 9>"${LOCK_FILE}"
  flock -x 9
  load_state
  if [[ "${STATE}" == "starting" || "${STATE}" == "rolling" || "${STATE}" == "held" ]]; then
    do_abort_locked "rollback requested during active release"
    return 0
  fi
  if [[ -z "${PREV_SLOT}" || -z "${PREV_VERSION}" ]]; then
    echo "Cannot rollback: no previous slot recorded" >&2
    exit 1
  fi

  local prev_ctr
  prev_ctr="$(slot_container "${PREV_SLOT}")"
  if ! container_running "${prev_ctr}"; then
    log "Previous slot ${PREV_SLOT} is stopped; restarting..."
    [[ -n "${PREV_IMAGE}" ]] && set_slot_image "${PREV_SLOT}" "${PREV_IMAGE}"
    dc --profile "${PREV_SLOT}" up -d --no-deps "app-${PREV_SLOT}" >/dev/null
    wait_healthy "${prev_ctr}" "${STARTUP_TIMEOUT_SEC}"
  fi

  local old_stable="${STABLE_SLOT}"
  local old_ver="${STABLE_VERSION}"
  local old_img="${STABLE_IMAGE}"

  STABLE_SLOT="${PREV_SLOT}"
  STABLE_VERSION="${PREV_VERSION}"
  STABLE_IMAGE="${PREV_IMAGE}"
  PREV_SLOT="${old_stable}"
  PREV_VERSION="${old_ver}"
  PREV_IMAGE="${old_img}"

  write_routing_conf "${STABLE_SLOT}" "${PREV_SLOT}" 0 0 1
  STATE="rolled_back"
  PERCENT="0"
  BASIS="manual"
  REASON="manual rollback to ${STABLE_VERSION}"
  save_state
  log "Rolled back to ${STABLE_VERSION} on slot ${STABLE_SLOT}"
}

case "${CMD}" in
  start)    cmd_start "$@" ;;
  _watch)   cmd_watch ;;
  status)   cmd_status ;;
  promote)  cmd_promote ;;
  abort)    cmd_abort "$@" ;;
  rollback) cmd_rollback ;;
  *)
    echo "Unknown command: ${CMD}" >&2
    echo "Usage: $0 <prod|staging> <start|status|promote|abort|rollback> [args...]" >&2
    exit 2
    ;;
esac
