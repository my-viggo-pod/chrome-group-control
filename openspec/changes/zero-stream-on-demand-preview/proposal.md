# Proposal: Default Zero-Stream Preview Wall with On-Demand Glass Live Takeover (`zero-stream-on-demand-preview`)

## Intent

Running continuous video encoding and live WebRTC/QUIC decoding for all N Linux Chrome nodes wastes host CPU/GPU, network bandwidth, and browser hardware decoder slots during routine automated or batch group-control runs where human operators rarely watch every tile continuously.

This change upgrades `chrome-group-control` to a **Zero-Stream Default + On-Demand Live Takeover** model:
- **99% normal operation**: 0 live video streams active; the preview wall renders lightweight node status cards paired with static WebP snapshots refreshed after actions (or on manual refresh).
- **1% human intervention (2FA, CAPTCHA, visual debugging)**: clicking **单机接管 (Live Takeover)** wakes that specific node's `Ntarasiuk/glass` QUIC/WebTransport live stream on demand, and exiting takeover (or exceeding idle timeout) releases it immediately.

## Scope

- **OpenSpec Delta**: Modify `webrtc-quic-preview` requirements to make zero-stream status cards + post-action WebP snapshots the default wall state, and add explicit wake/release lifecycle requirements for on-demand live streams.
- **Shared & Host Layer (`src/shared/`, `src/host/`)**:
  - Add `preview` config (`defaultMode: "zero-stream"`, `snapshotFormat: "webp"`, `snapshotQuality: 75`, `liveIdleTimeoutSec: 300`).
  - Add runtime node preview state (`liveStreamActive`, `lastSnapshotDataUrl`, `lastSnapshotAt`, `status`).
  - Add `captureSnapshot`, `wakeLiveStream`, and `releaseLiveStream` service methods, LLM snapshot tool `cgc_snapshot`, and lightweight control RPC endpoints (`/api/cgc/snapshot`, `/api/cgc/live/wake`, `/api/cgc/live/release`).
- **Client Layer (`src/client/GroupControlWall.tsx`)**:
  - Render zero `<iframe>` / video decoders in default multi-node wall mode; display status badge, resolution, timestamp, and latest static WebP snapshot (`<img>`).
  - Trigger `/api/cgc/live/wake` only when entering single-node focus takeover, and trigger `/api/cgc/live/release` on exit or unmount.
- **Configuration (`config/cordis.patch.example.yml`)**: Document the new `preview` configuration block.

## Non-Goals

- Removing `Ntarasiuk/glass` or Linux `/dev/uinput` zero-CDP architecture (kept intact for anti-detection).
- Proxying live video bytes through `dsh-host-webserver` (media plane remains strictly direct browser-to-node when awake).
- Adding a separate MediaMTX SFU sidecar (zero-stream default eliminates the need for SFU fan-out up to 50–100+ nodes).
