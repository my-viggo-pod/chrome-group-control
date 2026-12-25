# Architecture Design: v2 Production Decoupled Control Plane (Monorepo + npm Plugin)

## 1. End-to-End 5-Layer Topology

```
[Operator Laptop: tag:operator]  (On-Demand Connection Only — May Disconnect Mid-Task)
        │  HTTPS / SSH Tunnel (Tailnet)
        ▼
┌──────────────────────────────────────────────────────────────────────┐
│  Cloud Control Server (7x24, tag:controller)                         │
│  ├── DSH 0.3.0-rc.4 (Headless `dsh web`, systemd RSS watchdog)       │
│  │     └── @my-viggo-pod/dsh-chrome-group-control (npm, < 500 KB)    │
│  │           ├── Native Settings (controlPlaneUrl, apiToken)         │
│  │           └── GroupControlWall + Fleet/Node Config Panel          │
│  ├── Independent Control Plane Daemon (Go / Rust, Docker Compose)    │
│  │     ├── Versioned REST/gRPC API + Streamable HTTP MCP Server      │
│  │     ├── Outbound Agent Gateway (mTLS role=worker RBAC enforced)   │
│  │     ├── Static WebP Frame Store (GET /api/v1/nodes/{id}/frame)    │
│  │     └── Artifact Grant Service (Presigned PUT / Chunked HTTPS)    │
│  ├── PostgreSQL (nodes, leases, SKIP LOCKED tasks, fence_token,      │
│  │               task_artifacts, fleet_settings, audit_logs)         │
│  ├── Optional Lightweight S3 Store (MinIO / Garage / R2 for files)   │
│  └── Local Execution Stack (`controller-local`, 127.0.0.1 loopback)  │
│        └── Node Agent -> Selkies v2.3.1 (127.0.0.1) -> Pure Chrome   │
└──────────────────────────────────────────────────────────────────────┘
        ▲  Outbound-Only mTLS Socket (role=worker: Unidirectional Auth)
        │  [Headscale v0.29.9 + >=2 Standalone derper Relays]
┌──────────────────────────────────────────────────────────────────────┐
│  Linux Chrome Fleet Nodes (10-500 Hosts, 7x24, tag:chrome-node)      │
│  ├── tailscaled (systemd, tagged preauthkey auto-enrollment)         │
│  ├── Outbound Node Agent (systemd, role=worker, A/B self-upgrade)    │
│  │     ├── Task-Scoped Chrome Lifecycle (0 Chrome when idle)         │
│  │     ├── Local `inotify`/`stat` Declarative CompletionSpec Check   │
│  │     ├── highest_seen_token fencing + 5s Lease renew               │
│  │     ├── 2-5s monotonic modifier dead-man's timer                  │
│  │     └── Normalized (nx, ny) Bezier -> /api/computer-use + WebP    │
│  ├── Selkies v2.3.1 (Rust single binary, STRICTLY 127.0.0.1 ONLY)    │
│  │     └── Headless X11 (XTEST) / Wayland (Smithay wl_seat)          │
│  └── google-chrome-stable (Zero CDP, configurable profile/downloads) │
└──────────────────────────────────────────────────────────────────────┘
        ▲  Optional Enterprise Ops Pack (tag:ops, deploy/optional-ops/)
┌──────────────────────────────────────────────────────────────────────┐
│  Optional Ops & Audit Plane (100-500+ Scale / Compliance Opt-In)     │
│  ├── Ansible AWX + Receptor: Enterprise fleet orchestration          │
│  └── Teleport: Short-lived CA certs + BPF/protobuf SSH recording     │
└──────────────────────────────────────────────────────────────────────┘
```

## 2. Layer 1 — Headscale `0.29.x` Zero-Trust Mesh Design

- **Headscale Version**: Pinned `v0.29.9` on a dedicated 7x24 cloud host with SQLite + **Litestream** replication. Do not upgrade to `0.30.0-beta.*` until GA.
- **Standalone DERP Relays**: ≥2 independent `derper` nodes (region IDs `900`, `901`, `TCP/443` + `UDP/3478`, zero CDN proxy, `-verify-client-url-fail-open=false`).
- **Four-Tag HuJSON `grants` Policy** (CI-linted):
  - `tag:chrome-node` -> `tag:controller`: ALLOW only Control Plane mTLS/gRPC port (+ HTTPS artifact upload port if co-hosted).
  - `tag:operator` -> `tag:controller`: ALLOW only Control Plane Web/API/MCP and DSH Web ports.
  - `tag:ops` -> `tag:chrome-node`, `tag:controller`: ALLOW only optional Teleport / Ansible provisioning ports.
  - `tag:chrome-node` <-> `tag:chrome-node`: **DENY ALL**.
  - `tag:operator` -> `tag:chrome-node`: **DENY ALL** (enforces zero direct streaming at network layer).

