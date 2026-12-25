# Specification: Independent Control Plane Daemon (`control-plane-daemon`)

## Purpose
Define the standalone, persistent, 7x24 Control Plane service (`tag:controller`) backed by PostgreSQL that owns fleet inventory, node leases, task-scoped state machine & declarative `CompletionSpec` verification, artifact presigned/chunked ingestion, dynamic per-node configuration, split-brain fencing, strict unidirectional `role=worker` mTLS command authority, dual-role local execution (`controller-local`), on-demand static WebP frame caching, and versioned REST/gRPC + Streamable HTTP MCP APIs.

## Requirements

### Requirement: PostgreSQL Single Source of Truth and Durable Task State Machine
The Control Plane SHALL run as an independent Go or Rust daemon backed by PostgreSQL (part of the lean core stack—requiring zero Optional Ops Pack components such as AWX or Teleport), persisting `nodes`, `node_leases`, `fleet_tasks`, `node_frames`, `task_artifacts`, `fleet_settings`, and immutable `audit_logs`. Batch task claiming MUST use `SELECT ... FOR UPDATE SKIP LOCKED` (and `pg_advisory_xact_lock` where transaction-scoped mutual exclusion is needed), and MUST NOT rely on `LISTEN/NOTIFY` as a durable queue. Task state transitions (`queued -> dispatched -> running -> verifying -> completed | failed | expired`) MUST be enforced monotonically so out-of-order worker reports cannot overwrite terminal states and dead/powered-off nodes are transitioned to `failed`/`expired` on lease timeout.

#### Scenario: Operator Disconnects Mid-Task Without Interrupting Background Execution
- GIVEN an operator submits a task ("open GitHub Trending, search top-starred repo, download archive") to `node-a` with a declarative `CompletionSpec`
- WHEN the operator closes their workstation and disconnects from `tag:controller`
- THEN `fleet_tasks` in PostgreSQL SHALL keep the task active, ingest asynchronous `ReportTaskProgress` / `ReportTaskResult` events from `node-a`, and persist final completion metadata, `sha256`, WebP frame, and artifact reference for retrieval when the operator reconnects.

### Requirement: Declarative CompletionSpec and Out-of-Band Artifact Return
For file-producing tasks, the Control Plane SHALL attach a structured declarative `CompletionSpec` JSON (e.g., `watch_dir`, `glob`, `exclude_suffix: [".crdownload", ".part"]`, `stable_window_ms`, `timeout_sec`) rather than arbitrary shell scripts or Ansible SSH polling. Upon worker verification, large file artifacts MUST NOT traverse the gRPC control stream or PostgreSQL; the Control Plane SHALL either issue a short-lived task-scoped **Presigned PUT URL** (S3-compatible MinIO / Garage / R2) or expose a dedicated `role=worker` mTLS chunked HTTPS upload endpoint (`PUT /api/v1/worker/tasks/{task_id}/artifacts/{filename}`).

#### Scenario: Large Download Artifact Returned Over Presigned HTTPS
- GIVEN `node-a` completes a Chrome download and local `inotify`/`stat` verification confirms a stable `.zip` file matching `CompletionSpec`
- WHEN `node-a` requests an upload grant for `task_id`
- THEN the Control Plane SHALL issue a time-bounded Presigned PUT URL (or chunked upload token) scoped exclusively to that `task_id`
- AND once uploaded, `node-a` SHALL report `artifact_key`, `sha256`, and final static WebP frame over the mTLS control tunnel.

### Requirement: Dynamic Fleet and Per-Node Configuration Store
The Control Plane SHALL persist and serve operator-editable configuration via versioned REST APIs (`/api/v1/settings`, `/api/v1/nodes/{id}/config`), covering controller metadata, managed worker nodes, per-node `chrome_profile_dir`, per-node `chrome_download_dir`, and optional `ansible_bin_path` / playbook paths, pushing validated configuration updates to target Node Agents without requiring manual SSH edits.

#### Scenario: Operator Updates Per-Node Chrome Profile and Download Paths From UI
- GIVEN an operator edits `chrome_profile_dir` and `chrome_download_dir` for `node-a` in the DSH UI
- WHEN the Control Plane validates the paths against allowed root prefixes and persists them in PostgreSQL
- THEN subsequent tasks dispatched to `node-a` SHALL apply the updated profile and download directories automatically.

### Requirement: Monotonic Fencing Tokens Against Split-Brain Dispatch
The Control Plane MUST issue a monotonically increasing `fence_token BIGINT` per node lease or control grant and attach it to every dispatched command so stale controllers or delayed network packets cannot execute out-of-order actions.

