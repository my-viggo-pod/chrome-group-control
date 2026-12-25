# DSH Plugin Runtime Specification

## Purpose

Define how `chrome-group-control` integrates into DeepSeek Harness (`dsh web`, `>=0.3.0-rc.1`) customized Cordis microkernel without modifying upstream source code, while remaining strictly decoupled from DeepSeek models and preserving the native chat interface.

## Requirements

### Requirement: Official DSH Web Base Reuse
The system SHALL run as a standard dual-half DSH plugin (`dsh.bundle` + `dsh.client`) on top of official `@deepseek-ai/dsh` (`dsh web` profile) without forking or patching upstream DeepSeek Harness source code.

#### Scenario: Plugin registration on DSH 0.3.x startup
- GIVEN a host running `npx @deepseek-ai/dsh web` (`>=0.3.0-rc.1`) with `chrome-group-control` installed
- WHEN the Cordis microkernel boots the `web` profile
- THEN the plugin SHALL register the `ctx.chromeGroupControl` service
- AND the plugin SHALL register its LLM tools without overriding global `ctx.fs` or `ctx.subprocess` slots

### Requirement: Model and CLI Subscription Agnosticism
The system SHALL operate independently of DeepSeek model endpoints by supporting third-party API providers (`anthropic-messages`, `google-generative-ai`, `openai-responses`), official CLI subscription subagents (`dsh-subagent-claude-code`, `dsh-subagent-codex`), and ACP agents (`dsh-subagent-acp`).

#### Scenario: Preventing implicit fallback to DeepSeek auxiliary models
- GIVEN a user configuring Claude, Gemini, or Codex as the primary model in `cordis.patch.yml`
- WHEN background auxiliary tasks such as session title or timeline generation execute
- THEN the deployment configuration template SHALL explicitly bind `auxiliary-model-*` rows to `primary`
- AND no business logic in `chrome-group-control` SHALL hardcode DeepSeek provider IDs

### Requirement: Single-Button Full-Screen UI Switching
The client plugin SHALL preserve the native `dsh web` chat interface and mount a single global navigation entry in `sidebar.panellist` to switch the main canvas full-screen to the Chrome group-control wall, plus optional `shell.overlay` full-viewport takeover.

#### Scenario: Switching between native chat and full-screen Chrome preview wall
- GIVEN a user viewing a normal chat session in `dsh web`
- WHEN the user clicks the `Chrome Group Control` button registered in `sidebar.panellist`
- THEN the main workspace viewport SHALL switch full-screen to `GroupControlWall`
- AND clicking any session in the left sidebar SHALL immediately return to the native chat view
