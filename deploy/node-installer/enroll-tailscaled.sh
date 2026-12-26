#!/usr/bin/env bash
set -euo pipefail

# Unattended enrollment and automated key-expiry re-registration for
# Chrome Group Control (CGC) Tailscale nodes on Headscale v0.29.x.
#
# Usage:
#   enroll-tailscaled.sh --enroll
#   enroll-tailscaled.sh --check-reauth
#
# Configuration is read from environment variables or /etc/cgc-node/mesh.env.
# Pre-authentication keys are never printed, logged, or passed on the command line;
# tailscale receives them via --auth-key=file:<path>.

ENV_FILE="${CGC_MESH_ENV_FILE:-/etc/cgc-node/mesh.env}"
if [[ -f "${ENV_FILE}" ]]; then
  # shellcheck disable=SC1090
  set -a
  source "${ENV_FILE}"
  set +a
fi

HEADSCALE_LOGIN_SERVER="${HEADSCALE_LOGIN_SERVER:-}"
CGC_NODE_TAG="${CGC_NODE_TAG:-tag:chrome-node}"
CGC_HOSTNAME="${CGC_HOSTNAME:-$(hostname -s)}"
CGC_PREAUTH_KEY_FILE="${CGC_PREAUTH_KEY_FILE:-}"
CGC_PREAUTH_KEY_CMD="${CGC_PREAUTH_KEY_CMD:-}"
CGC_RENEW_WINDOW_SECONDS="${CGC_RENEW_WINDOW_SECONDS:-86400}"

TMP_KEY_FILE=""

log() {
  printf '%s [enroll-tailscaled] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*" >&2
}

die() {
  log "ERROR: $*"
  exit 1
}

shred_file() {
  local target="$1"
  [[ -n "${target}" && -f "${target}" ]] || return 0
  if command -v shred >/dev/null 2>&1; then
    shred -u -z -n 3 "${target}" 2>/dev/null || rm -f "${target}"
  else
    rm -f "${target}"
  fi
}

cleanup() {
  if [[ -n "${TMP_KEY_FILE}" ]]; then
    shred_file "${TMP_KEY_FILE}"
    TMP_KEY_FILE=""
  fi
}
trap cleanup EXIT INT TERM

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

