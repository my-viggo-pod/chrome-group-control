<div align="center">

# Chrome Group Control

**面向 DeepSeek Harness 的 N 节点 Linux Chrome 反检测群控与零流按需预览插件。**<br />
基于 Tailscale + Ansible + `/dev/uinput` + `Ntarasiuk/glass` 编排纯净 Linux Chrome 节点集群——零 CDP、零 DeepSeek 模型强绑定、默认零视频流。

<p>
  <a href="https://github.com/my-viggo-pod/chrome-group-control/actions/workflows/ci.yml"><img src="https://github.com/my-viggo-pod/chrome-group-control/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/my-viggo-pod/chrome-group-control/releases"><img src="https://img.shields.io/github/v/release/my-viggo-pod/chrome-group-control?include_prereleases&color=bc9bff" alt="Releases" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.19.0-18181b?logo=node.js&logoColor=white" alt="Node.js >= 22.19.0" />
  <img src="https://img.shields.io/badge/dsh-0.3.x%20Cordis-18181b" alt="DSH 0.3.x Cordis" />
  <img src="https://img.shields.io/badge/anti--detection-Zero--CDP%20%2F%20uinput-18181b" alt="Zero-CDP / uinput" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-18181b" alt="License: MIT" /></a>
</p>

<p>
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

</div>

---

## 为什么选择 Chrome Group Control？

传统浏览器群控通常依赖 CDP（`--remote-debugging-port`）、WebDriver 或持续多路 VNC/WebRTC 视频推流，极易触发反爬指纹并耗尽宿主机 CPU 与硬件解码器。**Chrome Group Control** 基于官方 `@deepseek-ai/dsh` 将控制面、执行面与媒体面彻底解耦：

- **官方 DSH 0.3.x 双半插件**：零魔改 `@deepseek-ai/dsh` 源码。完整保留 `dsh web` 原生聊天界面，通过 `ctx.slots.inject` 在 `sidebar.panellist` 挂载 16px `GroupControlIcon` 并配对 keyed `main` 插槽挂载 `GroupControlWall`，内置 macOS 无边框标题栏 `no-drag` 与 `88px` 避让。
- **彻底去 DeepSeek 模型强绑定**：支持四协议 API（`anthropic-messages`、`google-generative-ai`、`openai-responses`、`openai-completions`）、官方 CLI 子代理（`dsh-subagent-claude-code`、`dsh-subagent-codex`）及 ACP（`dsh-subagent-acp`），并将 `auxiliary-model-*` 显式路由至 `primary`。
- **默认零流 + 单节点按需实时接管**：默认仅渲染轻量状态卡与动作后静态 WebP 截图（`SnapshotStore` 上限 `2 MiB`，`/api/cgc/meta` 零内联 base64）；点击单节点实时接管时才按需唤醒浏览器直连节点的 `Ntarasiuk/glass` QUIC/WebTransport（WebRTC 回退）流（`maxActiveDecoders: 1`、`liveIdleTimeoutSec: 300`），退出、卸载、`beforeunload` 或空闲超时即刻释放。
- **零 CDP / 零 DOM 合成反检测**：受控 Ubuntu 24.04 节点运行无头 `labwc`（`WLR_BACKENDS=headless,libinput`）与隔离 Profile 的纯净 `google-chrome-stable`。全部指针与键盘交互经由 Linux 内核 `/dev/uinput` 注入（`event.isTrusted === true`），具备贝塞尔轨迹、随机键击驻留、`AbortController` 超时联动与 `finally` 修饰键释放保护。
- **Tailscale 组网 + Ansible 批量运维**：基于 Tailscale/Headscale MagicDNS 自动发现 `tag:chrome-node` 节点，通过 `ansible-flow-mcp` 与 `deploy/ansible/` Playbook 声明式管理节点与 Chrome 生命周期。

## 架构总览

```mermaid
flowchart LR
    UI["dsh web 客户端\n(sidebar.panellist + keyed main 插槽)"]
    Host["DSH 宿主机控制面\n(/api/cgc/* + 6 个 LLM/MCP 工具)"]
    TS["Tailscale / Headscale 网格\n(tag:chrome-node)"]
    Node["Ubuntu 24.04 节点 (xN)\n无头 labwc + 纯净 Chrome\n/dev/uinput + Ntarasiuk/glass"]

    UI -- "轻量 JSON RPC + WebP 截图" --> Host
    Host -- "Ansible MCP & Glass MCP" --> TS
    TS --> Node
    UI -. "按需直连 QUIC/WebRTC\n(严禁经 Host 代理视频流)" .-> Node
```

## 快速开始

环境要求：**Node.js `>= 22.19.0`**、**DeepSeek Harness `>= 0.3.0-rc.1 < 0.4.0`**，以及接入同一 Tailscale/Headscale 网络的 Ubuntu 24.04 受控节点。

### 1. 构建插件

