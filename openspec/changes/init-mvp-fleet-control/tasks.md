# Tasks: `init-mvp-fleet-control`

## 1. OpenSpec & Project Foundation
- [x] 1.1 Initialize `openspec/config.yaml` and 4 domain specs under `openspec/specs/`
- [x] 1.2 Create `package.json`, `tsconfig.json`, `README.md`, `AGENTS.md`, and `config/cordis.patch.example.yml`
- [x] 1.3 Scaffold shared types (`src/shared/types.ts`) and Zod schemas (`src/shared/schemas.ts`)

## 2. Cordis Host Service & Human-Like Input Layer
- [x] 2.1 Implement `human-input.ts` (Bezier pointer path, jitter, randomized key hold, modifier release guard)
- [x] 2.2 Implement `fleet-service.ts` (`ctx.chromeGroupControl`, node registry, normalized broadcast fan-out, Ansible MCP bridge)
- [x] 2.3 Implement `tools.ts` and `index.ts` (DSH Cordis service & model-agnostic tools)
- [x] 2.4 Add unit tests for Bezier trajectory bounds, coordinate normalization, and modifier key-up cleanup
- [x] 2.5 Wire live `tailscale status --json` auto-discovery into `ChromeGroupControlService.refreshFleetInventory()`

## 3. DSH Web Client Preview Wall
- [x] 3.1 Implement `GroupControlWall.tsx` (responsive grid, decoder cap, broadcast toggle, single-node focus)
- [x] 3.2 Implement `src/client/index.ts` (`sidebar.panellist` button + `shell.overlay` takeover hooks)
- [ ] 3.3 Verify `dsh web` (`>=0.3.0-rc.1`) slot mounting and macOS `no-drag` header behavior in live runtime

## 4. Linux Node & Ansible Deployment
- [x] 4.1 Create `deploy/linux-node/setup-node.sh` (Tailscale + `labwc` + `/dev/uinput` + pure Chrome + Glass)
- [x] 4.2 Create `deploy/ansible/inventory.tailscale.example.yml` and playbooks (`bootstrap-chrome-node.yml`, `chrome-fleet-ops.yml`)
- [ ] 4.3 Validate end-to-end on 2 Ubuntu Linux nodes (verify `navigator.webdriver === false`, `event.isTrusted === true`, and `<50ms` preview latency)