#### Scenario: Stale Command Rejection
- GIVEN Node `linux-01` holds active `fence_token = 42`
- WHEN a delayed or split-brain command carrying `fence_token = 41` arrives
- THEN the command MUST be rejected with a structured fencing violation error and recorded in `audit_logs`.

### Requirement: Strict Unidirectional Command Authority (mTLS `role=worker` RBAC)
While the underlying mTLS/gRPC socket is initiated outbound by each `tag:chrome-node` to preserve zero inbound node ports, the Control Plane MUST enforce strict unidirectional command authority at the application protocol and mTLS certificate RBAC layer. Any peer authenticated with a `role=worker` certificate SHALL only be permitted to submit its own lease heartbeat, progress/execution receipts for assigned `task_id`s, artifact upload grant requests for assigned `task_id`s, and on-demand single WebP frames, and MUST be unconditionally denied from issuing control commands, broadcasts, or cross-node inventory queries.

#### Scenario: Worker Reverse-Command Rejection
- GIVEN a compromised `tag:chrome-node` holds a valid `role=worker` mTLS certificate on an active tunnel socket
- WHEN the worker attempts to invoke a dispatch, broadcast, or node-listing RPC against the Control Plane
- THEN the Control Plane MUST reject the request with `PERMISSION_DENIED`
- AND MUST record the unauthorized attempt in immutable `audit_logs`.

### Requirement: Controller Dual-Role Local Execution Node (`controller-local`)
The Control Plane host (`tag:controller`) SHALL support running a co-located local `Node Agent + 127.0.0.1 Selkies v2.3.1 + pure Chrome` runtime registered as `controller-local`, communicating strictly over `127.0.0.1` loopback while obeying the exact same `fence_token`, lease, task-scoped lifecycle, on-demand WebP frame, and audit invariants as remote worker nodes.

#### Scenario: Controller Participating in Fleet Broadcast as `controller-local`
- GIVEN `controller-local` and 10 remote `tag:chrome-node` workers are enrolled and healthy
- WHEN an approved broadcast targets `["controller-local", "linux-01", ...]`
- THEN the Control Plane SHALL dispatch to `controller-local` over `127.0.0.1` loopback in parallel with remote workers
- AND `controller-local` SHALL return its execution receipt and single WebP frame through the identical task and frame pipeline.

### Requirement: Application-Level Node Leases and Health Detection
The Control Plane SHALL maintain application-level node leases modeled on Kubernetes `Lease` (`renew_time` checked every 5s, marking unresponsive nodes unschedulable within 30-90s) rather than waiting for dial or command timeouts.

#### Scenario: Rapid Unhealthy Node Isolation
- GIVEN Node `linux-07` loses power and stops renewing its lease
- WHEN the 30-90s grace window elapses
- THEN the Control Plane SHALL transition `linux-07` to `offline` in PostgreSQL, fail any in-flight tasks assigned to it, and exclude it from subsequent broadcast dispatches without stalling healthy nodes.

### Requirement: Outbound-Only Transport With Explicit Keepalive and Backpressure
The Control Plane SHALL accept outbound-only persistent connections from Node Agents over mTLS/gRPC bidirectional streaming (with aligned client/server Keepalive parameters to prevent `ENHANCE_YOUR_CALM` disconnects and bounded per-node queues above HTTP/2 flow control) or NATS JetStream (durable pull consumers with bounded `max_ack_pending` and `+WIP` heartbeats).

#### Scenario: Slow Node Backpressure Isolation
- GIVEN a broadcast action targets 100 nodes and 1 node stalls on network congestion
- WHEN the Control Plane enqueues the command
- THEN the bounded per-node queue SHALL reject or time out only the stalled node's task without blocking dispatch to the remaining 99 healthy nodes.

### Requirement: On-Demand Static WebP Frame Store and Standalone Streamable HTTP MCP
The Control Plane SHALL store on-demand single WebP frames uploaded by Node Agents (versioned, TTL-bounded) and serve them via `GET /api/v1/nodes/{id}/frame?v={ver}`, while exposing versioned REST/gRPC APIs and a standalone **Streamable HTTP MCP Server** (never stdio MCP) for AI clients such as DSH `0.3.0-rc.4`.

#### Scenario: Broadcast Approval Gating and Post-Action Frame Update
- GIVEN an AI or operator requests a multi-node broadcast action via Streamable HTTP MCP or REST API
- WHEN `targets.length > 1` and explicit approval has not been granted
- THEN the Control Plane MUST reject execution with HTTP `403` / structured approval-required error
- AND once approved and executed, the Control Plane SHALL ingest exactly 1 refreshed static WebP frame per target node and publish the new `frameVersion` metadata.
