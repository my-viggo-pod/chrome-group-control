# Architecture Design: v2 Production Decoupled Control Plane

## 1. End-to-End 5-Layer Topology

```
[Operator Laptop: tag:operator]  (On-Demand Connection Only)
        │  HTTPS / SSH Tunnel (Tailnet)
        ▼
┌──────────────────────────────────────────────────────────────────────┐
│  Cloud Control Server (7x24, tag:controller)                         │
│  ├── DSH 0.3.0-rc.4 (Headless `dsh web`, systemd RSS watchdog)       │
│  │     └── Thin Plugin (Stateless: Streamable HTTP MCP + REST Wall)  │
│  ├── Independent Control Plane Daemon (Go / Rust)                    │
│  │     ├── Versioned REST/gRPC API + Streamable HTTP MCP Server      │
│  │     ├── Outbound Agent Gateway (mTLS/gRPC or NATS JetStream)      │
│  │     └── Static WebP Frame Store (GET /api/v1/nodes/{id}/frame)    │
│  └── PostgreSQL (nodes, leases, SKIP LOCKED tasks, fence_token,      │
│                  immutable audit_logs)                               │
└──────────────────────────────────────────────────────────────────────┘
        ▲  Outbound-Only mTLS Long-Lived Connection (Zero Inbound Ports)
        │  [Headscale v0.29.9 + >=2 Standalone derper Relays]
┌──────────────────────────────────────────────────────────────────────┐
│  Linux Chrome Fleet Nodes (10-500 Hosts, 7x24, tag:chrome-node)      │
│  ├── tailscaled (systemd, tagged preauthkey auto-enrollment)         │
│  ├── Outbound Node Agent (systemd)                                   │
│  │     ├── highest_seen_token fencing + 5s Lease renew               │
│  │     ├── 2-5s monotonic modifier dead-man's timer                  │
│  │     └── Normalized (nx, ny) Bezier input + on-demand WebP capture │
│  ├── Selkies v2.3.1 (Rust single binary, STRICTLY 127.0.0.1 ONLY)    │
│  │     └── Headless X11 (Xvfb) / Wayland (Smithay) + Computer Use    │
│  └── google-chrome-stable (Zero CDP, isolated --user-data-dir)       │
└──────────────────────────────────────────────────────────────────────┘
        ▲  Isolated Provisioning & Break-Glass Audit Only
┌──────────────────────────────────────────────────────────────────────┐
│  Infra & Audit Plane (tag:ops)                                       │
│  ├── Ansible AWX + Receptor (or SaltStack): Canary OS/Chrome/Binary  │
│  └── Teleport: Short-lived CA certs + BPF/protobuf SSH recording     │
└──────────────────────────────────────────────────────────────────────┘
```

## 2. Layer 1 — Headscale `0.29.x` Zero-Trust Mesh Design

### 2.1 Coordination & Relay Baseline
- **Headscale Version**: Pinned `v0.29.9` on a dedicated 7x24 cloud host with public IPv4 (+ IPv6).
- **Database**: SQLite with continuous **Litestream** replication to object storage (official Headscale maintainers discourage PostgreSQL). Do not upgrade to `0.30.0-beta.*` until GA and migration validation.
- **Standalone DERP Relays**: Deploy at least 2 independent `derper` nodes (region IDs `900`, `901`), exposing `TCP/443` (HTTPS) and `UDP/3478` (STUN), configured with:
  - `-verify-client-url=https://<headscale-host>/verify`
  - `-verify-client-url-fail-open=false`
  - Zero CDN/Cloudflare proxying in front of Headscale or `derper`.
- **Unattended Enrollment**: Control plane / provisioning automation issues short-lived single-use tagged `preauthkey` (`tag:chrome-node`). Expired tagged nodes automatically re-register with a fresh key (compliant with Headscale `0.29.7+`).

