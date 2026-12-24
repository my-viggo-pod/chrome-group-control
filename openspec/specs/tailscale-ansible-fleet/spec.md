# Tailscale and Ansible Fleet Specification

## Purpose

Define private mesh networking across N Linux target hosts using open-source Tailscale (or Headscale) and batch Linux command/configuration transport via Ansible (`ansible-flow-mcp` and playbooks).

## Requirements

### Requirement: Open-Source Tailscale Mesh Connectivity
All controlled Linux hosts and the DSH control host SHALL communicate over a private Tailscale (or self-hosted Headscale) WireGuard mesh using stable MagicDNS hostnames or Tailscale IPs.

#### Scenario: Node inventory addressing via Tailnet
- GIVEN N Linux hosts tagged with `tag:chrome-node` in the same Tailnet
- WHEN `ctx.chromeGroupControl` loads or refreshes the fleet inventory
- THEN each node SHALL resolve its SSH and Glass preview endpoints via its Tailscale MagicDNS hostname
- AND no public inbound ports SHALL be required on target Linux hosts

### Requirement: Ansible Batch Linux Command Transport
The system SHALL support batch Linux command execution, Chrome lifecycle operations, proxy switching, and profile maintenance across N nodes using Ansible via `@deepseek-ai/dsh-mcp-client` (`ansible-flow-mcp`) and repository playbooks.

#### Scenario: Running an idempotent batch command across a node group
- GIVEN an operator or AI agent targeting group `batch-a`
- WHEN a batch Linux maintenance command or playbook is triggered
- THEN the control plane SHALL dispatch the task through `ansible-flow-mcp` (defaulting to `check_mode` for dry-run verification when requested)
- AND the system SHALL return per-host structured success/failure results without blocking healthy nodes

### Requirement: Separation of Declarative Ops and Imperative GUI Actions
The system SHALL route OS-level maintenance (package updates, Chrome restarts, proxy configs, profile sync) through Ansible, reserving GUI input injection strictly for browser UI interactions.

#### Scenario: Recovering an unresponsive Chrome instance
- GIVEN a Linux node whose Chrome process has crashed or frozen
- WHEN recovery is requested
- THEN the system SHALL invoke the Ansible `chrome-fleet-ops.yml` playbook over Tailscale SSH rather than attempting blind GUI clicks
