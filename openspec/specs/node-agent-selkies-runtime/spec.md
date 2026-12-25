# Specification: Linux Node Agent & Selkies Runtime (`node-agent-selkies-runtime`)

## Purpose
Define the per-node Linux execution stack (`tag:chrome-node`) combining an Outbound Node Agent, loopback-only Selkies `v2.3.1` (Rust single binary), and pure anti-detection Google Chrome, guaranteeing zero inbound ports, zero continuous video streaming, on-demand single WebP frame capture, and local modifier-key safety.

## Requirements

### Requirement: Outbound-Only Node Agent With Local Fencing
Each Linux node SHALL run a lightweight `systemd`-managed Node Agent that initiates outbound mTLS/gRPC (or NATS JetStream) connections to `tag:controller`, exposes zero inbound business control ports, tracks `highest_seen_token`, and rejects any command with `fence_token < highest_seen_token`.

#### Scenario: Zero Inbound Port Surface
- GIVEN a provisioned `tag:chrome-node` host in production
- WHEN port inspection is run against its Tailnet IP and host interfaces
- THEN zero listening TCP/UDP business control or video streaming ports SHALL be bound on non-loopback interfaces.

### Requirement: Local Modifier-Key Dead-Man's Timer
The Node Agent MUST maintain an in-process ledger of currently depressed modifier keys (`Control`, `Alt`, `Shift`, `Meta`) and mouse buttons alongside a monotonic 2-5s dead-man's timer, releasing all held inputs locally upon disconnect, lease expiry, `fence_token` invalidation, action timeout, or `SIGTERM`.

#### Scenario: Mid-Hotkey Network Partition Recovery
- GIVEN Node Agent is executing a `Control+L` hotkey sequence when the Tailnet link drops
- WHEN the local 2-5s dead-man's timer expires or connection loss is detected
- THEN the Node Agent MUST emit explicit key-up events for all held modifiers locally without waiting for Control Plane recovery.

### Requirement: Loopback-Only Selkies v2.3.1 With Zero Continuous Video Streaming
Each Linux node SHALL run Selkies `v2.3.1` (MPL-2.0 Rust single binary) hosting a headless X11 (Xvfb) or Wayland (Smithay + Xwayland) display, bound strictly to `127.0.0.1`. Selkies MUST NOT expose external WebSocket or WebRTC video streaming endpoints, and SHALL only be invoked locally by the Node Agent via its Computer Use API (human-like pointer/keyboard input) and Operator API (on-demand single frame capture).

#### Scenario: On-Demand Single WebP Frame Capture Without Live Stream
- GIVEN Selkies `v2.3.1` is bound strictly to `127.0.0.1` with zero active WebSocket/WebRTC viewers
- WHEN the Node Agent finishes executing a normalized coordinate `(nx, ny)` Bezier click action
- THEN the Node Agent SHALL wait the configured render settle window, invoke Selkies' local single-frame capture API once, encode the single frame to WebP, and upload it over the control connection
- AND zero continuous video encoder pipelines or live video streams SHALL be started.

### Requirement: Pure Google Chrome Anti-Detection Launch and Profile Isolation
Target browsers MUST launch standard `google-chrome-stable` with persistent per-node `--user-data-dir` profiles stored separately from stateless Agent/Selkies binaries, and MUST NOT pass `--remote-debugging-port`, `--enable-automation`, WebDriver flags, or injected DOM scripts.

#### Scenario: Stateless Binary Rollback Preserving Browser Profiles
- GIVEN Chrome profiles reside under a dedicated persistent data directory outside the binary install root
- WHEN Node Agent or Selkies performs an A/B atomic rollback after a failed canary release
- THEN all Chrome `--user-data-dir` cookies, sessions, and fingerprints SHALL remain untouched and intact.
