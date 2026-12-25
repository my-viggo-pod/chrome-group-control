# Specification: Infrastructure Lifecycle & Break-Glass Audit Plane (`infra-ops-and-audit`)

## Purpose
Define the dedicated operational automation and audited break-glass access plane (`tag:ops`) that manages Linux OS provisioning, Chrome/Agent/Selkies canary upgrades, and emergency SSH access strictly separated from the real-time GUI fleet control plane.

## Requirements

### Requirement: Enterprise Fleet Provisioning and Canary Lifecycle
OS bootstrapping, `google-chrome-stable` updates, and stateless Node Agent / Selkies binary deployments MUST be orchestrated by **Ansible AWX + Receptor** (PostgreSQL-backed resilient mesh) or **SaltStack**, using staged canary rings and A/B atomic rollback. Provisioning MUST NOT use `ansible-flow-mcp` or the interactive GUI control plane.

#### Scenario: Staged Canary Upgrade With Automatic Rollback
- GIVEN a new Node Agent or Selkies binary release is scheduled for 200 nodes
- WHEN AWX rolls out to Ring 0 (5 canary nodes) and health lease checks fail within the bake window
- THEN the deployment pipeline MUST halt promotion to Rings 1-3 and trigger A/B atomic rollback on Ring 0 without touching Chrome `--user-data-dir` profiles.

### Requirement: Audited Break-Glass Emergency Access
Human operator emergency SSH access to `tag:chrome-node` or `tag:controller` hosts MUST be routed exclusively through **Teleport** (short-lived CA certificates, reverse tunnels, immutable JSON audit logs, and protobuf/BPF session recording), with zero static long-lived SSH private keys stored on the Control Plane or operator laptops.

#### Scenario: Break-Glass Troubleshooting Audit Trail
- GIVEN a node experiences an OS-level display fault requiring manual shell inspection
- WHEN an authorized engineer initiates a break-glass SSH session via Teleport
- THEN Teleport SHALL issue a time-bounded certificate, record the full terminal session and audit metadata, and expire access automatically upon session end.
