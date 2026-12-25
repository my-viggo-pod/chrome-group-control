# Architecture Design: v2 Production Decoupled Control Plane (Monorepo + npm Plugin)

## 1. End-to-End 5-Layer Topology

```
[Operator Laptop: tag:operator]  (On-Demand Connection Only)
        │  HTTPS / SSH Tunnel (Tailnet)
        ▼
┌──────────────────────────────────────────────────────────────────────┐
│  Cloud Control Server (7x24, tag:controller)                         │
│  ├── DSH 0.3.0-rc.4 (Headless `dsh web`, systemd RSS watchdog)       │
│  │     └── @my-viggo-pod/dsh-chrome-group-control (npm, < 500 KB)    │
│  ├── Independent Control Plane Daemon (Go / Rust, Docker Compose)    │
│  │     ├── Versioned REST/gRPC API + Streamable HTTP MCP Server      │
│  │     ├── Outbound Agent Gateway (mTLS role=worker RBAC enforced)   │
│  │     └── Static WebP Frame Store (GET /api/v1/nodes/{id}/frame)    │
│  ├── PostgreSQL (nodes, leases, SKIP LOCKED tasks, fence_token,      │
│  │               immutable audit_logs)                               │
│  └── Local Execution Stack (`controller-local`, 127.0.0.1 loopback)  │
│        └── Node Agent -> Selkies v2.3.1 (127.0.0.1) -> Pure Chrome   │
└──────────────────────────────────────────────────────────────────────┘
        ▲  Outbound-Only mTLS Socket (role=worker: Unidirectional Auth)
        │  [Headscale v0.29.9 + >=2 Standalone derper Relays]
┌──────────────────────────────────────────────────────────────────────┐
│  Linux Chrome Fleet Nodes (10-500 Hosts, 7x24, tag:chrome-node)      │
│  ├── tailscaled (systemd, tagged preauthkey auto-enrollment)         │
│  ├── Outbound Node Agent (systemd, role=worker, A/B self-upgrade)    │
│  │     ├── highest_seen_token fencing + 5s Lease renew               │
│  │     ├── 2-5s monotonic modifier dead-man's timer                  │
│  │     └── Normalized (nx, ny) Bezier -> /api/computer-use + WebP    │
│  ├── Selkies v2.3.1 (Rust single binary, STRICTLY 127.0.0.1 ONLY)    │
│  │     └── Headless X11 (XTEST) / Wayland (Smithay wl_seat)          │
│  └── google-chrome-stable (Zero CDP, isolated --user-data-dir)       │
└──────────────────────────────────────────────────────────────────────┘
        ▲  Optional Enterprise Ops Pack (tag:ops, deploy/optional-ops/)
┌──────────────────────────────────────────────────────────────────────┐
│  Optional Ops & Audit Plane (100-500+ Scale / Compliance Opt-In)     │
│  ├── Ansible AWX + Receptor: Enterprise fleet orchestration          │
│  └── Teleport: Short-lived CA certs + BPF/protobuf SSH recording     │
└──────────────────────────────────────────────────────────────────────┘
```

## 2. Layer 1 — Headscale `0.29.x` Zero-Trust Mesh Design

### 2.1 Coordination & Relay Baseline
- **Headscale Version**: Pinned `v0.29.9` on a dedicated 7x24 cloud host with public IPv4 (+ IPv6).
- **Database**: SQLite with continuous **Litestream** replication to object storage (official Headscale maintainers discourage PostgreSQL). Do not upgrade to `0.30.0-beta.*` until GA and migration validation.
- **Standalone DERP Relays**: Deploy at least 2 independent `derper` nodes (region IDs `900`, `901`), exposing `TCP/443` (HTTPS) and `UDP/3478` (STUN), configured with `-verify-client-url=https://<headscale-host>/verify` and `-verify-client-url-fail-open=false`. Zero CDN/Cloudflare proxying in front of Headscale or `derper`.
- **Silent Mesh & Unattended Enrollment**: WireGuard remains silent when idle (near-zero CPU, drops unauthenticated UDP probes silently). Control plane / provisioning automation issues short-lived tagged `preauthkey` (`tag:chrome-node`) compliant with Headscale `0.29.7+`.

