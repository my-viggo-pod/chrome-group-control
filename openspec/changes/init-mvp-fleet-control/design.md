# Design: `init-mvp-fleet-control`

## System Topology

1. **Web Presentation Plane (`src/client/`)**:
   - Registers a single button in DSH `sidebar.panellist` (`id: "chrome-group-control"`), preserving native `dsh web` chat as default.
   - Renders `GroupControlWall` full-screen in the main canvas and supports `shell.overlay` full-viewport takeover on single-node focus.
   - Streams video directly from each Linux node's `glassUrl` (QUIC/WebTransport -> WebRTC fallback).
2. **Cordis Control Plane (`src/host/`)**:
   - Registers `ctx.chromeGroupControl` on DSH's customized Cordis microkernel.
   - Exposes 5 model-agnostic tools (`cgc_list_nodes`, `cgc_snapshot`, `cgc_uinput_act`, `cgc_broadcast_act`, `cgc_ansible_exec`) callable by Claude, Codex, Gemini APIs or CLI subscription subagents.
   - Translates normalized `(nx, ny)` actions into human-like Bezier trajectories (`human-input.ts`) before forwarding to `mcp__glass__*`.
   - Routes OS/batch Linux commands through `mcp__ansible_fleet__*` (`ansible-flow-mcp`).
3. **Target Linux Node Plane (`deploy/linux-node/` & `deploy/ansible/`)**:
   - Ubuntu 24.04 + Tailscale/Headscale + headless `labwc` Wayland compositor + PipeWire + `/dev/uinput` permissions + pure `google-chrome-stable` + `glass` systemd user service.

## Security & Operational Guardrails

- Zero raw video bytes pass through `dsh-host-webserver`.
- On macOS DSH Desktop (`titleBarStyle: hiddenInset`), `shell.overlay` controls apply `-webkit-app-region: no-drag`.
- All modifier keys are tracked and explicitly released on cancellation or timeout.
- Real credentials, PATs, and private Tailscale inventories are gitignored.
