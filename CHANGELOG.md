# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-24

### Added

- OpenSpec 2.0 scaffold with 4 domain specs (`dsh-plugin-runtime`, `tailscale-ansible-fleet`, `chrome-uinput-control`, `webrtc-quic-preview`) and merged zero-stream on-demand preview requirements (PR #2, PR #4, PR #14).
- Dual-half TypeScript ESM strict-mode plugin targeting `@deepseek-ai/dsh >=0.3.0-rc.1 <0.4.0`, `@deepseek-ai/cordis ^4.2.0`, and Node.js `>=22.19.0`:
  - Minimal `cordis.patch.yml` referenced by `package.json` `dsh.bundle.patch`, plus full multi-model / CLI subagent / MCP template in `config/cordis.patch.example.yml`.
  - Client registration via `ctx.slots.inject` in `src/client/index.ts` pairing 16px `GroupControlIcon` (`sidebar.panellist`) with `GroupControlWall` (keyed `main` slot) (PR #12).
- Host control plane under `/api/cgc/{meta,snapshot,snapshot/image,live/wake,live/release,broadcast}` backed by `SnapshotStore`, `LiveStreamLeaseManager` (`maxActiveDecoders: 1`, `liveIdleTimeoutSec: 300`), `InputDispatcher` (Bezier path), and shared Zod schemas (`src/shared/schemas.ts`) (PR #4, PR #6).
- Six LLM / MCP tools in `src/host/tools.ts`: `cgc_list_nodes`, `cgc_snapshot`, `cgc_uinput_act`, `cgc_broadcast_act`, `cgc_ansible_exec`, and `cgc_recover_chrome` (PR #2, PR #8).
- Ubuntu 24.04 Linux node provisioning script (`deploy/linux-node/setup-node.sh`) and Ansible playbooks (`deploy/ansible/inventory.tailscale.example.yml`, `bootstrap-chrome-node.yml`, `chrome-fleet-ops.yml`) aligned to group `batch-a` (PR #2, PR #6, PR #12).
- Wave 3 zero-CDP verification harness under `scripts/wave3/` (`probe.html`, `collector.py`, `bench-wake-release.sh`) with automated `navigator.webdriver === false`, `event.isTrusted === true`, Bezier smoothness, wake/release latency, and zero-idle-CPU assertions (PR #12).
- Automated test suites and CI/Release workflows: Vitest (6 files / 21 tests), Python `unittest` (`tests/test_collector.py`, `tests/test_verify_hygiene.py`, 8 tests), `scripts/verify-hygiene.py`, `.github/workflows/ci.yml`, and `.github/workflows/release.yml` (PR #8, PR #12, PR #14, PR #16).

### Changed

- Updated `deploy/linux-node/setup-node.sh` to use `WLR_BACKENDS=headless,libinput`, persist `/etc/modules-load.d/uinput.conf`, install `60-cgc-uinput.rules` (`static_node=uinput`), clean legacy `99-uinput.rules`, and install `sysstat` (PR #12).
- Removed unconditional `shell.overlay` dual registration and migrated to DSH 0.3.x `ctx.slots.inject` dual-slot mounting (PR #10, PR #12).
- Added macOS Electron frameless titlebar handling (`data-window-drag`, `data-window-drag-controls`, `-webkit-app-region: no-drag`, and `88px` darwin clearance) to `GroupControlWall.tsx` (PR #12).
- Triggered non-blocking Tailscale fleet inventory refresh on host startup with sync timestamp and error tracking (PR #10).

### Fixed

- Linked internal `AbortController` to `timeoutMs` and external `AbortSignal` in `InputDispatcher`, preserving `finally` modifier `key_up` cleanup (PR #6, PR #10).
- Separated `NodeNotFoundError` (`404`), `ApprovalRequiredError` (`403`), and unexpected runtime errors (`500`) across host routes (PR #10).
- Stripped inline base64 payloads from `/api/cgc/meta`, enforced a `2 MiB` snapshot size cap in `SnapshotStore`, and added `beforeunload` / unmount live-stream release (PR #6, PR #10).
- Prevented `execAnsibleBatch` from returning `ok: true` on unrecognized or empty Ansible outputs (PR #10).
- Fixed falsy-zero evaluation bugs (`linearStepRatio: 0.0`, `maxJumpPx: 0`) and hardened `runId` path-traversal sanitization in `scripts/wave3/collector.py` (PR #12).

### Security

- Enforced `broadcastRequireApproval` gating (`403`) on multi-node broadcast calls and strict Zod validation on all `/api/cgc/*` routes (PR #6).
- Enforced zero-CDP Chrome launch flags and automated CI/Release scans blocking CDP flags, hardcoded Tailscale IPs, and secret tokens (PR #8, PR #12, PR #14).
- Restricted `scripts/wave3/collector.py` default bind address to `127.0.0.1` and added `413 Payload Too Large` body-size enforcement (PR #12).

[0.1.0]: https://github.com/my-viggo-pod/chrome-group-control/releases/tag/v0.1.0