### 2.2 Strict Four-Tag HuJSON `grants` Policy
Explicit `"grants"` allowlist (CI-linted before `headscale policy reload`; never omit `"grants"`/`"acls"`):
- `tag:chrome-node` -> `tag:controller`: **ALLOW** only Control Plane mTLS/gRPC or NATS port (e.g., `TCP/8443` or `TCP/4222`).
- `tag:operator` -> `tag:controller`: **ALLOW** only Control Plane Web/API/MCP and DSH Web ports (e.g., `TCP/443`, `TCP/3080`).
- `tag:ops` -> `tag:chrome-node`, `tag:controller`: **ALLOW** only optional Teleport reverse-tunnel / Ansible provisioning ports.
- `tag:chrome-node` <-> `tag:chrome-node`: **DENY ALL** (Headscale omits peer workers from each worker's map, eliminating lateral visibility).
- `tag:operator` -> `tag:chrome-node`: **DENY ALL** (enforces zero direct operator-to-node video streaming at the network layer).

## 3. Layer 2 — Independent Control Plane Daemon & PostgreSQL Schema

### 3.1 Core PostgreSQL Tables
1. `nodes`: `node_id PK`, `tailscale_ip`, `hostname`, `group_tag`, `width INT`, `height INT`, `agent_version`, `selkies_version`, `chrome_version`, `status` (`online`/`offline`/`draining`), `highest_fence_token BIGINT NOT NULL DEFAULT 0`, `created_at`, `updated_at`.
2. `node_leases`: `node_id PK FK`, `holder_id`, `fence_token BIGINT NOT NULL`, `renew_time TIMESTAMPTZ NOT NULL`, `lease_duration_sec INT NOT NULL DEFAULT 45`. Swept every `5s`; expired leases mark the node `offline` within `30-90s`.
3. `fleet_tasks`: `task_id UUID PK`, `batch_id UUID`, `node_id FK`, `fence_token BIGINT NOT NULL`, `action_type`, `payload_json JSONB`, `approval_id`, `status` (`queued`/`dispatched`/`succeeded`/`failed`/`expired`), `attempts INT`, `scheduled_at`, `started_at`, `finished_at`, `error_code`, `error_message`.
   - Worker claiming MUST use `SELECT ... FROM fleet_tasks WHERE status = 'queued' ORDER BY scheduled_at FOR UPDATE SKIP LOCKED LIMIT N`.
4. `node_frames`: `node_id PK FK`, `frame_version BIGINT NOT NULL`, `content_type` (`image/webp`), `byte_size INT`, `sha256`, `storage_key`, `captured_at TIMESTAMPTZ`, `expires_at TIMESTAMPTZ`.
5. `audit_logs` (append-only): `id BIGSERIAL PK`, `occurred_at TIMESTAMPTZ`, `actor`, `source` (`dsh-mcp`/`web-ui`/`api`/`worker-rbac`), `action`, `target_nodes TEXT[]`, `fence_token BIGINT`, `approved_by`, `outcome`, `details JSONB`.

### 3.2 Unidirectional mTLS `role=worker` RBAC & `controller-local` Dual-Role Execution
- **Unidirectional Command Authority**: While workers initiate the outbound mTLS TCP/gRPC socket (preserving zero inbound ports on `tag:chrome-node`), every worker client certificate carries `role=worker` and its bound `node_id`. The Control Plane strictly restricts `role=worker` RPCs to self-heartbeat, assigned `task_id` execution receipts, and single WebP frame uploads—unconditionally rejecting (`PERMISSION_DENIED` + `audit_logs`) any worker attempt to issue commands, broadcasts, or cross-node queries.
- **Controller Dual-Role Execution (`controller-local`)**: The Control Plane server may co-host a local `Node Agent + 127.0.0.1 Selkies v2.3.1 + pure Chrome` stack registered as `controller-local`, connecting over `127.0.0.1` loopback through the exact same fencing, lease, frame, and audit pipeline.

### 3.3 Transport, Keepalive & Backpressure Contract
- **Primary: mTLS + gRPC Bidirectional Streaming** — aligned Keepalive (`Time: 20s`, `Timeout: 10s`, `PermitWithoutStream: true`, server `MinTime: 15s`) preventing `ENHANCE_YOUR_CALM`, plus per-node bounded send channels (`cap=32`) above HTTP/2's 65 KB flow-control window.
- **High-Fanout Alternative: NATS JetStream** — per-node durable pull consumers with bounded `max_ack_pending` and `+WIP` heartbeats (never `WORK_QUEUE` for multi-consumer broadcasts).

### 3.4 External APIs & On-Demand Frame Delivery
- Versioned REST API (`/api/v1/nodes`, `/api/v1/tasks/broadcast`, `/api/v1/nodes/{id}/frame/capture`, `GET /api/v1/nodes/{id}/frame?v={ver}`) with `X-CGC-Protocol-Version` header validation.
- Standalone **Streamable HTTP MCP Server** (`/mcp`) exposing `cgc_list_nodes`, `cgc_capture_frame`, `cgc_act`, `cgc_broadcast_act`, and `cgc_recover_chrome` with mandatory approval gating whenever `target_nodes.length > 1`.

## 4. Layer 3 — Linux Node Agent, Loopback Selkies & Pure Chrome

- **Outbound Node Agent**: Zero inbound ports; `role=worker` mTLS certificate; `highest_seen_token` fencing; `5s` lease renewal; **local `2-5s` monotonic modifier dead-man's timer** releasing all depressed keys (`Control`, `Alt`, `Shift`, `Meta`) and mouse buttons on disconnect/expiry/`SIGTERM`; normalized `(nx, ny)` Bezier input dispatched to local `http://127.0.0.1:<port>/api/computer-use`; post-action single-frame capture via local Selkies + WebP compression + single-frame upload.
- **Selkies `v2.3.1` (Rust single binary, MPL-2.0)**: Headless X11 (XTEST) or Wayland (Smithay compositor `wl_seat` + Xwayland), bound **strictly to `127.0.0.1`** with master token auth. Zero `ydotool` dependency and zero external WebRTC/WebSocket video streaming listeners.
- **Pure Chrome & Profile Isolation**: Binary slots (`/opt/cgc/releases/{slot-a,slot-b}`) separated from persistent profiles (`/var/lib/cgc/chrome-profiles/<node-id>`). Zero `--remote-debugging-port`, zero `--enable-automation`, zero DOM injection.

## 5. Layer 4 — Thin DSH `0.3.0-rc.4` Client & Monorepo npm Package Boundary

### 5.1 Monorepo Directory Layout (Single Repo, Multi-Artifact)
- `packages/dsh-plugin/` — **Only** directory published to npm as `@my-viggo-pod/dsh-chrome-group-control`.
- `services/control-plane/` — Go/Rust Control Plane daemon + PostgreSQL migrations (GHCR image + release binaries).
- `services/node-agent/` — Linux Outbound Node Agent (`linux/amd64`, `linux/arm64` static binaries).
- `contracts/` — Single-source-of-truth OpenAPI / Protobuf / JSON Schema definitions verified across TS and Go/Rust in CI.
- `deploy/` — `headscale/`, `derper/`, `control-plane/docker-compose.yml`, `node-installer/`, and `optional-ops/` (AWX + Teleport).
- `openspec/` & `.github/workflows/` — Specs, CI gates, and automated npm OIDC + GoReleaser/container release pipelines.

### 5.2 npm Package Specification (`@my-viggo-pod/dsh-chrome-group-control`)
- `"name": "@my-viggo-pod/dsh-chrome-group-control"`, `"type": "module"`, `"publishConfig": { "access": "public", "provenance": true }`.
- `"main": "./dist/host/index.js"`, `"types": "./dist/host/index.d.ts"`.
- `"exports"`: `.` (host), `./client` (static WebP wall UI), `./shared` (types, Zod schemas, `X-CGC-Protocol-Version`), `./package.json`.
- `"dsh"`: `bundle.patch: "./cordis.patch.yml"`, `client.platform: "web"`, `client.inject: ["@deepseek-ai/dsh-client-ui-layout", "@deepseek-ai/dsh-client-ui-sidebar"]`.
- `"engines"`: `{ "node": "^24.22.3 || >=26.13.1", "dsh": ">=0.3.0-rc.4 <0.4.0-0" }`.
- `"peerDependencies"`: `{ "@deepseek-ai/cordis": "^4.2.0", "react": "^19.0.0" }`.
- `"files"`: `["dist", "cordis.patch.yml", "config/cordis.patch.example.yml", "README.md", "README.zh-CN.md", "LICENSE", "CHANGELOG.md"]` (`< 500 KB` budget enforced in CI).
- **Runtime Guardrails**: Pinned Headless `dsh web` (`@deepseek-ai/dsh@0.3.0-rc.4`) under `systemd` with RSS rotation (#16511), zero untrusted Git repos in Workspace Changes (#16597), `NO_PROXY` `[::1]` override on any coexisting Python `httpx` stdio MCP (#14514).

## 6. Layer 5 — Lean Core Lifecycle vs Optional Enterprise Ops Pack

- **Core Lifecycle (10–100 Nodes, Mandatory)**: Control-Plane-coordinated signed binary canary rollout (`Ring 0 -> Ring 1 -> Ring 2`) with A/B slot switching (`/opt/cgc/releases/{slot-a,slot-b}`) and automatic lease-health rollback + lightweight stateless Ansible CLI playbooks (`deploy/node-installer/`). Zero heavy platform dependencies.
- **Optional Enterprise Ops Pack (`deploy/optional-ops/`, 100–500+ Nodes / Compliance)**: Opt-in manifests integrating **Ansible AWX + Receptor** and **Teleport** under `tag:ops`. Completely decoupled from core services and the npm plugin.
