# OpenSpec Wave Task List: v2 Production Control Plane (Wave 1–7)

Every wave below has hard verification gates. No task may be marked complete until automated tests or live staging verification passes. Legacy v0.1.0 components (`Ntarasiuk/glass`, `ansible-flow-mcp`, in-process DSH state, live video streaming) are permanently retired.

## Wave 1 — Headscale `0.29.x` Zero-Trust Mesh & Relay Foundation
- [ ] **W1.1** Deploy cloud Headscale pinned to `v0.29.9` with SQLite + continuous Litestream replication to object storage (`deploy/headscale/`); verify backup restore drill.
- [ ] **W1.2** Deploy ≥2 standalone `derper` nodes (`deploy/derper/`, regions `900`, `901`, `TCP/443` + `UDP/3478`, zero CDN proxy) with `-verify-client-url` and `-verify-client-url-fail-open=false`.
- [ ] **W1.3** Author and CI-lint the 4-tag HuJSON `grants` policy (`tag:controller`, `tag:chrome-node`, `tag:operator`, `tag:ops`) explicitly denying `chrome-node <-> chrome-node` and `operator -> chrome-node`.
- [ ] **W1.4** Implement unattended Linux node `systemd` `tailscaled` enrollment (`deploy/node-installer/`) using short-lived tagged `preauthkey` + automated expired-node re-registration (`0.29.7+` compliant).
- [ ] **W1.5 (Wave 1 Exit Gate)** Verify with `tag:operator` offline that all `tag:chrome-node` hosts stay connected to `tag:controller`, fail-closed DERP verification works, and lateral/direct-stream probes are blocked.

## Wave 2 — Independent Control Plane Daemon, Shared Contracts & PostgreSQL State Machine
- [ ] **W2.1** Initialize Monorepo directories (`contracts/`, `services/control-plane/`, `services/node-agent/`, `packages/dsh-plugin/`) and PostgreSQL migrations (`nodes`, `node_leases`, `fleet_tasks`, `node_frames`, `audit_logs`).
- [ ] **W2.2** Implement `SELECT ... FOR UPDATE SKIP LOCKED` batch task worker, monotonic `fence_token BIGINT` allocator, and append-only `audit_logs` writer.
- [ ] **W2.3** Implement Kubernetes-style application `Lease` sweeper (`5s` check interval, `30-90s` offline transition) and node inventory API (including `controller-local` dual-role registration).
- [ ] **W2.4** Implement Outbound-Only Node Agent gateway (mTLS/gRPC bidirectional streaming with aligned Keepalive and per-node bounded backpressure queues, or NATS JetStream durable pull consumers) enforcing **strict `role=worker` mTLS unidirectional RBAC** (rejecting any worker-initiated control command or cross-node query with `PERMISSION_DENIED` + audit log).
- [ ] **W2.5** Implement Static WebP Frame Store (TTL-bounded storage + `GET /api/v1/nodes/{id}/frame?v={ver}`), `X-CGC-Protocol-Version` header check, standalone **Streamable HTTP MCP Server** (`/mcp`) with mandatory multi-node broadcast approval gating, and `deploy/control-plane/docker-compose.yml`.
- [ ] **W2.6 (Wave 2 Exit Gate)** Chaos-test Control Plane restart under active 50-node synthetic load: verify zero state/lease loss, zero stale `fence_token` execution, slow-node backpressure isolation, `role=worker` reverse-command rejection, and `controller-local` loopback participation.

## Wave 3 — Outbound Node Agent, Loopback Selkies `v2.3.1` & Pure Chrome Runtime
- [ ] **W3.1** Package `Selkies v2.3.1` (Rust single binary) under `systemd` hosting headless X11 (XTEST) / Wayland (Smithay `wl_seat`) bound strictly to `127.0.0.1` with master token auth, zero `ydotool` dependency, and zero external streaming listeners.
- [ ] **W3.2** Implement Outbound Node Agent (`services/node-agent/`, `systemd`): `role=worker` mTLS outbound connection to `tag:controller` (plus `127.0.0.1` loopback mode for `controller-local`), `5s` lease renewal, `highest_seen_token` fencing validation, and zero inbound ports.
- [ ] **W3.3** Implement local modifier-key dead-man's timer (`2-5s` monotonic watchdog + depressed-key ledger) releasing all held modifiers on disconnect, lease expiry, timeout, or `SIGTERM`.
- [ ] **W3.4** Implement normalized `(nx, ny)` Bezier pointer trajectories, randomized key-hold timing via local `http://127.0.0.1:<port>/api/computer-use`, and post-action on-demand single-frame capture via local Selkies Operator API (local WebP compression + single-frame upload).
- [ ] **W3.5** Configure pure `google-chrome-stable` launcher with persistent `/var/lib/cgc/chrome-profiles/<node-id>` decoupled from `/opt/cgc/releases/{slot-a,slot-b}` and automated CI/runtime assertion of zero CDP / zero `--enable-automation`.
- [ ] **W3.6 (Wave 3 Exit Gate)** Run network/socket audit (`ss -tulnp`) confirming zero non-loopback listening ports on `tag:chrome-node`, zero continuous video encoding CPU/bandwidth when idle, and verified modifier release under simulated mid-hotkey disconnect.

