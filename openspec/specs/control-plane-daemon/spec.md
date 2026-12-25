# Specification: Independent Control Plane Daemon (`control-plane-daemon`)

## Purpose
Define the standalone, persistent, 7x24 Control Plane service (`tag:controller`) backed by PostgreSQL that owns fleet inventory, node leases, task scheduling, split-brain fencing, on-demand static WebP frame caching, and versioned REST/gRPC + Streamable HTTP MCP APIs.

## Requirements

### Requirement: PostgreSQL Single Source of Truth and Durable Task Queue
The Control Plane SHALL run as an independent Go or Rust daemon backed by PostgreSQL (never in-process DSH memory or local YAML), persisting `nodes`, `leases`, `tasks`, `frame_metadata`, and immutable `audit_logs`. Batch task claiming MUST use `SELECT ... FOR UPDATE SKIP LOCKED` (and `pg_advisory_xact_lock` where transaction-scoped mutual exclusion is needed), and MUST NOT rely on `LISTEN/NOTIFY` as a durable queue.

#### Scenario: Control Plane Restart Without Fleet State Loss
- GIVEN 100 enrolled Linux Chrome nodes and 20 queued or in-flight batch tasks stored in PostgreSQL
- WHEN the Control Plane daemon restarts or upgrades
- THEN all node metadata, lease expiration timestamps, audit records, and monotonic `fence_token` counters SHALL survive intact
- AND uncompleted tasks SHALL resume or fail safely according to lease state without losing audit history.

### Requirement: Monotonic Fencing Tokens Against Split-Brain Dispatch
The Control Plane MUST issue a monotonically increasing `fence_token BIGINT` per node lease or control grant and attach it to every dispatched command so stale controllers or delayed network packets cannot execute out-of-order actions.

#### Scenario: Stale Command Rejection
- GIVEN Node `linux-01` holds active `fence_token = 42`
- WHEN a delayed or split-brain command carrying `fence_token = 41` arrives
- THEN the command MUST be rejected with a structured fencing violation error and recorded in `audit_logs`.

### Requirement: Application-Level Node Leases and Health Detection
The Control Plane SHALL maintain application-level node leases modeled on Kubernetes `Lease` (`renew_time` checked every 5s, marking unresponsive nodes unschedulable within 30-90s) rather than waiting for dial or command timeouts.

#### Scenario: Rapid Unhealthy Node Isolation
- GIVEN Node `linux-07` loses power and stops renewing its lease
- WHEN the 30-90s grace window elapses
- THEN the Control Plane SHALL transition `linux-07` to `offline` in PostgreSQL and exclude it from subsequent broadcast dispatches without stalling healthy nodes.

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
