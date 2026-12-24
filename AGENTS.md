# AGENTS.md — chrome-group-control 工程协作与架构红线

本仓库采用 **OpenSpec 2.0（Spec-Driven Development）** 驱动开发，所有 AI 编码助手（Claude Code、Codex CLI、Gemini CLI、DeepSeek Harness）在修改代码前必须先阅读 `openspec/config.yaml` 与对应领域 `openspec/specs/*/spec.md`。

## 不可违背的架构红线

1. **必须基于 DeepSeek Harness 定制 Cordis 微内核（`>=0.3.0-rc.1`）**：不得退化为纯 CLI 工具，也不得引入裸上游 `cordis` 重造微内核；保留 `dsh web` 原生聊天入口，通过 `sidebar.panellist` 挂接单一按钮实现整屏切换。
2. **彻底去 DeepSeek 模型强绑定**：禁止在业务代码中硬编码 DeepSeek API；所有模型调用必须通过 DSH 配置层（`openai-completions`、`openai-responses`、`anthropic-messages`、`google-generative-ai`、官方 CLI 子代理或 ACP）解耦，并确保 `auxiliary-model-*` 显式覆盖为 `primary`。
3. **30% 偏离红线（Prior-Art 优先）**：凡成熟开源组件与需求偏离度 <= 30%（如 `dsh web`、`Ntarasiuk/glass`、`Tailscale`、`ansible-flow-mcp`），一律零改源码直接复用或薄封装；不得重造 WebRTC/QUIC 编解码器或 Ansible 引擎。
4. **零 CDP / 零 DOM 合成反检测红线**：受控 Linux Chrome 严禁传递 `--remote-debugging-port`、`--enable-automation` 或注入任何页面 DOM 脚本；所有交互必须经由 Linux 内核 `/dev/uinput` 虚拟 HID 注入，并保持拟人化轨迹与修饰键异常释放保护。
5. **媒体面与控制面严格隔离**：`src/host/` 中的 `dsh-host-webserver` 路由仅允许承载轻量 JSON 元数据与控制指令 RPC，**严禁代理任何 WebRTC/QUIC/VNC 视频流或高吞吐长连接**，防止触发 DSH Node 单进程瓶颈与 Desktop IPC 死锁。
6. **凭证与隐私安全**：严禁将真实 PAT、API Key、Tailscale Auth Key 或私有节点地址提交到 Git 仓库（`config/cordis.patch.yml` 与 `deploy/ansible/inventory.tailscale.yml` 已被 `.gitignore` 忽略）。

## OpenSpec 工作流约定

- 探索与规划新功能：先在 `openspec/changes/<change-name>/` 下维护 `proposal.md`、`design.md`、`tasks.md` 与 `specs/<domain>/spec.md`（使用 `## ADDED / MODIFIED / REMOVED Requirements`）。
- 需求与场景格式：必须使用 `### Requirement: <Name>`（含 `SHALL`/`MUST`）与 `#### Scenario: <Name>`（含 `- GIVEN / - WHEN / - THEN / - AND`）。
- 变更交付并验证通过后，再将 Delta 合并回 `openspec/specs/` 并将变更目录归档至 `openspec/changes/archive/`。