### 2.2 Strict Four-Tag HuJSON `grants` Policy
Explicit `"grants"` allowlist (CI-linted before `headscale policy reload`; never omit `"grants"`/`"acls"`):
- `tag:chrome-node` -> `tag:controller`: **ALLOW** only Control Plane mTLS/gRPC or NATS port (e.g., `TCP/8443` or `TCP/4222`).
- `tag:operator` -> `tag:controller`: **ALLOW** only Control Plane Web/API/MCP and DSH Web ports (e.g., `TCP/443`, `TCP/3080`).
- `tag:ops` -> `tag:chrome-node`, `tag:controller`: **ALLOW** only Teleport reverse-tunnel / AWX provisioning ports.
- `tag:chrome-node` <-> `tag:chrome-node`: **DENY ALL** (prevents lateral movement across browser fleet).
- `tag:operator` -> `tag:chrome-node`: **DENY ALL** (enforces zero direct operator-to-node video streaming at the network layer).

## 3. Layer 2 — Independent Control Plane Daemon & PostgreSQL Schema

### 3.1 Core PostgreSQL Tables
1. `nodes`: `node_id PK`, `tailscale_ip`, `hostname`, `group_tag`, `width INT`, `height INT`, `agent_version`, `selkies_version`, `chrome_version`, `status` (`online`/`offline`/`draining`), `highest_fence_token BIGINT NOT NULL DEFAULT 0`, `created_at`, `updated_at`.
2. `node_leases`: `node_id PK FK`, `holder_id`, `fence_token BIGINT NOT NULL`, `renew_time TIMESTAMPTZ NOT NULL`, `lease_duration_sec INT NOT NULL DEFAULT 45`. Swept every `5s`; expired leases mark the node `offline` within `30-90s`.
3. `fleet_tasks`: `task_id UUID PK`, `batch_id UUID`, `node_id FK`, `fence_token BIGINT NOT NULL`, `action_type`, `payload_json JSONB`, `approval_id`, `status` (`queued`/`dispatched`/`succeeded`/`failed`/`expired`), `attempts INT`, `scheduled_at`, `started_at`, `finished_at`, `error_code`, `error_message`.
   - Worker claiming MUST use `SELECT ... FROM fleet_tasks WHERE status = 'queued' ORDER BY scheduled_at FOR UPDATE SKIP LOCKED LIMIT N`.
4. `node_frames`: `node_id PK FK`, `frame_version BIGINT NOT NULL`, `content_type` (`image/webp`), `byte_size INT`, `sha256`, `storage_key`, `captured_at TIMESTAMPTZ`, `expires_at TIMESTAMPTZ`.
5. `audit_logs` (append-only): `id BIGSERIAL PK`, `occurred_at TIMESTAMPTZ`, `actor`, `source` (`dsh-mcp`/`web-ui`/`api`), `action`, `target_nodes TEXT[]`, `fence_token BIGINT`, `approved_by`, `outcome`, `details JSONB`.

### 3.2 Transport, Keepalive & Backpressure Contract
- **Option 1 (Primary): mTLS + gRPC Bidirectional Streaming**
  - Server and Agent MUST explicitly configure aligned Keepalive (`Time: 20s`, `Timeout: 10s`, `PermitWithoutStream: true`, server `MinTime: 15s`) to prevent `ENHANCE_YOUR_CALM` disconnects.
  - Per-node bounded send channel (e.g., capacity `32`) sits above HTTP/2's 65 KB flow-control window; full queues fail fast for that single node without blocking sibling nodes in a broadcast.
- **Option 2 (High-Fanout Alternative): NATS JetStream**
  - Per-node durable pull consumers with bounded `max_ack_pending` and `+WIP` progress heartbeats. Do not use `WORK_QUEUE` retention for multi-consumer broadcast streams.

### 3.3 External APIs & On-Demand Frame Delivery
- Versioned REST API (`/api/v1/nodes`, `/api/v1/tasks/broadcast`, `/api/v1/nodes/{id}/frame/capture`, `GET /api/v1/nodes/{id}/frame?v={ver}`).
- Standalone **Streamable HTTP MCP Server** (`/mcp`) exposing `cgc_list_nodes`, `cgc_capture_frame`, `cgc_act`, `cgc_broadcast_act`, and `cgc_recover_chrome` with mandatory approval gating whenever `target_nodes.length > 1`.

## 4. Layer 3 — Linux Node Agent, Loopback Selkies & Pure Chrome

