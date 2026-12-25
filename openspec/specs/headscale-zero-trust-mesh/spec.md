# Specification: Headscale Zero-Trust Mesh (`headscale-zero-trust-mesh`)

## Purpose
Define the persistent 7x24 WireGuard overlay network powered by self-hosted Headscale `0.29.x` and standalone `derper` relays, enforcing strict star-topology tag isolation and unattended Linux node enrollment independent of operator workstation presence.

## Requirements

### Requirement: Pinned Headscale 0.29.x Control Coordination and Durable Backup
The network coordination plane SHALL run self-hosted Headscale pinned to the `0.29.x` release line (`v0.29.9`) on a 7x24 cloud host with SQLite storage and continuous Litestream replication, and MUST NOT deploy pre-release `0.30.0-beta.*` or unsupported PostgreSQL backends in production.

#### Scenario: Operator Workstation Offline Mesh Continuity
- GIVEN Headscale `v0.29.9` and the cloud Control Plane (`tag:controller`) are running 7x24
- AND N Linux Chrome nodes (`tag:chrome-node`) have enrolled via `systemd`-managed `tailscaled`
- WHEN the operator workstation (`tag:operator`) is powered off or disconnected from the mesh
- THEN all N Linux Chrome nodes SHALL remain connected to the Tailnet and maintain active outbound sessions to `tag:controller`
- AND scheduled fleet jobs and health leases SHALL continue without interruption.

### Requirement: Standalone Redundant DERP Relays
The mesh infrastructure MUST deploy at least 2 standalone `derper` relay nodes (custom region IDs `900-999`, TCP/443 and UDP/3478) configured with `-verify-client-url` and `-verify-client-url-fail-open=false`, MUST NOT rely solely on embedded DERP, and MUST NOT place Cloudflare or header-stripping CDN proxies in front of Headscale or `derper`.

#### Scenario: Fail-Closed Relay Verification Under NAT Traversal
- GIVEN two Linux nodes behind symmetric NAT require DERP relay fallback
- WHEN a node connects to a standalone `derper` node
- THEN `derper` SHALL verify node membership against Headscale before forwarding encrypted WireGuard packets
- AND if one `derper` node goes offline, traffic SHALL fail over to the second standalone `derper` node.

### Requirement: Four-Tag Minimal-Privilege Grants Isolation
Headscale policy MUST explicitly define a HuJSON `"grants"` allowlist (never relying on implicit default-allow when `"acls"`/`"grants"` are omitted) across four roles (`tag:controller`, `tag:chrome-node`, `tag:operator`, `tag:ops`), and MUST be validated in CI before reload.

#### Scenario: Strict Star Topology and Zero Direct Streaming Path
- GIVEN the production Headscale HuJSON policy is active
- WHEN a compromised `tag:chrome-node` attempts to connect to another `tag:chrome-node`
- THEN the connection MUST be denied by the mesh policy
- AND when `tag:operator` attempts to connect directly to any port on `tag:chrome-node`
- THEN the connection MUST be denied by the mesh policy
- AND `tag:chrome-node` SHALL only be permitted to initiate outbound connections to `tag:controller` on the designated Control Plane transport port
- AND `tag:operator` SHALL only be permitted to reach `tag:controller` on the designated Web/API/MCP ports.

### Requirement: Unattended Tagged Node Enrollment and Re-Authentication
Linux Chrome nodes SHALL enroll unattended via short-lived, control-plane-issued tagged `preauthkey` credentials (`tag:chrome-node`), supporting automated re-registration of expired tagged nodes in compliance with Headscale `0.29.7+` security rules.

#### Scenario: Expired Tagged Node Automated Re-Registration
- GIVEN a `tag:chrome-node` host whose node key has expired under Headscale `0.29.9`
- WHEN the node bootstrap service detects an expired session
- THEN it SHALL request a fresh short-lived tagged `preauthkey` via the provisioning workflow and re-register without manual browser login.
