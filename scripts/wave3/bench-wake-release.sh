#!/usr/bin/env bash
set -euo pipefail

# Wave 3 实机压测与零流空闲 CPU 验收脚本
# 用法示例：
#   CGC_API="http://127.0.0.1:3080" NODE_ID="linux-01" CYCLES=20 bash scripts/wave3/bench-wake-release.sh
#   可选设置 TARGET_SSH="ubuntu@linux-01.tailnet.ts.net" 以额外采集远端 pidstat 空闲 CPU 基线

CGC_API="${CGC_API:?请设置 CGC_API（例如 http://127.0.0.1:3080）}"
NODE_ID="${NODE_ID:?请设置 NODE_ID（例如 linux-01）}"
CYCLES="${CYCLES:-20}"
OUT_DIR="${OUT_DIR:-/var/tmp/cgc-wave3}"
LOG_FILE="${OUT_DIR}/wake-release-timings.jsonl"

mkdir -p "${OUT_DIR}"
: > "${LOG_FILE}"

echo "[1/3] 执行 ${CYCLES} 轮 /api/cgc/live/wake 与 /api/cgc/live/release 延迟压测..."
for i in $(seq 1 "${CYCLES}"); do
  curl -sS -o /dev/null \
    -w '{"iter":'"${i}"',"op":"wake","http":%{http_code},"connect_s":%{time_connect},"ttfb_s":%{time_starttransfer},"total_s":%{time_total}}\n' \
    -X POST "${CGC_API}/api/cgc/live/wake" \
    -H 'Content-Type: application/json' \
    -d '{"nodeId":"'"${NODE_ID}"'"}' >> "${LOG_FILE}"

  sleep 1

  curl -sS -o /dev/null \
    -w '{"iter":'"${i}"',"op":"release","http":%{http_code},"connect_s":%{time_connect},"ttfb_s":%{time_starttransfer},"total_s":%{time_total}}\n' \
    -X POST "${CGC_API}/api/cgc/live/release" \
    -H 'Content-Type: application/json' \
    -d '{"nodeId":"'"${NODE_ID}"'"}' >> "${LOG_FILE}"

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
  echo "[3/3] 采集远端节点 ${TARGET_SSH} 零流空闲态 60s CPU 基线（pidstat）..."
  ssh "${TARGET_SSH}" '
    set -euo pipefail
    PIDS=$(pgrep -d, -f "glass|pipewire|xdg-desktop-portal-wlr" || true)
    if [[ -z "${PIDS}" ]]; then
      echo "未检测到 glass/pipewire/xdg-desktop-portal-wlr 进程"
      exit 0
    fi
    pidstat -u -h -p "${PIDS}" 1 60 > /tmp/cgc_cpu_idle.log
    awk "/^[0-9]/ {cpu+=\$8; n++} END {printf \"idle_samples=%d mean_cpu_pct=%.3f\\n\", n, (n?cpu/n:0)}" /tmp/cgc_cpu_idle.log
    glass viewers 2>/dev/null || true
  '
else
  echo "[3/3] 跳过远端 pidstat 采样（如需采集，请设置 TARGET_SSH=<user>@<tailscale-host>）。"
fi
