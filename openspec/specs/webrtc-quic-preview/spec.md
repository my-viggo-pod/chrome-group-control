# WebRTC and QUIC Preview Wall Specification

## Purpose

Define low-latency N-node Linux Chrome visual preview and synchronized group-control broadcasting in the DSH Web frontend without bottlenecking `dsh-host-webserver`.

## Requirements

### Requirement: Direct Media Plane Over QUIC/WebTransport and WebRTC
The Web preview wall SHALL connect directly from the browser to each Linux node's `Ntarasiuk/glass` endpoint (QUIC/WebTransport datagrams with automatic WebRTC fallback and WebCodecs `OffscreenCanvas` decoding) and MUST NOT proxy video streams through `dsh-host-webserver`.

#### Scenario: Live preview rendering without DSH backend bottleneck
- GIVEN 10 to 30 Linux nodes running `glass` over Tailscale
- WHEN the operator opens `GroupControlWall` in `dsh web`
- THEN each visible tile SHALL stream directly from its node's `glassUrl`
- AND idle screens SHALL consume near-zero bandwidth via change-only frame capture

### Requirement: Viewport Decoder Budget
The preview wall SHALL cap simultaneous active video decoders in the browser viewport to `maxActiveDecoders` (default `16`) to prevent Chromium/Electron hardware decoder exhaustion.

#### Scenario: Viewing more nodes than the active decoder cap
- GIVEN 25 registered Linux nodes and `maxActiveDecoders: 16`
- WHEN the operator scrolls the preview wall
- THEN at most 16 visible tiles SHALL maintain active live streams at once
- AND off-screen tiles SHALL pause live decoding until scrolled into view

### Requirement: Normalized Coordinate Group-Control Broadcasting
When group-control broadcast mode is enabled, pointer actions captured on any preview tile SHALL be converted to normalized `(nx, ny)` coordinates in `[0, 1]` and fanned out concurrently to all selected nodes, scaled per node's actual resolution.

#### Scenario: Broadcasting a click across heterogeneous node resolutions
- GIVEN `linux-01` at `1920x1080` and `linux-02` at `1280x720` both selected in broadcast mode
- WHEN the operator clicks normalized position `(0.5, 0.5)` on the preview wall
- THEN `ctx.chromeGroupControl` SHALL dispatch `(960, 540)` to `linux-01` and `(640, 360)` to `linux-02` concurrently
- AND high-risk broadcast execution SHALL respect `broadcastRequireApproval` gating