validate_config() {
  [[ -n "${HEADSCALE_LOGIN_SERVER}" ]] || die "HEADSCALE_LOGIN_SERVER must be set"
  [[ "${HEADSCALE_LOGIN_SERVER}" == https://* ]] || die "HEADSCALE_LOGIN_SERVER must use https://"
  [[ -n "${CGC_NODE_TAG}" ]] || die "CGC_NODE_TAG must be set"
  [[ "${CGC_NODE_TAG}" == tag:* ]] || die "CGC_NODE_TAG must start with 'tag:'"
  [[ -n "${CGC_HOSTNAME}" ]] || die "CGC_HOSTNAME must be non-empty"
  if [[ ! "${CGC_RENEW_WINDOW_SECONDS}" =~ ^[0-9]+$ ]]; then
    die "CGC_RENEW_WINDOW_SECONDS must be a non-negative integer"
  fi
}

acquire_key_file() {
  local tmp_path
  tmp_path="$(mktemp /run/cgc-node-preauth.XXXXXX 2>/dev/null || mktemp)"
  chmod 0600 "${tmp_path}"
  TMP_KEY_FILE="${tmp_path}"

  if [[ -n "${CGC_PREAUTH_KEY_CMD}" ]]; then
    local raw_key=""
    set +x
    raw_key="$(bash -c "${CGC_PREAUTH_KEY_CMD}")"
    raw_key="${raw_key#"${raw_key%%[![:space:]]*}"}"
    raw_key="${raw_key%"${raw_key##*[![:space:]]}"}"
    [[ -n "${raw_key}" ]] || die "CGC_PREAUTH_KEY_CMD returned an empty key"
    printf '%s' "${raw_key}" >"${tmp_path}"
    unset raw_key
  elif [[ -n "${CGC_PREAUTH_KEY_FILE}" ]]; then
    [[ -r "${CGC_PREAUTH_KEY_FILE}" ]] || die "CGC_PREAUTH_KEY_FILE is not readable: ${CGC_PREAUTH_KEY_FILE}"
    tr -d '[:space:]' <"${CGC_PREAUTH_KEY_FILE}" >"${tmp_path}"
    [[ -s "${tmp_path}" ]] || die "CGC_PREAUTH_KEY_FILE is empty: ${CGC_PREAUTH_KEY_FILE}"
  else
    die "Either CGC_PREAUTH_KEY_CMD or CGC_PREAUTH_KEY_FILE must be set"
  fi

  printf '%s' "${tmp_path}"
}

run_tailscale_up() {
  local mode="$1"
  local key_path="$2"
  local -a args=(
    up
    "--login-server=${HEADSCALE_LOGIN_SERVER}"
    "--auth-key=file:${key_path}"
    "--advertise-tags=${CGC_NODE_TAG}"
    "--hostname=${CGC_HOSTNAME}"
    "--accept-dns=false"
    "--ssh=false"
  )

  if [[ "${mode}" == "reauth" ]]; then
    args+=("--force-reauth")
  fi

  log "Running tailscale up (mode=${mode}, tag=${CGC_NODE_TAG}, hostname=${CGC_HOSTNAME})"
  tailscale "${args[@]}"
}

check_reauth_status() {
  local status_json
  if ! status_json="$(tailscale status --json 2>/dev/null)"; then
    printf 'REAUTH_REQUIRED:status_command_failed'
    return 0
  fi

  CGC_STATUS_JSON="${status_json}" CGC_RENEW_WINDOW="${CGC_RENEW_WINDOW_SECONDS}" python3 - <<'PYEOF'
import datetime as dt
import json
import os
import sys

raw = os.environ.get("CGC_STATUS_JSON", "")
renew_window = int(os.environ.get("CGC_RENEW_WINDOW", "86400"))

try:
    data = json.loads(raw)
except json.JSONDecodeError:
    print("REAUTH_REQUIRED:invalid_status_json")
    sys.exit(0)

backend_state = data.get("BackendState", "")
self_node = data.get("Self") or {}
expired = bool(self_node.get("Expired", False))
key_expiry_raw = self_node.get("KeyExpiry")

if backend_state in ("NeedsLogin", "NoState", "Stopped"):
    print(f"REAUTH_REQUIRED:backend_state_{backend_state}")
    sys.exit(0)

if expired:
    print("REAUTH_REQUIRED:self_expired")
    sys.exit(0)

if key_expiry_raw:
    try:
        expiry_str = str(key_expiry_raw)
        if expiry_str.endswith("Z"):
            expiry_str = expiry_str[:-1] + "+00:00"
        expiry = dt.datetime.fromisoformat(expiry_str)
        if expiry.tzinfo is None:
            expiry = expiry.replace(tzinfo=dt.timezone.utc)
        now = dt.datetime.now(dt.timezone.utc)
        remaining = (expiry - now).total_seconds()
        if remaining <= renew_window:
            print(f"REAUTH_REQUIRED:key_expiring_in_{int(remaining)}s")
            sys.exit(0)
        print(f"OK:state={backend_state},remaining={int(remaining)}s")
        sys.exit(0)
    except ValueError:
        print("REAUTH_REQUIRED:unparseable_key_expiry")
        sys.exit(0)

if backend_state != "Running":
    print(f"REAUTH_REQUIRED:unexpected_state_{backend_state}")
    sys.exit(0)

print(f"OK:state={backend_state},no_key_expiry")
PYEOF
}

do_enroll() {
  validate_config
  require_cmd tailscale
  local key_path
  key_path="$(acquire_key_file)"
  run_tailscale_up "enroll" "${key_path}"
  shred_file "${key_path}"
  TMP_KEY_FILE=""
  log "Initial enrollment completed"
}

do_check_reauth() {
  validate_config
  require_cmd tailscale
  require_cmd python3

  local decision
  decision="$(check_reauth_status)"
  log "Health check result: ${decision}"

  if [[ "${decision}" == OK:* ]]; then
    return 0
  fi

  local key_path
  key_path="$(acquire_key_file)"
  run_tailscale_up "reauth" "${key_path}"
  shred_file "${key_path}"
  TMP_KEY_FILE=""
  log "Re-authentication completed"
}

usage() {
  cat >&2 <<'EOF'
Usage: enroll-tailscaled.sh [--enroll | --check-reauth]

Modes:
  --enroll        Perform initial unattended enrollment against Headscale.
  --check-reauth  Check tailscale status --json and run --force-reauth if
                  NeedsLogin, expired, or within CGC_RENEW_WINDOW_SECONDS.
EOF
  exit 2
}

if [[ $# -ne 1 ]]; then
  usage
fi

case "$1" in
  --enroll)
    do_enroll
    ;;
  --check-reauth)
    do_check_reauth
    ;;
  *)
    usage
    ;;
esac
