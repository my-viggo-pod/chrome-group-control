# Delta for WebRTC and QUIC Preview Wall

## ADDED Requirements

### Requirement: Default Zero-Stream Status Cards and Post-Action WebP Snapshots
The preview wall SHALL operate in `zero-stream` mode by default, rendering lightweight status cards and static WebP snapshots (`<img>`) for all nodes without initiating continuous video encoding or WebRTC/QUIC streams.

#### Scenario: Opening the preview wall with zero active video streams
- GIVEN N registered Linux nodes and `preview.defaultMode` set to `zero-stream`
- WHEN the operator opens `GroupControlWall` in `dsh web`
- THEN the client SHALL mount zero live video streams or `<iframe>` Glass viewers
- AND each node tile SHALL display its online status, resolution, group tag, and latest static WebP snapshot (or placeholder when no snapshot exists yet)

#### Scenario: Automatic static WebP snapshot refresh after input dispatch
- GIVEN `preview.autoSnapshotAfterAction` is enabled
- WHEN `cgc_uinput_act` or `cgc_broadcast_act` finishes executing on target nodes
- THEN the host service SHALL request a fresh static WebP snapshot from each affected node via `mcp__glass__screenshot`
- AND the updated snapshot metadata SHALL be available to the preview wall without starting a live video stream

### Requirement: On-Demand Single-Node Live Stream Wake and Release
The system SHALL activate a node's live `Ntarasiuk/glass` QUIC/WebTransport stream only when an operator explicitly enters single-node takeover, and SHALL release the stream immediately upon exit or idle timeout.

#### Scenario: Waking a single node stream for manual 2FA takeover
- GIVEN the preview wall is in default `zero-stream` mode
- WHEN the operator clicks `实时接管` on `linux-01`
- THEN the client SHALL call `POST /api/cgc/live/wake` for `linux-01`
- AND the client SHALL mount the direct `glassUrl` QUIC/WebTransport/WebRTC viewer exclusively for `linux-01`

#### Scenario: Releasing the live stream on exit or idle timeout
- GIVEN `linux-01` has an active on-demand live stream
- WHEN the operator clicks `退出接管`, closes the panel, or exceeds `preview.liveIdleTimeoutSec`
- THEN the host SHALL transition `linux-01` back to `zero-stream` state via `releaseLiveStream`
- AND the client SHALL unmount the live viewer so browser decoding and node video encoding return to zero

## MODIFIED Requirements

### Requirement: Direct Media Plane Over QUIC/WebTransport and WebRTC
When an on-demand live takeover stream is awakened, the Web preview wall SHALL connect directly from the browser to the target Linux node's `Ntarasiuk/glass` endpoint (QUIC/WebTransport datagrams with automatic WebRTC fallback and WebCodecs `OffscreenCanvas` decoding) and MUST NOT proxy video streams through `dsh-host-webserver`.

#### Scenario: Direct streaming during on-demand single-node takeover
- GIVEN a Linux node whose live stream has been awakened via `/api/cgc/live/wake`
- WHEN the focused takeover panel renders in `dsh web`
- THEN video and interactive control frames SHALL stream directly between the browser and the node's `glassUrl` over Tailscale
- AND `dsh-host-webserver` SHALL carry zero raw video bytes

### Requirement: Viewport Decoder Budget
The preview wall SHALL enforce `maxActiveDecoders` (default `1` in single-node on-demand takeover mode, configurable up to `16` if multi-live monitoring is explicitly enabled) so browser hardware video decoders are never exhausted.

#### Scenario: Enforcing single active decoder during on-demand takeover
- GIVEN `preview.defaultMode` is `zero-stream` and `linux-01` is currently in live takeover
- WHEN the operator switches takeover focus to `linux-02`
- THEN the system SHALL release `linux-01`'s live stream before waking `linux-02`
- AND at most 1 live video decoder SHALL remain active in default on-demand mode
