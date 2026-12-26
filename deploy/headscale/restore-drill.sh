#!/usr/bin/env bash
set -euo pipefail

# Non-destructive Litestream restore drill for Headscale SQLite database.
# Restores the latest S3 replica into a temporary directory and runs
# SQLite `PRAGMA integrity_check;` without touching the live database.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_PATH="${LITESTREAM_CONFIG:-${SCRIPT_DIR}/litestream.yml}"
ENV_FILE="${ENV_FILE:-${SCRIPT_DIR}/.env}"
DB_TARGET_PATH="${HEADSCALE_DB_PATH:-/var/lib/headscale/db.sqlite}"

if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

: "${LITESTREAM_S3_BUCKET:?LITESTREAM_S3_BUCKET must be set}"
: "${LITESTREAM_ACCESS_KEY_ID:?LITESTREAM_ACCESS_KEY_ID must be set}"
: "${LITESTREAM_SECRET_ACCESS_KEY:?LITESTREAM_SECRET_ACCESS_KEY must be set}"

for cmd in litestream sqlite3; do
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "ERROR: required command '${cmd}' not found in PATH" >&2
    exit 1
  fi
done

if [[ ! -f "${CONFIG_PATH}" ]]; then
  echo "ERROR: Litestream config not found at ${CONFIG_PATH}" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d -t headscale-restore-drill.XXXXXX)"
cleanup() {
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

RESTORED_DB="${TMP_DIR}/db.sqlite"

echo "Starting non-destructive Litestream restore drill into ${RESTORED_DB}..."
litestream restore \
  -config "${CONFIG_PATH}" \
  -o "${RESTORED_DB}" \
  "${DB_TARGET_PATH}"

if [[ ! -s "${RESTORED_DB}" ]]; then
  echo "ERROR: restored database is missing or empty: ${RESTORED_DB}" >&2
  exit 1
fi

echo "Running SQLite PRAGMA integrity_check..."
CHECK_OUTPUT="$(sqlite3 "${RESTORED_DB}" "PRAGMA integrity_check;")"
echo "integrity_check result: ${CHECK_OUTPUT}"

if [[ "${CHECK_OUTPUT}" != "ok" ]]; then
  echo "ERROR: SQLite integrity check failed!" >&2
  exit 1
fi

echo "PASS: Litestream restore drill succeeded and SQLite integrity is ok."