```bash
git clone https://github.com/my-viggo-pod/chrome-group-control.git
cd chrome-group-control
npm install
npm run build
```

### 2. 挂载并启动 `dsh web`

```bash
npx @deepseek-ai/dsh plugin --profile web add .
# 如需多模型 / CLI 订阅 / MCP 完整配置，参考 config/cordis.patch.example.yml
npx @deepseek-ai/dsh web
```

### 3. 初始化 Ubuntu 24.04 受控节点

```bash
bash deploy/linux-node/setup-node.sh node-01
# 重新登录使 input 组生效后启动纯净 Chrome：
~/.local/bin/start-clean-chrome.sh
```

> **零真实凭证入库**：`config/cordis.patch.yml` 与 `deploy/ansible/inventory.tailscale.yml` 已被 `.gitignore` 忽略，请从对应的 `.example.yml` 模板复制并填入你自己的密钥与 MagicDNS 主机名。

## 控制面 API 与 MCP 工具

### 宿主机 HTTP 路由（`src/host/index.ts`）

| 路由 | 职责 |
| :--- | :--- |
| `GET /api/cgc/meta` | 返回轻量节点清单、运行态、解码器预算与截图 URL（零内联 base64） |
| `POST /api/cgc/snapshot` | 通过 `mcp__glass__screenshot` 按需抓取静态 WebP 截图 |
| `GET /api/cgc/snapshot/image` | 输出缓存的静态 WebP 截图字节（`<= 2 MiB`）或 302 跳转直链 |
| `POST /api/cgc/live/wake` | 唤醒单节点 `Ntarasiuk/glass` 直连流（超额时驱逐最旧租约） |
| `POST /api/cgc/live/release` | 立即释放实时流租约并回归 `zero-stream` 状态 |
| `POST /api/cgc/broadcast` | 向多节点并发广播归一化 `(nx, ny)` `/dev/uinput` 动作（未授权时返回 `403`） |

### 注册的 LLM / MCP 工具（`src/host/tools.ts`）

| 工具名 | 说明 |
| :--- | :--- |
| `cgc_list_nodes` | 查询已注册 Linux 节点、Tailscale 同步状态、分辨率、分组标签与实时租约状态 |
| `cgc_snapshot` | 在不开启视频流的前提下抓取目标节点静态 WebP 截图 |
| `cgc_uinput_act` | 向单节点派发拟人化 `/dev/uinput` 动作（`click`、`move`、`type`、`key`、`hotkey`、`scroll`） |
| `cgc_broadcast_act` | 受 `broadcastRequireApproval` 门控的多节点并发归一化群控广播 |
| `cgc_ansible_exec` | 对单节点或分组执行声明式 Ansible 模块或 Playbook（默认 `check_mode`） |
| `cgc_recover_chrome` | 调用 `deploy/ansible/playbooks/chrome-fleet-ops.yml` 恢复无响应 Chrome 实例 |

## 无 CDP 真机验收套件（`scripts/wave3/`）

```bash
# 1. 启动零 CDP 遥测采集器（默认监听 127.0.0.1:18443；跨节点测试传入 --host <tailscale-ip>）
python3 scripts/wave3/collector.py --once

# 2. 在目标节点纯净 Chrome 打开 http://<collector-ip>:18443/probe.html 并通过 /dev/uinput 注入交互
#    自动断言：navigator.webdriver === false、event.isTrusted === true、贝塞尔轨迹平滑度

# 3. 执行 20 轮 live/wake & live/release 延迟压测 + 远端零流空闲 CPU (< 1.0%) 断言
CGC_API="http://127.0.0.1:3080" NODE_ID="linux-01" TARGET_SSH="ubuntu@linux-01.tailnet.ts.net" \
  bash scripts/wave3/bench-wake-release.sh
```

## 本地开发与验证

```bash
npm run typecheck                                        # TypeScript 严格类型检查
npm test                                                 # Vitest 单元测试（6 文件 / 21 用例）
python3 -m unittest discover -s tests -p "test_*.py" -v  # Python unittest（2 文件 / 8 用例）
npm run build                                            # 构建 ESM 与 .d.ts 至 dist/
python3 scripts/verify-hygiene.py --require-dist         # 统一语法、JSON/YAML、零 CDP、IP 与密钥门禁
```

## 仓库结构

```text
chrome-group-control/
├── cordis.patch.yml                      # 最小化 DSH 插件注入 patch（由 package.json 引用）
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
├── scripts/
│   ├── verify-hygiene.py                 # CI 与 Release 共享的统一静态门禁脚本
│   └── wave3/                            # 无 CDP 实机验证套件（probe.html, collector.py, bench-wake-release.sh）
├── tests/                                # Vitest (6 文件 / 21 用例) + Python unittest (2 文件 / 8 用例)
└── .github/workflows/                    # ci.yml + release.yml (Node 22 + Python 3.12 + publint)
```

## 开源协议

[MIT](LICENSE)
