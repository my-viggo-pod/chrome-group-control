# Tasks: `zero-stream-on-demand-preview`

## 1. OpenSpec Delta & Configuration
- [x] 1.1 Author `proposal.md`, `design.md`, `tasks.md`, and delta `specs/webrtc-quic-preview/spec.md`
- [x] 1.2 Add `preview` configuration block to `config/cordis.patch.example.yml`

## 2. Shared Types & Host Lifecycle (`src/shared/`, `src/host/`)
- [x] 2.1 Extend `src/shared/types.ts` with `PreviewConfig`, `NodeRuntimeMeta`, and snapshot/live RPC types
- [x] 2.2 Implement `captureSnapshot`, `wakeLiveStream`, `releaseLiveStream`, idle timeout cleanup, and post-action snapshot hook in `src/host/fleet-service.ts`
- [x] 2.3 Expose `cgc_snapshot` in `src/host/tools.ts` and `/api/cgc/snapshot`, `/api/cgc/live/wake`, `/api/cgc/live/release` in `src/host/index.ts`
- [x] 2.4 Add unit tests covering idle timeout release and post-action snapshot refresh behavior

## 3. Client Preview Wall (`src/client/`)
- [x] 3.1 Refactor `GroupControlWall.tsx` to render zero-stream status cards + static WebP snapshots by default
- [x] 3.2 Wire single-node takeover button to `/api/cgc/live/wake` and exit/unmount/`beforeunload` to `/api/cgc/live/release`
- [ ] 3.3 Verify live wake/release latency and zero-idle-CPU behavior on a 2-node Ubuntu Tailscale testbed