## 3. Layer 2 — Independent Control Plane Daemon & PostgreSQL State Machine

### 3.1 Core PostgreSQL Tables (Zero Optional Ops Pack Required)
PostgreSQL is part of the lean core Docker Compose stack (`deploy/control-plane/docker-compose.yml`) and does NOT require AWX, Teleport, or any optional enterprise add-on.
1. `nodes`: `node_id PK`, `tailscale_ip`, `hostname`, `group_tag`, `width INT`, `height INT`, `chrome_profile_dir`, `chrome_download_dir`, `agent_version`, `selkies_version`, `chrome_version`, `status`, `highest_fence_token BIGINT NOT NULL DEFAULT 0`, `created_at`, `updated_at`.
2. `node_leases`: `node_id PK FK`, `holder_id`, `fence_token BIGINT NOT NULL`, `renew_time TIMESTAMPTZ NOT NULL`, `lease_duration_sec INT NOT NULL DEFAULT 45`. Swept every `5s`; expired leases mark the node `offline` and transition orphaned tasks to `failed`/`expired`.
3. `fleet_tasks`: `task_id UUID PK`, `batch_id UUID`, `node_id FK`, `fence_token BIGINT NOT NULL`, `action_type`, `payload_json JSONB`, `completion_spec_json JSONB`, `approval_id`, `status` (`queued`/`dispatched`/`running`/`verifying`/`completed`/`failed`/`expired`), `attempts INT`, `scheduled_at`, `started_at`, `finished_at`, `error_code`, `error_message`. Claimed via `SELECT ... FOR UPDATE SKIP LOCKED`.
4. `node_frames`: `node_id PK FK`, `frame_version BIGINT NOT NULL`, `content_type` (`image/webp`), `byte_size INT`, `sha256`, `storage_key`, `captured_at TIMESTAMPTZ`, `expires_at TIMESTAMPTZ`.
5. `task_artifacts`: `artifact_id UUID PK`, `task_id FK`, `node_id FK`, `filename`, `byte_size BIGINT`, `sha256`, `storage_key`, `uploaded_at TIMESTAMPTZ`, `expires_at TIMESTAMPTZ`.
6. `fleet_settings`: key-value persisted operator configuration (controller metadata, default paths, optional `ansible_bin_path` / playbook paths).
7. `audit_logs` (append-only): `id BIGSERIAL PK`, `occurred_at TIMESTAMPTZ`, `actor`, `source`, `action`, `target_nodes TEXT[]`, `fence_token BIGINT`, `approved_by`, `outcome`, `details JSONB`.

### 3.2 Unidirectional mTLS `role=worker` RBAC & `controller-local` Dual-Role Execution
- **Unidirectional Command Authority**: Workers initiate the outbound mTLS TCP/gRPC socket (zero inbound node ports) using a `role=worker` certificate bound to their `node_id`. The Control Plane restricts `role=worker` RPCs strictly to self-heartbeat, progress/completion receipts for assigned `task_id`s, artifact upload grant requests, and single WebP frame uploads—rejecting (`PERMISSION_DENIED` + `audit_logs`) any worker attempt to issue commands, broadcasts, or cross-node queries.
- **Controller Dual-Role Execution (`controller-local`)**: The Control Plane server may co-host a local `Node Agent + 127.0.0.1 Selkies v2.3.1 + pure Chrome` stack registered as `controller-local` over `127.0.0.1` loopback.

### 3.3 Transport, Backpressure & Out-of-Band Artifact Return
- **Control Stream**: mTLS + gRPC Bidirectional Streaming (aligned Keepalive + per-node bounded send channels `cap=32`) or NATS JetStream durable pull consumers.
- **Artifact Upload**: Large task outputs bypass gRPC and PostgreSQL; workers upload via short-lived **Presigned PUT URL** (MinIO / Garage / R2) or dedicated `role=worker` mTLS chunked HTTPS endpoint (`PUT /api/v1/worker/tasks/{task_id}/artifacts/{filename}`), then report `artifact_key + sha256` via gRPC.