### 4.1 Outbound Node Agent Safety Invariants
- **Fencing**: Persists/tracks `highest_seen_token`; rejects any RPC carrying `fence_token < highest_seen_token` with `ERR_STALE_FENCE_TOKEN`.
- **Local Modifier Dead-Man's Timer**: Maintains an in-memory set of depressed modifiers (`Control`, `Alt`, `Shift`, `Meta`) and mouse buttons plus a monotonic `2-5s` timer. Any stream disconnect, lease expiry, `fence_token` invalidation, action timeout, or `SIGTERM` immediately triggers local key-up release before exiting or idling.
- **Human-Like Input**: Converts normalized `(nx, ny) ∈ [0, 1]` into target pixel coordinates `(round(nx * width), round(ny * height))`, generates curved Bezier paths with bounded micro-jitter, and applies randomized key hold durations (`keyHoldMinMs..keyHoldMaxMs`).
- **On-Demand Single Frame Capture**: After action execution + configurable render settle delay (`300-800ms`), calls `http://127.0.0.1:<selkies-local-port>` Operator/Computer Use API once to grab 1 frame, compresses locally to WebP (default quality `75`), uploads the single frame to the Control Plane, and returns to idle (0% video encoding CPU).

### 4.2 Selkies `v2.3.1` Hard Lock-Down (Zero Real-Time Video Streaming)
- Single Rust binary (`v2.3.1`, MPL-2.0) running headless X11 (Xvfb) or Wayland (Smithay + Xwayland).
- Bound **exclusively to `127.0.0.1`** with master token authentication; WebRTC/WebSocket streaming endpoints are never exposed on Tailnet or host NICs.
- Zero continuous video encoder pipelines run during normal operation.

### 4.3 Pure Chrome Anti-Detection & Profile Separation
- Binary installation root (`/opt/cgc/releases/{slot-a,slot-b}`) is strictly separated from persistent Chrome data (`/var/lib/cgc/chrome-profiles/<node-id>`).
- Launches `google-chrome-stable --user-data-dir=/var/lib/cgc/chrome-profiles/<node-id>` with **zero** `--remote-debugging-port`, **zero** `--enable-automation`, and **zero** injected DOM scripts.

## 5. Layer 4 — Thin DSH `0.3.0-rc.4` Operator & AI Client

- **Runtime Pin**: Exact `@deepseek-ai/dsh@0.3.0-rc.4` on Node `^24.22.3 || >=26.13.1` + `pnpm`, running Headless `dsh web` under `systemd` (with RSS threshold monitoring and graceful idle-window restart for #16511).
- **Plugin Contract**: `package.json` pins `"engines": { "dsh": ">=0.3.0-rc.4 <0.4.0-0" }`. Zero fleet state or node credentials inside DSH.
- **MCP & UI**: Connects to the Control Plane's Streamable HTTP MCP Server; `sidebar.panellist` mounts `GroupControlWall` rendering static WebP `<img>` cards only, with normalized click-to-broadcast and mandatory multi-node approval confirmation.
- **Security Guardrails**: Never open untrusted Git repos in DSH with Workspace Changes enabled (#16597); strip `[::1]` from `NO_PROXY`/`no_proxy` on any Python `httpx` stdio MCP servers (#14514); verify config via `dsh web --dump-config`.

## 6. Layer 5 — Ops, Canary Upgrades & Repository Split Strategy

- **Provisioning & Canary Upgrades**: **Ansible AWX + Receptor** (or SaltStack) manages OS baseline, Chrome updates, and A/B atomic rollouts of Node Agent + Selkies across canary rings (`Ring 0: 5% -> Ring 1: 20% -> Ring 2: 100%`) gated on Control Plane lease health.
- **Audited Break-Glass SSH**: **Teleport** issues short-lived CA certs with full session recording; zero static SSH keys on the Control Plane or operator devices.
- **Repository Split**: Split future implementation cleanly into:
  1. `chrome-group-control-core` (Go/Rust Control Plane Daemon + Outbound Node Agent + PostgreSQL migrations + Headscale/AWX/Teleport infra manifests), and
  2. `chrome-group-control-dsh-plugin` (thin TypeScript DSH `0.3.0-rc.4` client plugin consuming only REST + Streamable HTTP MCP).
