#!/usr/bin/env bash
set -euo pipefail

# Verify a standalone Tailscale DERP relay for cycliclab/chrome-group-control.
# Checks:
#   1. TCP/443 TLS responsiveness (and certificate handshake)
#   2. No CDN proxy headers (CF-RAY, X-Served-By) in front of the relay
#   3. UDP/3478 STUN reachability (RFC 5389 Binding Request / Response)
#   4. Fail-closed flag (-verify-client-url-fail-open=false) presence in config files

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${ENV_FILE:-${SCRIPT_DIR}/.env}"

if [[ -f "${ENV_FILE}" ]]; then
  # shellcheck disable=SC1090
  set -a
  source "${ENV_FILE}"
  set +a
fi

DERP_HOSTNAME="${1:-${DERP_HOSTNAME:-}}"
DERP_STUN_PORT="${2:-${DERP_STUN_PORT:-3478}}"
COMPOSE_FILE="${COMPOSE_FILE:-${SCRIPT_DIR}/docker-compose.yml}"
SYSTEMD_FILE="${SYSTEMD_FILE:-${SCRIPT_DIR}/derper.service}"

if [[ -z "${DERP_HOSTNAME}" ]]; then
  echo "Usage: $0 <derp-hostname> [stun-port]" >&2
  echo "   or set DERP_HOSTNAME (and optionally DERP_STUN_PORT) in ${ENV_FILE}" >&2
  exit 2
fi

FAILURES=0

pass() {
  echo "[PASS] $*"
}

fail() {
  echo "[FAIL] $*" >&2
  FAILURES=$((FAILURES + 1))
}

echo "==> Verifying DERP relay: ${DERP_HOSTNAME} (STUN UDP/${DERP_STUN_PORT})"

TMP_HEADERS="$(mktemp)"
trap 'rm -f "${TMP_HEADERS}"' EXIT

if command -v curl >/dev/null 2>&1; then
  HTTP_CODE="$(curl -sS -o /dev/null -D "${TMP_HEADERS}" \
    --connect-timeout 5 --max-time 10 \
    -w '%{http_code}' "https://${DERP_HOSTNAME}/generate_204" || true)"
  if [[ "${HTTP_CODE}" == "204" || "${HTTP_CODE}" == "200" ]]; then
    pass "TCP/443 TLS endpoint responded with HTTP ${HTTP_CODE}"
  else
    fail "TCP/443 TLS endpoint check failed (HTTP '${HTTP_CODE:-none}')"
  fi

  if grep -qiE '^(cf-ray|x-served-by):' "${TMP_HEADERS}"; then
    DETECTED="$(grep -iE '^(cf-ray|x-served-by):' "${TMP_HEADERS}" | tr '\r\n' ' ')"
    fail "CDN proxy header(s) detected on ${DERP_HOSTNAME}: ${DETECTED}"
  else
    pass "No CDN proxy headers (CF-RAY, X-Served-By) detected"
  fi
else
  fail "curl is not installed; cannot check TCP/443 TLS or CDN headers"
fi

if command -v python3 >/dev/null 2>&1; then
  if python3 - "${DERP_HOSTNAME}" "${DERP_STUN_PORT}" <<'PY'
import os
import socket
import struct
import sys

host = sys.argv[1]
port = int(sys.argv[2])

magic_cookie = 0x2112A442
tx_id = os.urandom(12)
packet = struct.pack("!HHI12s", 0x0001, 0, magic_cookie, tx_id)

infos = socket.getaddrinfo(host, port, type=socket.SOCK_DGRAM)
if not infos:
    sys.exit(1)

last_err = None
for family, socktype, proto, _canon, sockaddr in infos:
    sock = socket.socket(family, socktype, proto)
    sock.settimeout(3.0)
    try:
        sock.sendto(packet, sockaddr)
        data, _ = sock.recvfrom(2048)
        if len(data) >= 20:
            msg_type, _msg_len, cookie, resp_tx = struct.unpack("!HHI12s", data[:20])
            if msg_type == 0x0101 and cookie == magic_cookie and resp_tx == tx_id:
                sys.exit(0)
        last_err = RuntimeError("unexpected STUN response payload")
    except Exception as exc:
        last_err = exc
    finally:
        sock.close()

print(f"STUN error: {last_err}", file=sys.stderr)
sys.exit(1)
PY
  then
    pass "UDP/${DERP_STUN_PORT} STUN Binding Response verified"
  else
    fail "UDP/${DERP_STUN_PORT} STUN reachability check failed"
  fi
else
  fail "python3 is not installed; cannot perform STUN UDP probe"
fi

check_fail_closed() {
  local file="$1"
  if [[ ! -f "${file}" ]]; then
    echo "[SKIP] Config file not found: ${file}"
    return
  fi
  if grep -qE -- '-verify-client-url-fail-open=false' "${file}" \
    && grep -qE -- '-verify-client-url=' "${file}"; then
    pass "Fail-closed flag verified in ${file}"
  else
    fail "Missing -verify-client-url or -verify-client-url-fail-open=false in ${file}"
  fi
}

check_fail_closed "${COMPOSE_FILE}"
check_fail_closed "${SYSTEMD_FILE}"

if command -v docker >/dev/null 2>&1; then
  REGION_CONTAINER="cgc-derper-${DERP_REGION_ID:-900}"
  if docker container inspect "${REGION_CONTAINER}" >/dev/null 2>&1; then
    CONTAINER_CMD="$(docker container inspect --format '{{join .Config.Cmd " "}}' "${REGION_CONTAINER}")"
    if [[ "${CONTAINER_CMD}" == *"-verify-client-url-fail-open=false"* ]]; then
      pass "Running container ${REGION_CONTAINER} has -verify-client-url-fail-open=false"
    else
      fail "Running container ${REGION_CONTAINER} is missing -verify-client-url-fail-open=false"
    fi
  fi
fi

if [[ "${FAILURES}" -gt 0 ]]; then
  echo "==> Verification finished with ${FAILURES} failure(s)." >&2
  exit 1
fi

echo "==> All DERP relay checks passed for ${DERP_HOSTNAME}."
