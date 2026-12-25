# Specification: Linux Node Agent & Selkies Runtime (`node-agent-selkies-runtime`)

## Purpose
Define the per-node Linux execution stack (`tag:chrome-node`, and optionally co-located `controller-local` on `tag:controller`) combining an Outbound Node Agent (`role=worker`), task-scoped loopback-only Selkies `v2.3.1` (Rust single binary), and pure anti-detection Google Chrome with local `CompletionSpec` verification and artifact upload.

## Requirements

### Requirement: Outbound-Only Node Agent With `role=worker` Identity and Local Fencing
Each Linux execution node SHALL run a lightweight `systemd`-managed Node Agent authenticating with a `role=worker` mTLS client certificate (connecting outbound to `tag:controller` over Tailnet, or over `127.0.0.1` loopback when running as `controller-local`), exposing zero inbound business control ports, tracking `highest_seen_token`, and rejecting any command with `fence_token < highest_seen_token`.

#### Scenario: Zero Inbound Port Surface
- GIVEN a provisioned `tag:chrome-node` host in production
- WHEN port inspection is run against its Tailnet IP and host interfaces
- THEN zero listening TCP/UDP business control or video streaming ports SHALL be bound on non-loopback interfaces.

### Requirement: Task-Scoped Chrome Lifecycle (Keep Tasks Alive, Not Idle Browsers)
The Node Agent SHALL keep zero Chrome processes running while idle. When a task is dispatched, the Node Agent SHALL start the task-scoped display and Chrome runtime, keep it alive across operator disconnections until the task reaches a terminal state (`completed` / `failed` / `timeout`), and gracefully terminate the Chrome process upon task completion while preserving persistent `--user-data-dir` profile data on disk.

#### Scenario: Idle Memory Reclamation After Background Task Completion
- GIVEN `node-a` has completed a background Chrome download task while the operator workstation is offline
- WHEN `node-a` finishes uploading the verified artifact and reporting `completed` to the Control Plane
- THEN `node-a` SHALL gracefully shut down the Chrome process and return to idle standby while keeping `--user-data-dir` cookies and sessions intact on disk.

### Requirement: Local Declarative `CompletionSpec` Verification and Out-of-Band Artifact Upload
The Node Agent SHALL evaluate declarative `CompletionSpec` criteria locally using Linux `inotify` and `stat()` (verifying glob match, absence of `.crdownload`/`.part` suffixes, size stability window, and `sha256` digest) without executing arbitrary AI-generated shell scripts or requiring Ansible SSH polling. Verified output files SHALL be uploaded outbound via the Control Plane's short-lived Presigned PUT URL or chunked HTTPS upload endpoint.

#### Scenario: Download Completion Verification Without Ansible Polling
- GIVEN a Chrome download writes `repo-main.zip.crdownload` into the configured task download directory
- WHEN Chrome renames the file to `repo-main.zip` and file size remains stable for `stable_window_ms`
- THEN the Node Agent SHALL compute `sha256`, upload `repo-main.zip` via Presigned PUT HTTPS, and emit `ReportTaskResult(completed)` over the mTLS control tunnel.

### Requirement: Local Modifier-Key Dead-Man's Timer
The Node Agent MUST maintain an in-process ledger of currently depressed modifier keys (`Control`, `Alt`, `Shift`, `Meta`) and mouse buttons alongside a monotonic 2-5s dead-man's timer, releasing all held inputs locally upon disconnect, lease expiry, `fence_token` invalidation, action timeout, or `SIGTERM`.

#### Scenario: Mid-Hotkey Network Partition Recovery
- GIVEN Node Agent is executing a `Control+L` hotkey sequence when the Tailnet link drops
- WHEN the local 2-5s dead-man's timer expires or connection loss is detected
- THEN the Node Agent MUST emit explicit key-up events for all held modifiers locally without waiting for Control Plane recovery.

### Requirement: Loopback-Only Selkies v2.3.1 With Native Display Input and Zero Real-Time Video Streaming
Each execution node SHALL run Selkies `v2.3.1` (MPL-2.0 Rust single binary) hosting a headless X11 (Xvfb) or Wayland (Smithay + Xwayland) display, bound strictly to `127.0.0.1`. Selkies MUST NOT expose external WebSocket or WebRTC video streaming endpoints, and SHALL only be invoked locally by the Node Agent via `/api/computer-use` (injecting OS-native input via XTEST on X11 or Smithay `wl_seat` on Wayland, with zero `ydotool` dependency) and Operator API (on-demand single frame capture).

#### Scenario: On-Demand Single WebP Frame Capture Without Live Stream
- GIVEN Selkies `v2.3.1` is bound strictly to `127.0.0.1` with zero active WebSocket/WebRTC viewers
- WHEN the Node Agent finishes executing a normalized coordinate `(nx, ny)` Bezier click action via `http://127.0.0.1:<port>/api/computer-use`
- THEN the Node Agent SHALL wait the configured render settle window, invoke Selkies' local single-frame capture API once, encode the single frame to WebP, and upload it over the control connection
- AND zero continuous video encoder pipelines or live video streams SHALL be started.

### Requirement: Pure Google Chrome Anti-Detection Launch and Configurable Paths
Target browsers MUST launch standard `google-chrome-stable` with persistent per-node `--user-data-dir` profiles stored separately from stateless Agent/Selkies binaries, and MUST NOT pass `--remote-debugging-port`, `--enable-automation`, WebDriver flags, or injected DOM scripts. Before Chrome launch, the Node Agent SHALL apply the configured `chrome_profile_dir` and `chrome_download_dir` (jailed under allowed root prefixes to prevent `../` path traversal) by updating `<profile_dir>/Default/Preferences` (`download.default_directory`, `savefile.default_directory`, `download.prompt_for_download: false`) or managed Chrome policy JSON with zero CDP usage.

#### Scenario: Zero-CDP Custom Download Directory Enforcement
- GIVEN the operator sets `chrome_download_dir` to `/var/lib/cgc/downloads/node-a` in the DSH UI
- WHEN `node-a` launches Chrome for a new task
- THEN the Node Agent SHALL canonicalize the path within the allowed root, update `Default/Preferences` before process start, and verify Chrome writes downloads directly to `/var/lib/cgc/downloads/node-a` without prompting or enabling CDP.
