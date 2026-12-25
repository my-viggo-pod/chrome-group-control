# Specification: Core Lifecycle & Optional Enterprise Ops Pack (`infra-ops-and-audit`)

## Purpose
Define the lean core lifecycle management path (for 10-100 nodes without heavy external ops platforms) alongside the strictly optional Enterprise Ops Pack (`deploy/optional-ops/`: Ansible AWX + Receptor and Teleport) for 100-500+ node fleets or strict compliance environments, keeping all OS/binary lifecycle operations isolated from the real-time GUI control path.

## Requirements

### Requirement: Core Lightweight Canary Self-Upgrade and Stateless Ansible CLI
Core deployments (10-100 nodes) SHALL support OS bootstrapping via lightweight stateless Ansible CLI playbooks (`deploy/node-installer/`) and staged canary upgrades (`Ring 0 -> Ring 1 -> Ring 2`) of Node Agent and Selkies binaries via Control-Plane-coordinated signed A/B slot switching (`/opt/cgc/releases/{slot-a,slot-b}`) with automatic rollback on lease-health failure, without requiring Ansible AWX or Teleport as mandatory runtime prerequisites. Provisioning MUST NOT use `ansible-flow-mcp` or the interactive GUI control plane.

#### Scenario: Staged Canary Upgrade With Automatic Rollback
- GIVEN a signed Node Agent or Selkies binary release is scheduled for 50 nodes
- WHEN the canary rollout promotes to Ring 0 (5 canary nodes) and health lease checks fail within the bake window
- THEN the rollout controller MUST halt promotion to Rings 1-2 and trigger A/B atomic rollback on Ring 0 without touching Chrome `--user-data-dir` profiles.

### Requirement: Optional Enterprise Ops Pack (Ansible AWX + Receptor & Teleport)
For 100-500+ node fleets or regulated environments, the repository SHALL provide an isolated, opt-in Enterprise Ops Pack under `deploy/optional-ops/` integrating **Ansible AWX + Receptor** (PostgreSQL-backed resilient mesh) for fleet-wide OS/Chrome lifecycle orchestration and **Teleport** (short-lived CA certificates, reverse tunnels, immutable JSON audit logs, and protobuf/BPF session recording) for break-glass SSH under `tag:ops`.

#### Scenario: Opt-In Enterprise Break-Glass Audit Trail
- GIVEN an enterprise deployment has enabled `deploy/optional-ops/` with Teleport under `tag:ops`
- WHEN an authorized engineer initiates a break-glass SSH session to a `tag:chrome-node` host
- THEN Teleport SHALL issue a time-bounded certificate, record the full terminal session and audit metadata, and expire access automatically upon session end
- AND disabling `deploy/optional-ops/` SHALL have zero impact on the core Control Plane, Node Agents, or `@my-viggo-pod/dsh-chrome-group-control` npm plugin.
