#!/usr/bin/env bash
set -euo pipefail

# Wave 3 实机压测与零流空闲 CPU 验收脚本
# 用法示例：
#   CGC_API="http://127.0.0.1:3080" NODE_ID="linux-01" CYCLES=20 bash scripts/wave3/bench-wake-release.sh
#   可选设置 TARGET_SSH="ubuntu@linux-01.tailnet.ts.net" 采集并断言远端 60s pidstat 空闲 CPU (< 1.0%)
#   可选设置 VERIFY_IDLE_TIMEOUT=1（配合 IDLE_TIMEOUT_SEC=300 IDLE_GRACE_SEC=20）验证空闲超时自动释放

CGC_API="${CGC_API:?请设置 CGC_API（例如 http://127.0.0.1:3080）}"
NODE_ID="${NODE_ID:?请设置 NODE_ID（例如 linux-01）}"
CYCLES="${CYCLES:-20}"
OUT_DIR="${OUT_DIR:-/var/tmp/cgc-wave3}"
LOG_FILE="${OUT_DIR}/wake-release-timings.jsonl"

if [[ ! "${CYCLES}" =~ ^[1-9][0-9]*$ ]]; then
  echo "错误：CYCLES 必须为正整数，收到: ${CYCLES}" >&2
  exit 1
fi

PAYLOAD=$(python3 -c 'import json, sys; print(json.dumps({"nodeId": sys.argv[1]}))' "${NODE_ID}")

mkdir -p "${OUT_DIR}"
: > "${LOG_FILE}"

run_probe_call() {
  local iter="$1"
  local op="$2"
  local endpoint="$3"
  local line
  if ! line=$(curl -sS --connect-timeout 5 --max-time 15 -o /dev/null \
    -w '{"iter":'"${iter}"',"op":"'"${op}"'","http":%{http_code},"connect_s":%{time_connect},"ttfb_s":%{time_starttransfer},"total_s":%{time_total}}' \
    -X POST "${CGC_API}${endpoint}" \
    -H 'Content-Type: application/json' \
    -d "${PAYLOAD}" 2>/dev/null); then
    line='{"iter":'"${iter}"',"op":"'"${op}"'","http":0,"connect_s":0,"ttfb_s":0,"total_s":0}'
  fi
  printf '%s\n' "${line}" >> "${LOG_FILE}"
}

echo "[1/3] 执行 ${CYCLES} 轮 /api/cgc/live/wake 与 /api/cgc/live/release 延迟压测..."
for i in $(seq 1 "${CYCLES}"); do
  run_probe_call "${i}" "wake" "/api/cgc/live/wake"
  sleep 1
  run_probe_call "${i}" "release" "/api/cgc/live/release"
  sleep 1
done

echo "[2/3] 汇总 p50 / p95 / max 延迟统计..."
python3 - "${LOG_FILE}" "${CYCLES}" << 'EOF'
import json, statistics, sys

log_file, expected = sys.argv[1], int(sys.argv[2])
rows = [json.loads(line) for line in open(log_file, encoding="utf-8") if line.strip()]
failed = False
for op, ceiling_ms in (("wake", 2000.0), ("release", 1000.0)):
    ms = sorted(r["total_s"] * 1000.0 for r in rows if r["op"] == op and r["http"] == 200)
    if len(ms) != expected:
        print(f"[FAIL] {op}: ok={len(ms)}/{expected}")
        failed = True
        continue
    p50 = statistics.median(ms)
    p95 = ms[min(int(len(ms) * 0.95), len(ms) - 1)]
    mx = max(ms)
    status = "PASS" if p95 < ceiling_ms else "FAIL"
    if status != "PASS":
        failed = True
    print(f"[{status}] {op}: ok={len(ms)}/{expected} p50={p50:.1f}ms p95={p95:.1f}ms max={mx:.1f}ms (ceiling<{ceiling_ms:.0f}ms)")

sys.exit(1 if failed else 0)
EOF

if [[ -n "${TARGET_SSH:-}" ]]; then
  echo "[3/3] 采集并断言远端节点 ${TARGET_SSH} 零流空闲态 60s CPU 基线（pidstat < 1.0%）..."
  ssh "${TARGET_SSH}" '
    set -euo pipefail
    export LC_ALL=C
    PIDS=$(pgrep -d, -f "glass|pipewire|xdg-desktop-portal-wlr" || true)
    if [[ -z "${PIDS}" ]]; then
      echo "[FAIL] 未检测到 glass/pipewire/xdg-desktop-portal-wlr 进程" >&2
      exit 1
    fi
    pidstat -u -h -p "${PIDS}" 1 60 > /tmp/cgc_cpu_idle.log
    awk '\''
      /^#/ {
        for (i = 1; i <= NF; i++) {
          if ($i == "%CPU") cpu_col = i - 1
        }
        next
      }
      /^[0-9]/ && cpu_col > 0 {
        cpu += $(cpu_col)
        n++
      }
      END {
        mean = (n > 0 ? cpu / n : 999.0)
        printf "idle_samples=%d mean_cpu_pct=%.3f\n", n, mean
        if (n == 0 || mean >= 1.0) exit 1
      }
    '\'' /tmp/cgc_cpu_idle.log
    if command -v glass >/dev/null 2>&1; then
      VIEWERS=$(glass viewers 2>/dev/null || true)
      if [[ -n "${VIEWERS}" && "${VIEWERS}" != *"0"* && "${VIEWERS}" != *"none"* && "${VIEWERS}" != *"No active"* ]]; then
        echo "[FAIL] 零流空闲态检测到残留 Glass viewer: ${VIEWERS}" >&2
        exit 1
      fi
    fi
    echo "[PASS] 零流空闲态 CPU < 1.0% 且无活跃 viewer。"
  '

  if [[ "${VERIFY_IDLE_TIMEOUT:-0}" == "1" ]]; then
    IDLE_TIMEOUT_SEC="${IDLE_TIMEOUT_SEC:-300}"
    IDLE_GRACE_SEC="${IDLE_GRACE_SEC:-20}"
    WAIT_SEC=$((IDLE_TIMEOUT_SEC + IDLE_GRACE_SEC))
    echo "[扩展] 验证空闲自动释放：唤醒节点并静置 ${WAIT_SEC}s..."
    curl -fsS --connect-timeout 5 --max-time 15 -X POST "${CGC_API}/api/cgc/live/wake" \
      -H 'Content-Type: application/json' -d "${PAYLOAD}" >/dev/null
    sleep "${WAIT_SEC}"
    META=$(curl -fsS --connect-timeout 5 --max-time 15 "${CGC_API}/api/cgc/meta")
    python3 - "${NODE_ID}" "${META}" << 'EOF'
import json, sys
node_id, meta = sys.argv[1], json.loads(sys.argv[2])
nodes = [n for n in meta.get("nodes", []) if n.get("id") == node_id]
assert nodes, f"node {node_id} not found in /api/cgc/meta"
active = nodes[0].get("state", {}).get("liveStreamActive")
assert active is False, f"expected liveStreamActive=False after idle timeout, got {active!r}"
print(f"[PASS] 节点 {node_id} 空闲超时后已自动释放 liveStreamActive=False。")
EOF
  fi
else
  echo "[3/3] 跳过远端 pidstat 采样（如需执行零流 CPU 断言，请设置 TARGET_SSH=<user>@<tailscale-host>）。"
fi
