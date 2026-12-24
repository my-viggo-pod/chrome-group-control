# Design: `zero-stream-on-demand-preview`

## Preview State Machine (Per Linux Node)

```text
[IDLE / ZERO-STREAM] (default: 0 video encoders, 0 WebRTC/QUIC sessions)
   │
   ├── (after cgc_uinput_act / cgc_broadcast_act / manual refresh)
   │     └──> capture static WebP (~20–40 KB via mcp__glass__screenshot) -> update card <img>
   │
   ├── (operator clicks "实时接管" on node X)
   │     └──> POST /api/cgc/live/wake { nodeId }
   │           -> mark liveStreamActive = true, start idle timer (liveIdleTimeoutSec)
   │           -> client mounts direct Glass QUIC/WebTransport/WebRTC viewer for node X ONLY
   │
   └── (operator clicks "退出接管" / closes tab / idle timeout expires)
         └──> POST /api/cgc/live/release { nodeId }
               -> unmount live viewer, release Glass session, return to [IDLE / ZERO-STREAM]
```

## Key Engineering Decisions

1. **Zero Continuous Bandwidth in Fleet Mode**:
   - In default wall view, `GroupControlWall` mounts **0** video decoders regardless of whether `N = 10` or `N = 100`.
   - After any single or broadcast `uinput` action completes, `ChromeGroupControlService` optionally captures a static WebP snapshot (configurable via `autoSnapshotAfterAction: true`) so the operator sees immediate visual confirmation without continuous streaming.
2. **Strict Separation of Media and Control**:
   - `/api/cgc/live/wake` and `/api/cgc/live/release` exchange tiny JSON control payloads only; when a node is awake, the browser connects directly to `node.glassUrl` over Tailscale.
3. **Fail-Safe Stream Cleanup**:
   - Host maintains a per-node `liveIdleTimeoutSec` timer (default `300s`) so an abruptly closed browser tab never leaves a Linux node encoding video indefinitely.
   - Client registers a `beforeunload` / React cleanup `releaseLiveStream` call for the currently focused node.
