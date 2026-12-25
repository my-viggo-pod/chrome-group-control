# AGENTS.md — chrome-group-control 生产级工程协作与架构红线

本仓库采用 **OpenSpec 2.0（Spec-Driven Development）** 驱动开发，采用 **Monorepo（单仓库多产物）** 结构管理极薄 DSH npm 插件与独立后端底座。任何 AI 编码助手或工程师在修改代码前，必须先阅读 `openspec/config.yaml`、`openspec/specs/*/spec.md` 与当前活跃变更 `openspec/changes/v2-production-control-plane/`。

## 工程原则（不可妥协）

**绝不以“最快落地”或 MVP 捷径牺牲生产稳定性，也不把重型三方运维平台强绑进轻量化 DSH 插件。** 坚持“**插件极轻可插拔、必选核心精简稳定、企业重型运维按需外挂**”的分层原则。

## 不可违背的架构红线

1. **核心状态与控制面彻底独立于 DSH**：集群节点注册表、应用层 `Lease` 租约、`SELECT ... FOR UPDATE SKIP LOCKED` 任务队列、单调递增 `fence_token BIGINT` 与审计日志，必须由独立的持久化控制面守护进程（Go/Rust + PostgreSQL，位于 `services/control-plane/`）托管在 7×24 云端服务器（`tag:controller`）。严禁将任何核心状态或凭据存放在 DeepSeek Harness 进程内存或本地 YAML 中。
2. **DSH `0.3.0-rc.4` 严格降级为轻量化可插拔薄客户端**：
   - 锁定 `@deepseek-ai/dsh@0.3.0-rc.4` + Node.js `^24.22.3 || >=26.13.1` + Headless `dsh web`（由 `systemd` 守护并配置 RSS 内存水位轮转），禁止在生产环境使用 DSH Desktop 自动更新或升级至 `0.4.0-alpha.*`。
   - 插件独立位于 `packages/dsh-plugin/`，对外发布为公共 npm 包 **`@my-viggo-pod/dsh-chrome-group-control`**（`< 500 KB`、零重型原生依赖、`engines.dsh: ">=0.3.0-rc.4 <0.4.0-0"`、`react: "^19.0.0"`）。用户仅需配置 `controlPlaneUrl` + `apiToken` 即可即插即用，卸载零残留。
   - 所有 AI 工具调用经由控制面独立 **Streamable HTTP MCP Server**，严禁使用易被强杀的 stdio MCP 承载群控任务。
3. **彻底杜绝实时传输视频流，仅按需回传单帧 WebP**：
   - 节点侧 **Selkies (`v2.3.1`, MPL-2.0 Rust 单二进制)** 必须强制绑定 `127.0.0.1`，禁止向 Tailnet 或公网暴露任何 WebSocket/WebRTC 实时视频流端口。
   - 仅在群控动作执行完成或操作员手动触发刷新时，由 Node Agent 调用本机 Selkies Operator/Computer Use API 截取 **1 帧静态图**、本地压缩为 WebP 并回传控制面。
   - DSH 群控墙仅渲染静态 `<img>` 与状态卡片，严禁挂载 `<video>`、`<iframe>`、WebRTC/QUIC 视频解码器或经 `dsh-host-webserver` 代理视频流。
4. **节点零入站暴露与本地安全不变量**：被控 Linux 节点（`tag:chrome-node`）不得开放任何入站业务控制端口，必须由 **Outbound Node Agent**（`services/node-agent/`）主动经 mTLS/gRPC 或 NATS JetStream 外连云端控制面。Node Agent 必须在本地实现 `highest_seen_token` 防脑裂拒绝与 **2–5s 本地修饰键死人开关（Dead-Man's Timer）**。
5. **Headscale `0.29.x` 零信任星型隔离**：锁定 **Headscale `v0.29.9`**（SQLite + Litestream 备份）与 **至少 2 台独立 `derper`**（禁用纯内置 DERP，严禁前置 CDN 代理）。必须显式配置 HuJSON `grants` 白名单并在 CI 校验：**严禁 `tag:chrome-node` 横向互访，严禁 `tag:operator` 直连 `tag:chrome-node` 任何端口**。
6. **零 CDP / 零 DOM 合成反检测红线**：受控 Linux Chrome（`google-chrome-stable`）必须使用独立 `--user-data-dir` 持久化 Profile（与无状态二进制彻底分离），严禁传递 `--remote-debugging-port`、`--enable-automation` 或注入任何页面 DOM 脚本；所有交互经由本地内核/虚拟 HID（Selkies Computer Use API / uinput）拟人化执行。
7. **必选核心轻量、重型运维外挂可选**：10–100 台节点默认采用控制面签名二进制分环 A/B 自升级与轻量无状态 Ansible CLI Playbook；**Ansible AWX + Receptor** 与 **Teleport** 定位为 **可选企业运维外挂（`deploy/optional-ops/`）**，供 100–500+ 节点规模或强合规审计场景按需接入，严禁复用实时 GUI 通道或使用 `ansible-flow-mcp`。
8. **凭证与隐私安全**：严禁将真实 PAT、API Key、Headscale `preauthkey`、PostgreSQL 密码或私有节点地址提交到 Git 仓库或打入 npm Tarball。

## Monorepo 目录边界

- `packages/dsh-plugin/`：唯一发布到 npm 的轻量化 DSH 插件包（`@my-viggo-pod/dsh-chrome-group-control`）。
- `services/control-plane/`：云端 7×24 控制面守护进程 + PostgreSQL 迁移（发布 GHCR 容器镜像与二进制）。
- `services/node-agent/`：Linux Outbound Node Agent（发布 `linux/amd64`、`linux/arm64` 静态二进制）。
- `contracts/`：单一事实来源的 OpenAPI / Protobuf / JSON Schema 契约。
- `deploy/`：`headscale/`、`derper/`、`control-plane/`、`node-installer/` 与 `optional-ops/`（可选 AWX + Teleport）。
- `openspec/`：OpenSpec 2.0 规范与 Wave 1–7 任务清单。

## OpenSpec 工作流约定

- 领域基线规范位于 `openspec/specs/<domain>/spec.md`，变更提案、架构设计与 Wave 清单位于 `openspec/changes/<change-name>/`。
- 所有需求条目必须使用 `### Requirement: <Name>`（含 RFC 2119 关键词 `SHALL`/`MUST`/`SHOULD`）与 `#### Scenario: <Name>`（含 `- GIVEN / - WHEN / - THEN / - AND`）。
- 禁止在未完成端到端验证前勾选 Wave 任务项；变更完成并验收后将 Delta 合入 `openspec/specs/` 并归档至 `openspec/changes/archive/`。
