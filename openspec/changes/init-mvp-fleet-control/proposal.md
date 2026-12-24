# Proposal: Initialize MVP Fleet Control (`init-mvp-fleet-control`)

## Intent

Establish the foundational OpenSpec 2.0 scaffold and runnable TypeScript plugin skeleton for `chrome-group-control` (Base 1 + Plan A), enabling a single DSH Web UI instance to preview and group-control N Linux Chrome nodes over Tailscale, Ansible, and `/dev/uinput`.

## Scope

- **Adopt unchanged (deviation <= 30%)**:
  - `@deepseek-ai/dsh` (`dsh web`, `>=0.3.0-rc.1`) as the full TS Web frontend + customized Cordis microkernel backend.
  - `Ntarasiuk/glass` (MIT) for Linux Wayland/PipeWire capture, QUIC/WebTransport + WebRTC transport, `/dev/uinput` hardware input, and `glass mcp`.
  - Tailscale / Headscale for zero-config WireGuard mesh networking.
  - `ansible-flow-mcp` + Ansible playbooks for batch Linux command transport.
- **Thin TypeScript glue (`Wrap`)**:
  - `src/host/`: Cordis service `ctx.chromeGroupControl`, human-like input trajectory generator, LLM tools, and lightweight control RPC routes.
  - `src/client/`: `sidebar.panellist` single-button entry, full-screen `GroupControlWall`, broadcast toggle, and `shell.overlay` focus mode.
  - `deploy/`: Linux node bootstrap script and Tailscale Ansible inventory/playbooks.

## Non-Goals

- Forking or modifying upstream `deepseek-ai/deepseek-harness` source code.
- Deploying a separate MediaMTX/LiveKit SFU sidecar in MVP (deferred until fleet size exceeds 30 concurrent live nodes).
- Enabling CDP (`--remote-debugging-port`) or Playwright/Puppeteer DOM injection on target Chrome instances.