## Wave 4 — Thin DSH `0.3.0-rc.4` Client & Zero-Stream Group-Control Wall
- [ ] **W4.1** Provision Headless `dsh web` pinned to exact `@deepseek-ai/dsh@0.3.0-rc.4` on Node `^24.22.3 || >=26.13.1` + `pnpm` under `systemd` with RSS memory threshold monitoring and graceful idle restart (#16511).
- [ ] **W4.2** Migrate and slim the plugin into `packages/dsh-plugin/`, stripping all legacy in-process fleet state, `Ntarasiuk/glass` adapters, and `ansible-flow-mcp` code; lock `"engines": { "node": "^24.22.3 || >=26.13.1", "dsh": ">=0.3.0-rc.4 <0.4.0-0" }` and `react: "^19.0.0"`.
- [ ] **W4.3** Wire DSH `cordis.patch.yml` to the Control Plane's Streamable HTTP MCP Server (zero stdio fleet MCP; verify with `dsh web --dump-config`; apply `NO_PROXY` `[::1]` override if any Python MCP coexists).
- [ ] **W4.4** Refactor `GroupControlWall` (`sidebar.panellist`) to consume Control Plane REST APIs and render static WebP `<img>` cards only (zero `<video>`, `<iframe>`, or live stream wake/release logic), enforcing explicit multi-node broadcast approval prompts.
- [ ] **W4.5 (Wave 4 Exit Gate)** Execute end-to-end test: DSH AI prompt & UI click -> Control Plane -> `controller-local` + 10+ remote Linux nodes -> post-action single WebP frame refresh, followed by forced `dsh web` restart proving zero fleet task disruption.

## Wave 5 — Lean Core Canary Lifecycle & Optional Enterprise Ops Pack
- [ ] **W5.1** Implement Control-Plane-coordinated signed binary canary rollout (`Ring 0 -> Ring 1 -> Ring 2`) with A/B slot switching (`/opt/cgc/releases/{slot-a,slot-b}`) and automatic rollback on lease-health failure without touching Chrome profiles.
- [ ] **W5.2** Package lightweight stateless Ansible CLI playbooks (`deploy/node-installer/`) for OS bootstrapping and Chrome updates (zero AWX dependency required for 10–100 nodes).
- [ ] **W5.3 (Optional Enterprise Ops Pack)** Provide opt-in manifests under `deploy/optional-ops/` for **Ansible AWX + Receptor** (100–500+ scale) and **Teleport** break-glass audited SSH (short-lived CA certs + JSON/BPF session recording).
- [ ] **W5.4 (Wave 5 Exit Gate)** Execute a simulated faulty Agent canary rollout on Ring 0 verifying automatic A/B rollback and Chrome profile preservation, and confirm core fleet runs cleanly with `deploy/optional-ops/` disabled.

## Wave 6 — Scale Soak Test & Full-Stack Security Audit
- [ ] **W6.1** Run 72-hour soak test across ≥50 Linux Chrome nodes measuring PostgreSQL queue latency, lease stability, Node Agent RSS, idle zero-stream bandwidth (`0 B/s` video), and on-demand WebP p95 turnaround.
- [ ] **W6.2** Execute security review verifying Headscale `grants` isolation, `role=worker` mTLS unidirectional RBAC, mTLS cert rotation, DSH #16597 workspace boundary isolation, zero CDP flags, and append-only `audit_logs` completeness.
- [ ] **W6.3** Publish backend release artifacts (GHCR Control Plane container image + `linux/amd64`/`arm64` Node Agent static binaries with checksums) from the Monorepo.

## Wave 7 — npm Package Build, Compatibility Gate & Automated OIDC Publishing
- [ ] **W7.1** Finalize `packages/dsh-plugin/package.json` for **`@my-viggo-pod/dsh-chrome-group-control`**: strict `files` allowlist, `exports` (`.`, `./client`, `./shared`, `./package.json`), `"publishConfig": { "access": "public", "provenance": true }`, unpacked size budget `< 500 KB`, and zero heavy/native runtime deps.
- [ ] **W7.2** Add CI tarball cleanliness & real-host compatibility gates: audit `npm pack --dry-run` (zero `services/`, `deploy/`, `openspec/`, or secrets) and smoke-test `dsh plugin add ./pkg.tgz` + `dsh web --dump-config` inside a clean Node `24.22.3+` + `@deepseek-ai/dsh@0.3.0-rc.4` container.
- [ ] **W7.3** Implement and test `X-CGC-Protocol-Version` negotiation across REST and Streamable HTTP MCP so major version mismatches surface clear upgrade guidance in UI/MCP instead of failing silently.
- [ ] **W7.4** Configure GitHub Actions automated npm release workflow triggered by `plugin-v*` tags: build -> unit tests -> `npm pack` gate -> **npm OIDC Trusted Publishing (`--provenance`)** + GitHub Release & Changelog.
- [ ] **W7.5** Update `README.md` / `README.zh-CN.md` separating "30-Second DSH npm Plugin Install" from "Self-Hosted Control Plane & Node Fleet Deployment", and add `dsh-market` / `awesome-dsh-plugin` metadata.
- [ ] **W7.6 (Wave 7 Exit Gate)** Install published `@my-viggo-pod/dsh-chrome-group-control@<ver>` from public npm into a fresh `@deepseek-ai/dsh@0.3.0-rc.4` host, verify plug-and-play operation with only `controlPlaneUrl` + `apiToken` and clean uninstall, then archive `openspec/changes/v2-production-control-plane/`.
