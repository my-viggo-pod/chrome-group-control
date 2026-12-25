# Specification: Thin DSH 0.3.0-rc.4 Operator & AI Client (`dsh-thin-client`)

## Purpose
Define the strict architectural boundaries, version pinning, lightweight pluggable npm package contract (`@my-viggo-pod/dsh-chrome-group-control`), full UI configurability, operational guardrails, and zero-video-stream UI contract for the DeepSeek Harness (`@deepseek-ai/dsh@0.3.0-rc.4`) thin client plugin.

## Requirements

### Requirement: Pinned DSH 0.3.0-rc.4 Headless Runtime and Guardrails
The DSH runtime MUST be pinned to exact `@deepseek-ai/dsh@0.3.0-rc.4` on Node.js `^24.22.3 || >=26.13.1` with `pnpm` installed, deployed exclusively as Headless `dsh web` under `systemd` (with RSS memory watermark alerting and idle-window graceful restarts to mitigate V8 heap OOM #16511). Production deployments MUST NOT use DSH Desktop auto-update or `0.4.0-alpha.*`, MUST NOT open untrusted third-party Git repos with default Workspace Changes enabled (mitigating CVSS 7.7 #16597), and MUST override `NO_PROXY`/`no_proxy` without `[::1]` on any Python `httpx` stdio MCP server (#14514).

#### Scenario: Prerelease SemVer Upper Bound Protection
- GIVEN the thin DSH plugin declares `"engines": { "node": "^24.22.3 || >=26.13.1", "dsh": ">=0.3.0-rc.4 <0.4.0-0" }`
- WHEN an environment accidentally attempts to load the plugin under `0.4.0-alpha.1`
- THEN `dsh-app-boot` MUST reject the incompatible host version instead of admitting `0.4.0-alpha.1` under `includePrerelease: true`.

### Requirement: Lightweight Pluggable Scoped npm Package Contract
The DSH plugin SHALL live in `packages/dsh-plugin/` inside the Monorepo and publish to public npm as **`@my-viggo-pod/dsh-chrome-group-control`** (`"type": "module"`, `"publishConfig": { "access": "public", "provenance": true }`) with a strict `files` allowlist (`dist`, `cordis.patch.yml`, `config/cordis.patch.example.yml`, `README.md`, `README.zh-CN.md`, `LICENSE`, `CHANGELOG.md`), total unpacked tarball size under `500 KB`, zero native or backend binaries, and explicit `exports` (`.`, `./client`, `./shared`, `./package.json`) with `peerDependencies` pinned to `@deepseek-ai/cordis: "^4.2.0"` and `react: "^19.0.0"`.

#### Scenario: Clean npm Install and Uninstall Without Infrastructure Coupling
- GIVEN a clean `@deepseek-ai/dsh@0.3.0-rc.4` Headless instance
- WHEN an operator installs `@my-viggo-pod/dsh-chrome-group-control@<exact-version>` and configures only `controlPlaneUrl` and `apiToken`
- THEN `dsh web --dump-config` SHALL succeed with zero backend services bundled locally
- AND running `dsh plugin remove` plus removing the `insert:` block in `cordis.patch.yml` SHALL leave zero residual state.

### Requirement: Full UI Configuration for Plugin Connection and Cloud Fleet Settings
The DSH plugin SHALL provide UI-based configuration across two cleanly separated layers:
1. **DSH Native Plugin Settings (`Settings -> Plugins` via `@deepseek-ai/schemastery`)**: configures plugin connection options (`controlPlaneUrl`, `apiToken` marked volatile/secret, default approval toggle, request timeout).
2. **In-Wall Fleet & Node Configuration Panel (inside `GroupControlWall`, backed by Control Plane REST API)**: allows operators to freely view and edit the Cloud Control Plane endpoint metadata, managed worker nodes (`tag:chrome-node` and `controller-local`), per-node `chrome_profile_dir`, per-node `chrome_download_dir`, and optional `ansible_bin_path` / playbook directory—remaining fully accessible even when `dsh web` is accessed from a non-loopback browser origin where DSH disables native `Settings -> Plugins` cards (#9103).

#### Scenario: Configuring Per-Node Paths From Non-Loopback Browser UI
- GIVEN an operator opens `GroupControlWall` over Tailnet from a non-loopback browser origin
- WHEN the operator opens the in-wall Configuration Panel and updates `node-a`'s `chrome_profile_dir`, `chrome_download_dir`, and optional `ansible_bin_path`
- THEN the UI SHALL persist those settings directly to PostgreSQL via the Control Plane REST API and display immediate validation feedback without writing fleet state into `~/.dsh/settings.yaml`.

### Requirement: Protocol Version Negotiation and Stateless Boundaries
The DSH plugin MUST NOT store fleet inventory, node leases, task queues, SSH keys, or Tailscale/Headscale credentials in DSH memory or `~/.dsh/settings.yaml`. Every REST and Streamable HTTP MCP request MUST include `X-CGC-Protocol-Version`, and the UI/MCP layer MUST surface an explicit upgrade warning whenever the remote Control Plane major protocol version mismatches.

#### Scenario: DSH Graceful Restart Without Fleet Disruption
- GIVEN 50 Linux Chrome nodes are executing a scheduled batch workflow on the Cloud Control Plane
- WHEN `systemd` restarts `dsh web` (`0.3.0-rc.4`) due to V8 heap memory threshold rotation
- THEN zero in-flight node tasks SHALL be interrupted and the UI SHALL immediately re-hydrate current node states from the Control Plane upon reconnect.

### Requirement: Zero-Video-Stream Static WebP Group-Control Wall
The DSH client plugin SHALL preserve native `dsh web` chat, mount a single `sidebar.panellist` navigation entry for `GroupControlWall`, and render node status cards using on-demand static WebP images (`<img>` fetched via Control Plane `frameVersion` URLs) plus background task status and artifact download links. The client MUST NOT mount `<video>`, `<iframe>`, WebRTC, QUIC, or WebSocket video decoders, and MUST enforce explicit operator confirmation before multi-node broadcast actions.

#### Scenario: Static Frame Broadcast Interaction
- GIVEN `GroupControlWall` displays 20 node cards with their latest static WebP `<img>` snapshots
- WHEN the operator selects 10 nodes, clicks normalized point `(0.42, 0.68)` on a node's static `<img>`, and confirms the broadcast prompt
- THEN the client SHALL send a single JSON REST request to the Control Plane
- AND upon completion, the client SHALL refresh only the updated static WebP `<img>` URLs without initiating any real-time video stream.
