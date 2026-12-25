# Anti-Detection Chrome and uinput Control Specification

## Purpose

Guarantee that operating Google Chrome on N Linux hosts never triggers Chrome DOM synthetic event flags (`isTrusted === false`), CDP leak detectors, or bot-automation fingerprints.

## Requirements

### Requirement: Pure Google Chrome Launch Without Automation Flags
Target Linux nodes SHALL launch standard `google-chrome-stable` with isolated `--user-data-dir` profiles and MUST NOT pass `--remote-debugging-port`, `--enable-automation`, or attach WebDriver/CDP sessions in production.

#### Scenario: Verifying clean browser fingerprint on target node
- GIVEN a Chrome instance started by `deploy/linux-node/setup-node.sh`
- WHEN a webpage inspects `navigator.webdriver`, CDP runtime probes, or input event trust flags
- THEN `navigator.webdriver` SHALL evaluate to `false`
- AND no DevTools remote debugging socket SHALL be listening on the node

### Requirement: Kernel-Level `/dev/uinput` Hardware Input Simulation
All pointer movements, clicks, scrolls, and keystrokes sent to Chrome SHALL be injected via Linux kernel `/dev/uinput` virtual HID devices (via `Ntarasiuk/glass` on Wayland or dedicated `uinput` driver) so Chrome receives genuine OS hardware events with `event.isTrusted === true`.

#### Scenario: Human-like pointer trajectory and key press timing
- GIVEN a normalized click or typing action dispatched to one or more Linux nodes
- WHEN `human-input.ts` prepares the hardware action sequence
- THEN pointer movement SHALL follow a curved Bezier path with bounded micro-jitter instead of instant teleportation
- AND key presses SHALL apply randomized hold durations between `keyHoldMinMs` and `keyHoldMaxMs`

### Requirement: Modifier Key Stuck-State Protection
The input dispatcher MUST guarantee modifier key (`Control`, `Alt`, `Shift`, `Meta`) release whenever a task completes, fails, or is cancelled mid-flight.

#### Scenario: Aborting a hotkey sequence mid-execution
- GIVEN an in-progress batch hotkey action that is cancelled or times out
- WHEN the failure handler executes
- THEN the dispatcher SHALL emit explicit `key_up` events for all active modifier keys on affected nodes
