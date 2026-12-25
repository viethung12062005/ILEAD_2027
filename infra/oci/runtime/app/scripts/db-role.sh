#!/usr/bin/env bash
# Creates/updates the least-privilege PostgreSQL role `ilead_app` per design/app/RELEASE.md section 5.5:
#   - all rights on schema `app`
#   - read on `public.app_participant_source` and `public.app_merch_order_source`
#   - nothing else
#
# Password is supplied via ILEAD_APP_DB_PASSWORD env var or stdin (never as a CLI argument).
# Usage:
#   printf '%s' "$PW" | ./db-role.sh <prod|staging>
#   ILEAD_APP_DB_PASSWORD="$PW" ./db-role.sh <prod|staging>
set -euo pipefail

ENV_NAME="${1:-}"
if [[ "${ENV_NAME}" != "prod" && "${ENV_NAME}" != "staging" ]]; then
  echo "Usage: $0 <prod|staging>" >&2
  exit 2
fi

if [[ "${ENV_NAME}" == "staging" ]]; then
  DB_CONTAINER="${DB_CONTAINER:-ilead-db-staging}"
  PG_ADMIN_USER="${PG_ADMIN_USER:-ilead_staging}"
  PG_DB="${PG_DB:-ilead_staging}"
else
  DB_CONTAINER="${DB_CONTAINER:-ilead-db-prod}"
  PG_ADMIN_USER="${PG_ADMIN_USER:-ilead}"
  PG_DB="${PG_DB:-ilead}"
fi

APP_ROLE="${APP_ROLE:-ilead_app}"
if [[ ! "${APP_ROLE}" =~ ^[a-z_][a-z0-9_]{0,62}$ ]]; then
  echo "Invalid role name: ${APP_ROLE}" >&2
  exit 2
fi

PASSWORD="${ILEAD_APP_DB_PASSWORD:-}"
if [[ -z "${PASSWORD}" && ! -t 0 ]]; then
  IFS= read -r PASSWORD || true
fi
if [[ -z "${PASSWORD}" ]]; then
  echo "Provide password via ILEAD_APP_DB_PASSWORD or stdin." >&2
  exit 2
fi

docker exec -i "${DB_CONTAINER}" psql \
  -q -o /dev/null \
  -U "${PG_ADMIN_USER}" \
  -d "${PG_DB}" \
  -v ON_ERROR_STOP=1 \
  -v "app_role=${APP_ROLE}" \
  -v "app_pw=${PASSWORD}" <<'SQL'
SELECT set_config('ilead.app_role', :'app_role', false);
SELECT set_config('ilead.app_pw', :'app_pw', false);

DO $$
DECLARE
  r text := current_setting('ilead.app_role');
  pw text := current_setting('ilead.app_pw');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
    EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD %L', r, pw);
  ELSE
    EXECUTE format('ALTER ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD %L', r, pw);
  END IF;

  EXECUTE 'CREATE SCHEMA IF NOT EXISTS app';
  EXECUTE format('REVOKE ALL ON SCHEMA public FROM %I', r);
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
  EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
  EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);

  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', r);
  EXECUTE format('GRANT USAGE, CREATE ON SCHEMA app TO %I', r);
  EXECUTE format('GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA app TO %I', r);
  EXECUTE format('GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA app TO %I', r);
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT ALL ON TABLES TO %I', r);
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT ALL ON SEQUENCES TO %I', r);
  EXECUTE format('ALTER ROLE %I SET search_path = app, public', r);

  IF to_regclass('public.app_participant_source') IS NOT NULL THEN
    EXECUTE format('GRANT SELECT ON public.app_participant_source TO %I', r);
  END IF;
  IF to_regclass('public.app_merch_order_source') IS NOT NULL THEN
    EXECUTE format('GRANT SELECT ON public.app_merch_order_source TO %I', r);
  END IF;
END
$$;
SQL

echo "[db-role] Configured role ${APP_ROLE} on ${DB_CONTAINER}/${PG_DB}"
