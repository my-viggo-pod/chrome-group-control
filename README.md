<div align="center">

# Chrome Group Control

**N-node Linux Chrome anti-detection group control & zero-stream preview plugin for DeepSeek Harness.**<br />
Orchestrate pure Linux Chrome fleets over Tailscale + Ansible + `/dev/uinput` + `Ntarasiuk/glass` — with zero CDP, zero DeepSeek model lock-in, and zero idle video streaming.

<p>
  <a href="https://github.com/my-viggo-pod/chrome-group-control/actions/workflows/ci.yml"><img src="https://github.com/my-viggo-pod/chrome-group-control/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/my-viggo-pod/chrome-group-control/releases"><img src="https://img.shields.io/github/v/release/my-viggo-pod/chrome-group-control?include_prereleases&color=bc9bff" alt="Releases" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.19.0-18181b?logo=node.js&logoColor=white" alt="Node.js >= 22.19.0" />
  <img src="https://img.shields.io/badge/dsh-0.3.x%20Cordis-18181b" alt="DSH 0.3.x Cordis" />
  <img src="https://img.shields.io/badge/anti--detection-Zero--CDP%20%2F%20uinput-18181b" alt="Zero-CDP / uinput" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-18181b" alt="License: MIT" /></a>
</p>

<p>
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

</div>

---

## Why Chrome Group Control?

Traditional browser fleets rely on CDP (`--remote-debugging-port`), WebDriver, or continuous multi-node VNC/WebRTC video streams that trigger anti-bot fingerprints and exhaust host CPU/decoders. **Chrome Group Control** separates control, execution, and media planes cleanly on top of official `@deepseek-ai/dsh`:

- **Official DSH 0.3.x Dual-Half Plugin** — Zero upstream patches to `@deepseek-ai/dsh`. Preserves the native `dsh web` chat workspace while mounting a 16px `GroupControlIcon` in `sidebar.panellist` paired with a keyed `main` canvas slot (`GroupControlWall`) via `ctx.slots.inject`, including macOS frameless titlebar `no-drag` and `88px` clearance.
- **Zero DeepSeek Model Lock-In** — Configure Claude (`anthropic-messages`), Gemini (`google-generative-ai`), OpenAI (`openai-responses`), official CLI subagents (`dsh-subagent-claude-code`, `dsh-subagent-codex`), or ACP (`dsh-subagent-acp`), with `auxiliary-model-*` routed to `primary`.
- **Zero-Stream Default + On-Demand Live Takeover** — Renders lightweight status cards and post-action static WebP snapshots (`SnapshotStore` capped at `2 MiB`, zero inline base64 in `/api/cgc/meta`). Single-node live takeover wakes `Ntarasiuk/glass` QUIC/WebTransport (WebRTC fallback) directly from browser to node (`maxActiveDecoders: 1`, `liveIdleTimeoutSec: 300`) and releases on exit, unmount, `beforeunload`, or idle timeout.
- **Zero-CDP / Zero-DOM Anti-Detection** — Controlled Ubuntu 24.04 nodes run headless `labwc` (`WLR_BACKENDS=headless,libinput`) and pure `google-chrome-stable` with isolated profiles. Every pointer and keyboard action is injected through Linux kernel `/dev/uinput` (`event.isTrusted === true`) with Bezier curves, randomized key hold durations, `AbortController` timeout linkage, and `finally` modifier `key_up` cleanup.
- **Tailscale Mesh + Ansible Fleet Ops** — Auto-discovers nodes tagged `tag:chrome-node` over Tailscale/Headscale MagicDNS and dispatches declarative OS/Chrome lifecycle maintenance via `ansible-flow-mcp` and `deploy/ansible/` playbooks.

## Architecture

```mermaid
flowchart LR
    UI["dsh web Client\n(sidebar.panellist + keyed main slot)"]
    Host["DSH Host Control Plane\n(/api/cgc/* + 6 LLM/MCP Tools)"]
    TS["Tailscale / Headscale Mesh\n(tag:chrome-node)"]
    Node["Ubuntu 24.04 Node (xN)\nheadless labwc + pure Chrome\n/dev/uinput + Ntarasiuk/glass"]

    UI -- "Lightweight JSON RPC + WebP snapshots" --> Host
    Host -- "Ansible MCP & Glass MCP" --> TS
    TS --> Node
    UI -. "On-demand direct QUIC/WebRTC\n(zero proxy through Host)" .-> Node
```

## Quick Start

Requires **Node.js `>= 22.19.0`**, **DeepSeek Harness `>= 0.3.0-rc.1 < 0.4.0`**, and Ubuntu 24.04 target nodes connected to the same Tailscale/Headscale tailnet.

### 1. Build the Plugin

```bash
git clone https://github.com/my-viggo-pod/chrome-group-control.git
cd chrome-group-control
npm install
npm run build
```

### 2. Mount in `dsh web`

```bash
npx @deepseek-ai/dsh plugin --profile web add .
# For full multi-model / CLI subagent / MCP configuration, see config/cordis.patch.example.yml
npx @deepseek-ai/dsh web
```

### 3. Provision Ubuntu 24.04 Target Nodes

