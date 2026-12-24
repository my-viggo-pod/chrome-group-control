# chrome-group-control

基于 **DeepSeek Harness（`dsh web` `0.3.x` 定制 Cordis 微内核）** + **开源 Tailscale** + **Ansible 批量命令传输** + **`Ntarasiuk/glass`（QUIC/WebTransport + `/dev/uinput` 仿真键鼠）** 的 N 台 Linux Google Chrome 零检测群控与多屏预览插件工程。

## 架构定位（底座 1 + 方案 A）

- **完整 Web 前后端底座**：直接运行官方 `npx @deepseek-ai/dsh web`（0 改上游源码），保留原生聊天界面；本仓库通过 DSH `sidebar.panellist` 挂接单一按钮入口，点击即可整屏切换为多路 Chrome 预览墙，并支持 `shell.overlay` 真全屏聚焦。
- **彻底去 DeepSeek 模型绑定**：通过 `config/cordis.patch.example.yml` 原生接入 Claude / Gemini / OpenAI 4 协议 API，以及通过官方 `dsh-subagent-claude-code`、`dsh-subagent-codex`、`dsh-subagent-acp`（Gemini CLI）或社区插件消费本机 CLI 订阅额度。
- **开源 Tailscale 组网 + Ansible 批量传输**：所有受控 Linux 节点加入同一 Tailnet（支持官方 Tailscale 或自建开源 Headscale），DSH 后端经 `@deepseek-ai/dsh-mcp-client` 挂载 `ansible-flow-mcp` 实现批量主机命令传输、配置下发与巡检。
- **零 DOM 合成、零机器检测仿真键鼠**：受控节点启动纯净 `google-chrome-stable`（严禁 `--remote-debugging-port` 与 `--enable-automation`），通过 Linux 内核 `/dev/uinput` 注入真实硬件事件（`event.isTrusted === true`），并叠加拟人化贝塞尔轨迹、随机驻留时长与修饰键防卡死保护。
- **QUIC / WebTransport 高性能预览墙**：复用 MIT 开源项目 `Ntarasiuk/glass`（支持 WebTransport 数据报 + WebRTC 自动回退、WebCodecs `OffscreenCanvas` 解码、静止帧零流量），浏览器前端直连节点，**严禁将视频流代理进 `dsh-host-webserver`**。

## 目录结构

```text
chrome-group-control/
├── openspec/                        # OpenSpec 2.0 规范驱动开发单一事实源
│   ├── config.yaml                  # 项目上下文与生成规则
│   ├── specs/                       # 4 大核心领域主规范
│   │   ├── dsh-plugin-runtime/      # DSH 0.3.x Cordis 插件与多模型解耦规范
│   │   ├── tailscale-ansible-fleet/ # Tailscale 组网与 Ansible 批量传输规范
│   │   ├── chrome-uinput-control/   # 纯净 Chrome 与 /dev/uinput 仿真键鼠规范
│   │   └── webrtc-quic-preview/     # QUIC/WebTransport 预览墙与群控广播规范
│   └── changes/
│       ├── archive/                 # 已归档变更
│       └── init-mvp-fleet-control/  # 首个活跃变更（proposal/design/tasks/delta specs）
├── config/
│   └── cordis.patch.example.yml     # DSH 0.3.x 脱 DeepSeek + 多模型/订阅 + MCP 配置模板
├── src/
│   ├── shared/types.ts              # 前后端共享类型契约
│   ├── host/                        # Cordis 后端服务、拟人化输入生成器、LLM 工具与控制 RPC
│   └── client/                      # DSH Web 前端入口（sidebar.panellist + shell.overlay）与预览墙
└── deploy/
    ├── linux-node/setup-node.sh     # 受控 Linux 节点一键初始化脚本
    └── ansible/                     # Tailscale Inventory 与批量运维 Playbooks
```

## 快速开始

1. **配置 DSH Web 运行时**：
   ```bash
   cp config/cordis.patch.example.yml "$DSH_HOME/profiles/web/cordis.patch.yml"
   # 按需填入你的 Claude / Gemini / OpenAI API Key 或启用本机 CLI 订阅子代理
   ```
2. **安装本插件并启动完整 Web 前后端**：
   ```bash
   npm install
   npm run build
   dsh plugin --profile web add .
   npx @deepseek-ai/dsh web
   ```
3. **初始化受控 Linux 节点**：
   在每台受控 Ubuntu 节点执行 `deploy/linux-node/setup-node.sh` 加入 Tailscale/Headscale 网络并启动纯净 Chrome 与 `glass` 服务。
4. **使用 OpenSpec 迭代开发**：
   参考 `AGENTS.md` 与 `openspec/changes/init-mvp-fleet-control/tasks.md` 推进实现，完成后执行 `openspec validate` 与归档。
