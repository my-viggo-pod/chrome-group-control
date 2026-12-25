# Proposal: v2 Production Decoupled Control Plane Architecture (Monorepo + Scoped npm Plugin)

## Summary
Replace the deprecated v0.1.0 in-process DSH plugin architecture (Topology A) with a production-grade, fault-tolerant decoupled **Monorepo multi-artifact architecture** built on:
- **Core Stack (Lean & Mandatory)**: **Headscale `0.29.x` (`v0.29.9`)** + ≥2 standalone `derper` relays, an **Independent Cloud Control Plane Daemon (Go/Rust + PostgreSQL via Docker Compose)**, **Outbound Linux Node Agents** + **loopback-only Selkies `v2.3.1` (MPL-2.0 Rust single binary)**, and the ultra-lightweight pluggable npm package **`@my-viggo-pod/dsh-chrome-group-control`** targeting pinned **`@deepseek-ai/dsh@0.3.0-rc.4`**.
- **Optional Enterprise Ops Pack (`deploy/optional-ops/`)**: **Ansible AWX + Receptor** and **Teleport** are decoupled as opt-in enterprise add-ons for 100–500+ node fleets or strict compliance environments, keeping core deployment lean and preserving DSH's lightweight pluggable plugin philosophy.

## Why the v0.1.0 Architecture Is Retired
Audit of the v0.1.0 stack exposed four fatal production blockers:
1. **DSH Host Fragility**: `@deepseek-ai/dsh` is Pre-1.0 with rapid breaking RC/alpha churn (`0.3.0-rc.5` / `0.4.0-alpha.1`), single-user local YAML state, hardcoded non-loopback UI restrictions, V8 heap OOM (#16511), and stdio MCP `SIGTERM -> SIGKILL` teardown. Hosting fleet state inside DSH guarantees total lease/job loss on restart.
2. **Unviable Solo-Beta Dependencies**: `Ntarasiuk/glass` (1 star, 2 forks, solo maintainer, Linux Beta requiring manual Wayland ScreenCast picker) and `ansible-flow-mcp` (`v0.1.3`, 3 stars, 1 contributor, hard `120s`/`300s` timeouts, `forks=5` thrashing) cannot serve as production foundations.
3. **Missing Distributed Safety Invariants**: No PostgreSQL durable queue, no monotonic fencing tokens against split-brain dispatch, no application-level health leases, and no local Node Agent dead-man's timer to release stuck modifier keys on network partition.
4. **Unacceptable Video Streaming Surface**: Live video streaming creates continuous encoder/bandwidth load and direct operator-to-node exposure. Production requires **zero real-time video streaming** and **strictly on-demand single WebP frame return**.

## Scope & Component Adoption Matrix

| Layer | Adopted Mature Component | Delivery Boundary | Retired Legacy Component |
|---|---|---|---|
| **Zero-Trust Mesh (Core)** | Headscale `v0.29.9` (SQLite + Litestream) + ≥2 standalone `derper` | `deploy/headscale/` & `deploy/derper/` | Implicit/unbounded Tailscale mesh |
| **Control Plane (Core)** | Custom Go/Rust Daemon + PostgreSQL (`SKIP LOCKED` + `fence_token`) | `services/control-plane/` (GHCR image + Docker Compose) | In-process DSH Node.js memory state |
| **Node Display & Input (Core)** | Selkies `v2.3.1` (MPL-2.0 Rust single binary) bound to `127.0.0.1` | Installed on `tag:chrome-node` via `deploy/node-installer/` | `Ntarasiuk/glass` + live WebRTC/QUIC streaming |
| **Node Agent (Core)** | Custom Outbound-Only Agent (mTLS/gRPC or NATS JetStream) | `services/node-agent/` (`linux/amd64`, `arm64` static binaries) | Hub-initiated SSH / MCP calls |
| **AI & Operator UI (Core)** | `@my-viggo-pod/dsh-chrome-group-control` on `@deepseek-ai/dsh@0.3.0-rc.4` | `packages/dsh-plugin/` -> **public npm package (`< 500 KB`)** | Stateful DSH plugin + stdio MCP + Desktop auto-update |
| **Lifecycle & Audit (Optional Pack)** | Core: signed A/B self-upgrade + stateless Ansible CLI; Optional: **AWX + Teleport** | `deploy/optional-ops/` (opt-in, zero core coupling) | `ansible-flow-mcp` + static Hub SSH keys |

## Hard Product Guarantees
- **Pluggable Lightweight npm Package**: `@my-viggo-pod/dsh-chrome-group-control` installs in seconds via `dsh plugin add`, requires only `controlPlaneUrl` + `apiToken`, bundles zero backend binaries, and removes cleanly.
- **Operator Workstation Independence**: The Linux Tailnet mesh, node leases, and scheduled tasks operate 7x24 on cloud infrastructure regardless of whether the operator's personal computer is online.
- **Zero Real-Time Video Streaming**: Enforced simultaneously at three layers (Selkies `127.0.0.1` bind, Headscale `grants` blocking `tag:operator -> tag:chrome-node`, and static `<img>`-only frontend).
- **Anti-Detection Integrity**: Pure `google-chrome-stable` with isolated persistent `--user-data-dir`, zero CDP, zero `--enable-automation`, zero DOM injection.