```bash
bash deploy/linux-node/setup-node.sh node-01
# Re-login so the `input` group takes effect, then launch pure Chrome:
~/.local/bin/start-clean-chrome.sh
```

> **No real credentials included**: `config/cordis.patch.yml` and `deploy/ansible/inventory.tailscale.yml` are git-ignored. Copy from `config/cordis.patch.example.yml` and `deploy/ansible/inventory.tailscale.example.yml` and fill in your own keys and MagicDNS hostnames.

## Control Plane API & MCP Tools

### Host HTTP Routes (`src/host/index.ts`)

| Endpoint | Purpose |
| :--- | :--- |
| `GET /api/cgc/meta` | Lightweight fleet inventory, runtime status, decoder budget, and snapshot URLs (zero inline base64) |
| `POST /api/cgc/snapshot` | Trigger an on-demand static WebP screenshot via `mcp__glass__screenshot` |
| `GET /api/cgc/snapshot/image` | Serve cached static WebP snapshot bytes (`<= 2 MiB`) or 302 redirect to direct URL |
| `POST /api/cgc/live/wake` | Wake a single node's direct `Ntarasiuk/glass` stream (evicts oldest lease beyond `maxActiveDecoders`) |
| `POST /api/cgc/live/release` | Release an active live stream lease immediately back to `zero-stream` |
| `POST /api/cgc/broadcast` | Fan out normalized `(nx, ny)` `/dev/uinput` actions across selected nodes (`403` without approval when gated) |

### Registered LLM / MCP Tools (`src/host/tools.ts`)

| Tool | Description |
| :--- | :--- |
| `cgc_list_nodes` | List registered Linux nodes with Tailscale sync status, resolution, group tag, and live lease state |
| `cgc_snapshot` | Capture a static WebP snapshot from a target node without starting a live video stream |
| `cgc_uinput_act` | Dispatch a single-node human-like `/dev/uinput` action (`click`, `move`, `type`, `key`, `hotkey`, `scroll`) |
| `cgc_broadcast_act` | Concurrently broadcast a normalized action to multiple nodes with `broadcastRequireApproval` gating |
| `cgc_ansible_exec` | Run declarative Ansible modules or playbooks against a node or group (defaults to `check_mode`) |
| `cgc_recover_chrome` | Restart unresponsive Chrome instances cleanly via `deploy/ansible/playbooks/chrome-fleet-ops.yml` |

## Zero-CDP Hardware Verification (`scripts/wave3/`)

```bash
# 1. Start the zero-CDP telemetry collector (binds 127.0.0.1:18443 by default; pass --host <tailscale-ip> for remote nodes)
python3 scripts/wave3/collector.py --once

# 2. Open http://<collector-ip>:18443/probe.html in pure Chrome on the target node and inject /dev/uinput actions
#    Asserts: navigator.webdriver === false, event.isTrusted === true, Bezier curve smoothness

# 3. Run 20-cycle live/wake & live/release latency benchmark + remote zero-stream idle CPU (< 1.0%) assertion
CGC_API="http://127.0.0.1:3080" NODE_ID="linux-01" TARGET_SSH="ubuntu@linux-01.tailnet.ts.net" \
  bash scripts/wave3/bench-wake-release.sh
```

## Development & Verification

```bash
npm run typecheck                                        # TypeScript strict typecheck
npm test                                                 # Vitest suite (6 files / 21 tests)
python3 -m unittest discover -s tests -p "test_*.py" -v  # Python unittest suite (2 files / 8 tests)
npm run build                                            # Compile ESM + .d.ts into dist/
python3 scripts/verify-hygiene.py --require-dist         # Unified syntax, JSON/YAML, zero-CDP, IP & secret guardrails
```

## Repository Structure

```text
chrome-group-control/
├── cordis.patch.yml                      # Minimal DSH bundle patch referenced by package.json
├── config/
│   └── cordis.patch.example.yml          # Multi-model / CLI subagent / MCP configuration template
├── openspec/                             # OpenSpec 2.0 single source of truth
│   ├── config.yaml
│   ├── specs/                            # 4 domain specs (with merged zero-stream preview spec)
│   └── changes/                          # Active changes & archive directory
├── src/
│   ├── shared/                           # types.ts + schemas.ts (Zod)
│   ├── host/                             # index.ts, fleet-service.ts, snapshot-store.ts, live-lease-manager.ts, input-dispatcher.ts, human-input.ts, mcp-tools.ts, tools.ts
│   └── client/                           # index.ts (ctx.slots.inject), GroupControlIcon.tsx, GroupControlWall.tsx
├── deploy/
│   ├── linux-node/setup-node.sh          # Ubuntu 24.04 provisioning (uinput / headless,libinput / pure Chrome / sysstat)
│   └── ansible/                          # Tailscale inventory (batch-a) & bootstrap/fleet-ops playbooks
├── scripts/
│   ├── verify-hygiene.py                 # Unified CI & Release static guardrail script
│   └── wave3/                            # Zero-CDP hardware verification harness (probe.html, collector.py, bench-wake-release.sh)
├── tests/                                # Vitest (6 files / 21 tests) + Python unittest (2 files / 8 tests)
└── .github/workflows/                    # ci.yml + release.yml (Node 22 + Python 3.12 + publint)
```

## License

[MIT](LICENSE)
