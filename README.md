# chrome-group-control

基于 **DeepSeek Harness（`dsh web` `>=0.3.0-rc.1 <0.4.0` 定制 Cordis 微内核）** + **开源 Tailscale** + **Ansible 批量命令传输** + **`Ntarasiuk/glass`（QUIC/WebTransport + `/dev/uinput` 仿真键鼠）** 的 N 台 Linux Google Chrome 零检测群控与按需预览插件（`v0.1.0` · MIT）。

## 架构定位（底座 1 + 方案 A）

- **零改上游底座与双插槽挂载**：直接运行官方 `npx @deepseek-ai/dsh web`（0 改上游源码），保留原生聊天界面；客户端通过 `ctx.slots.inject` 在 `sidebar.panellist` 注册 16px `GroupControlIcon` 入口，并在带键 `main` 槽位挂载 `GroupControlWall`（含 macOS `data-window-drag` / `no-drag` 与 `88px` 红绿灯避让）。
- **彻底去 DeepSeek 模型绑定**：通过 `config/cordis.patch.example.yml` 原生接入 Claude / Gemini / OpenAI 4 协议 API（将 `auxiliary-model-*` 显式覆盖为 `primary`），并通过官方 `dsh-subagent-claude-code`、`dsh-subagent-codex`、`dsh-subagent-acp` 消费本机 CLI 订阅额度。
- **默认零视频流 + 按需单节点实时接管**：默认仅渲染轻量状态卡片与动作后静态 WebP 快照（`/api/cgc/meta` 严禁内联 base64，`SnapshotStore` 单帧上限 `2 MiB`）；仅在人工点击“实时接管”时按需唤醒单节点 `Ntarasiuk/glass` QUIC/WebTransport 直连流（默认 `maxActiveDecoders: 1`、`liveIdleTimeoutSec: 300`），退出、卸载或 `beforeunload` 时立即释放，**严禁经 `dsh-host-webserver` 代理任何视频流**。
- **零 CDP / 零 DOM 合成反检测**：受控 Linux 节点运行无头 `labwc`（`WLR_BACKENDS=headless,libinput`）与纯净 `google-chrome-stable`（严禁 `--remote-debugging-port` 与 `--enable-automation`），全部交互经由 Linux 内核 `/dev/uinput` 虚拟 HID 注入（`event.isTrusted === true`），并具备贝塞尔轨迹、随机键击驻留、`AbortController` 超时联动与 `finally` 修饰键释放保护。
- **Tailscale + Ansible 集群编排**：节点加入同一 Tailnet（支持官方 Tailscale 或自建 Headscale），后端启动时异步刷新 Tailscale 清单并经 `ansible-flow-mcp` 执行 `batch-a` 批量运维与 `cgc_recover_chrome` 实例恢复。

## 控制面接口与内置工具

- **Host HTTP 路由（`/api/cgc/*`，Zod 校验 + `403` 审批门禁 + `404`/`500` 分离）**：
  - `GET /api/cgc/meta`：轻量节点状态元数据（无 base64）
  - `POST /api/cgc/snapshot` & `GET /api/cgc/snapshot/image`：静态快照抓取与二进制读取（上限 `2 MiB`）
  - `POST /api/cgc/live/wake` & `POST /api/cgc/live/release`：按需单节点实时流租约唤醒与释放
  - `POST /api/cgc/broadcast`：归一化坐标群控广播（受 `broadcastRequireApproval` 门禁保护）
- **内置 LLM / MCP 工具（`src/host/tools.ts`）**：`cgc_list_nodes`、`cgc_snapshot`、`cgc_uinput_act`、`cgc_broadcast_act`、`cgc_ansible_exec`、`cgc_recover_chrome`。

## 目录结构

```text
chrome-group-control/
├── cordis.patch.yml                      # 最小化 DSH 插件注入 patch（由 package.json dsh.bundle.patch 引用）
├── config/
│   └── cordis.patch.example.yml          # 多模型 / CLI Subagent / MCP 完整配置模板
├── openspec/                             # OpenSpec 2.0 规范驱动开发单一事实源
│   ├── config.yaml
│   ├── specs/                            # 4 大领域主规约（已合入零流按需预览增量）
│   └── changes/                          # 活跃变更与归档目录
├── src/
│   ├── shared/                           # types.ts + schemas.ts (Zod)
│   ├── host/                             # index.ts, fleet-service.ts, snapshot-store.ts, live-lease-manager.ts, input-dispatcher.ts, human-input.ts, mcp-tools.ts, tools.ts
│   └── client/                           # index.ts (ctx.slots.inject), GroupControlIcon.tsx, GroupControlWall.tsx
├── deploy/
│   ├── linux-node/setup-node.sh          # Ubuntu 24.04 节点初始化（uinput / headless,libinput / 纯净 Chrome / sysstat）
│   └── ansible/                          # Tailscale Inventory (batch-a) 与 bootstrap/fleet-ops Playbooks
├── scripts/wave3/                        # 无 CDP 实机验证套件（probe.html, collector.py, bench-wake-release.sh）
├── tests/                                # Vitest (6 文件 / 21 用例) + Python unittest (test_collector.py / 4 用例)
└── .github/workflows/                    # ci.yml + release.yml (Node 22)
```

## 快速开始

1. **安装依赖与构建（Node.js `>=22.19.0`）**：
   ```bash
   npm install
   npm run build
   ```
2. **挂载插件并启动 `dsh web`**：
   ```bash
   npx @deepseek-ai/dsh plugin --profile web add .
   # 如需多模型 / CLI 订阅 / MCP 完整配置，参考 config/cordis.patch.example.yml
   npx @deepseek-ai/dsh web
   ```
3. **初始化受控 Ubuntu 24.04 节点**：
   ```bash
   bash deploy/linux-node/setup-node.sh node-01
   # 重新登录使 input 组生效后启动纯净 Chrome：
   ~/.local/bin/start-clean-chrome.sh
   ```

## Wave 3 无 CDP 实机验收

```bash
# 1. 启动零 CDP 遥测采集器（默认监听 127.0.0.1:18443；跨节点测试传入 --host <tailscale-ip>）
python3 scripts/wave3/collector.py --once

# 2. 在目标节点纯净 Chrome 中打开 http://<collector-ip>:18443/probe.html 并通过 /dev/uinput 注入交互

# 3. 执行 20 轮 live/wake & live/release 延迟压测 + 远端零流空闲 CPU (< 1.0%) 断言
CGC_API="http://127.0.0.1:3080" NODE_ID="linux-01" TARGET_SSH="ubuntu@linux-01.tailnet.ts.net" \
  bash scripts/wave3/bench-wake-release.sh
```

## 本地测试

```bash
npm run typecheck
npm test
python3 -m unittest discover -s tests -p "test_*.py" -v
```

## 开源协议

[MIT](LICENSE)
