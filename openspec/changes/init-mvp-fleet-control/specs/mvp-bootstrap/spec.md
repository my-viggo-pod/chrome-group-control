# Delta for MVP Bootstrap

## Purpose

Bootstrap the initial `chrome-group-control` plugin contract, human-like input guardrails, and Ansible/Tailscale deployment templates.

## ADDED Requirements

### Requirement: End-to-End Scaffold Completeness
The initial repository scaffold SHALL include valid OpenSpec 2.0 metadata, TypeScript host and client plugin sources, DSH multi-model patch template, and Linux/Ansible deployment scripts.

#### Scenario: Developer clones repository and inspects OpenSpec baseline
- GIVEN a fresh clone of `my-viggo-pod/chrome-group-control`
- WHEN a developer or coding agent reads `openspec/config.yaml` and `openspec/specs/`
- THEN all 4 domain specifications and the active `init-mvp-fleet-control` change folder SHALL be present and self-consistent