## 4. Layer 3 — Task-Scoped Linux Node Agent, Loopback Selkies & Pure Chrome

- **Task-Scoped Chrome Lifecycle**: Zero Chrome processes run while idle. On task dispatch, Node Agent launches `127.0.0.1 Selkies` + `google-chrome-stable`, keeps the task alive even if the operator disconnects, and gracefully shuts down Chrome once the task reaches a terminal state (preserving `--user-data-dir` on disk).
- **Local Declarative `CompletionSpec` Check**: Evaluates file outputs locally via Linux `inotify` + `stat()` (checking glob, excluding `.crdownload`/`.part`, verifying size stability + `sha256`)—zero arbitrary shell scripts and zero Ansible SSH polling.
- **Zero-CDP Custom Profile & Download Paths**: Before starting Chrome, Node Agent canonicalizes configured `chrome_profile_dir` and `chrome_download_dir` inside allowed root prefixes (preventing `../` traversal) and writes `<profile_dir>/Default/Preferences` (`download.default_directory`, `savefile.default_directory`, `download.prompt_for_download: false`) with zero CDP flags.
- **Input & Safety**: Local `2-5s` monotonic modifier dead-man's timer; normalized `(nx, ny)` Bezier input via `http://127.0.0.1:<port>/api/computer-use` (X11 XTEST / Wayland Smithay `wl_seat`, zero `ydotool`); on-demand single WebP frame capture.

## 5. Layer 4 — Thin DSH `0.3.0-rc.4` Client, UI Config & Monorepo npm Package Boundary

### 5.1 Monorepo Directory Layout
- `packages/dsh-plugin/` — **Only** directory published to npm as `@my-viggo-pod/dsh-chrome-group-control`.
- `services/control-plane/` — Go/Rust Control Plane daemon + PostgreSQL migrations.
- `services/node-agent/` — Linux Outbound Node Agent (`linux/amd64`, `linux/arm64` static binaries).
- `contracts/` — Single-source-of-truth OpenAPI / Protobuf / JSON Schema definitions.
- `deploy/` — `headscale/`, `derper/`, `control-plane/docker-compose.yml`, `node-installer/`, and `optional-ops/` (AWX + Teleport).

### 5.2 Full UI Configurability (Dual-Layer)
- **DSH `Settings -> Plugins` (`@deepseek-ai/schemastery`)**: Plugin connection settings (`controlPlaneUrl`, volatile `apiToken`, approval/timeout defaults).
- **In-Wall Fleet & Node Config Panel (REST-backed)**: Edits controller metadata, worker nodes, per-node `chrome_profile_dir`, per-node `chrome_download_dir`, and optional `ansible_bin_path` directly in Control Plane PostgreSQL—working seamlessly even from non-loopback browser origins where DSH hides native plugin settings (#9103).

### 5.3 npm Package Specification (`@my-viggo-pod/dsh-chrome-group-control`)
- `"name": "@my-viggo-pod/dsh-chrome-group-control"`, `"type": "module"`, `"publishConfig": { "access": "public", "provenance": true }`, `< 500 KB` budget.
- `"engines"`: `{ "node": "^24.22.3 || >=26.13.1", "dsh": ">=0.3.0-rc.4 <0.4.0-0" }`; `"peerDependencies"`: `{ "@deepseek-ai/cordis": "^4.2.0", "react": "^19.0.0" }`.
- `"exports"`: `.`, `./client`, `./shared`, `./package.json`; strict `"files"` allowlist; `X-CGC-Protocol-Version` header negotiation.

## 6. Layer 5 — Lean Core Lifecycle vs Optional Enterprise Ops Pack

- **Core Lifecycle (10–100 Nodes, Mandatory)**: Control-Plane-coordinated signed binary canary rollout (`Ring 0 -> Ring 1 -> Ring 2`) with A/B slot switching (`/opt/cgc/releases/{slot-a,slot-b}`) + lightweight stateless Ansible CLI playbooks (`deploy/node-installer/`).
- **Optional Enterprise Ops Pack (`deploy/optional-ops/`, 100–500+ Nodes / Compliance)**: Opt-in manifests integrating **Ansible AWX + Receptor** and **Teleport** under `tag:ops`.
