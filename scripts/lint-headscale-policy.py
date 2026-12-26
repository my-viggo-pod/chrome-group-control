#!/usr/bin/env python3
"""Standalone CI linter for Headscale v0.29.x HuJSON access policies.

Validates deploy/headscale/policy.hujson using only the Python standard library.
"""

from __future__ import annotations

import json
import pathlib
import re
import sys
from typing import Any

REQUIRED_TAGS = (
    "tag:controller",
    "tag:chrome-node",
    "tag:operator",
    "tag:ops",
)


def strip_hujson(text: str) -> str:
    """Strip // and /* */ comments and trailing commas without corrupting strings."""
    out: list[str] = []
    i = 0
    n = len(text)
    in_string = False

    while i < n:
        ch = text[i]
        if in_string:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(text[i + 1])
                i += 2
                continue
            if ch == '"':
                in_string = False
            i += 1
            continue

        if ch == '"':
            in_string = True
            out.append(ch)
            i += 1
            continue

        if ch == "/" and i + 1 < n:
            nxt = text[i + 1]
            if nxt == "/":
                i += 2
                while i < n and text[i] != "\n":
                    i += 1
                continue
            if nxt == "*":
                i += 2
                while i + 1 < n and not (text[i] == "*" and text[i + 1] == "/"):
                    i += 1
                i += 2
                continue

        out.append(ch)
        i += 1

    no_comments = "".join(out)
    cleaned: list[str] = []
    i = 0
    n = len(no_comments)
    in_string = False

    while i < n:
        ch = no_comments[i]
        if in_string:
            cleaned.append(ch)
            if ch == "\\" and i + 1 < n:
                cleaned.append(no_comments[i + 1])
                i += 2
                continue
            if ch == '"':
                in_string = False
            i += 1
            continue

        if ch == '"':
            in_string = True
            cleaned.append(ch)
            i += 1
            continue

        if ch == ",":
            j = i + 1
            while j < n and no_comments[j] in " \t\r\n":
                j += 1
            if j < n and no_comments[j] in "}]":
                i += 1
                continue

        cleaned.append(ch)
        i += 1

    return "".join(cleaned)


def parse_hujson(text: str) -> dict[str, Any]:
    cleaned = strip_hujson(text)
    data = json.loads(cleaned)
    if not isinstance(data, dict):
        raise ValueError("Policy root must be a JSON object")
    return data


def _extract_ip_rules(grant: dict[str, Any]) -> list[str]:
    ips = grant.get("ip")
    if isinstance(ips, list):
        return [str(entry).strip() for entry in ips]
    return []


def _is_explicit_port_rule(rule: str) -> bool:
    """Return True if a grant ip rule specifies explicit port(s) without wildcards."""
    if not rule or "*" in rule:
        return False
    pattern = r"^(?:(?:tcp|udp|icmp|sctp):)?\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$"
    return re.match(pattern, rule.lower()) is not None


def _matches_target(entries: list[str], target: str) -> bool:
    return target in entries or "*" in entries


def validate_policy(policy: dict[str, Any]) -> list[str]:
    errors: list[str] = []

    tag_owners = policy.get("tagOwners")
    if not isinstance(tag_owners, dict) or not tag_owners:
        errors.append("Missing or empty 'tagOwners' object")
    else:
        for tag in REQUIRED_TAGS:
            owners = tag_owners.get(tag)
            if not isinstance(owners, list) or not owners:
                errors.append(f"tagOwners missing non-empty owner list for '{tag}'")

    grants = policy.get("grants")
    if not isinstance(grants, list) or not grants:
        errors.append("Missing or empty 'grants' list (legacy default-allow is forbidden)")
        return errors

    node_to_controller_rules: list[str] = []
    operator_to_controller_rules: list[str] = []

    for idx, grant in enumerate(grants):
        if not isinstance(grant, dict):
            errors.append(f"grants[{idx}] must be an object")
            continue

        src = grant.get("src")
        dst = grant.get("dst")
        if not isinstance(src, list) or not isinstance(dst, list):
            errors.append(f"grants[{idx}] must define list 'src' and 'dst' fields")
            continue

        src_items = [str(item).strip() for item in src]
        dst_items = [str(item).strip() for item in dst]
        ip_rules = _extract_ip_rules(grant)

        if "*" in src_items:
            errors.append(f"grants[{idx}] contains forbidden wildcard '*' in src")
        if "*" in dst_items:
            errors.append(f"grants[{idx}] contains forbidden wildcard '*' in dst")

        if _matches_target(src_items, "tag:chrome-node") and _matches_target(dst_items, "tag:chrome-node"):
            errors.append(
                f"grants[{idx}] allows lateral movement tag:chrome-node -> tag:chrome-node"
            )

        if _matches_target(src_items, "tag:operator") and _matches_target(dst_items, "tag:chrome-node"):
            errors.append(
                f"grants[{idx}] allows direct bypass tag:operator -> tag:chrome-node"
            )

        if "tag:chrome-node" in src_items and "tag:controller" in dst_items:
            node_to_controller_rules.extend(ip_rules)
            if not ip_rules:
                errors.append(f"grants[{idx}] (chrome-node -> controller) missing 'ip' ports")
            for rule in ip_rules:
                if not _is_explicit_port_rule(rule):
                    errors.append(
                        f"grants[{idx}] (chrome-node -> controller) uses non-explicit or wildcard port rule: {rule!r}"
                    )

        if "tag:operator" in src_items and "tag:controller" in dst_items:
            operator_to_controller_rules.extend(ip_rules)
            if not ip_rules:
                errors.append(f"grants[{idx}] (operator -> controller) missing 'ip' ports")
            for rule in ip_rules:
                if not _is_explicit_port_rule(rule):
                    errors.append(
                        f"grants[{idx}] (operator -> controller) uses non-explicit or wildcard port rule: {rule!r}"
                    )

    if not node_to_controller_rules:
        errors.append("Missing required grant: tag:chrome-node -> tag:controller on explicit Control Plane port(s)")
    if not operator_to_controller_rules:
        errors.append("Missing required grant: tag:operator -> tag:controller on explicit Web/API/MCP port(s)")

    return errors


def lint_file(path: pathlib.Path) -> list[str]:
    text = path.read_text(encoding="utf-8")
    policy = parse_hujson(text)
    return validate_policy(policy)


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    target = pathlib.Path(args[0]) if args else pathlib.Path("deploy/headscale/policy.hujson")
    if not target.is_file():
        print(f"ERROR: policy file not found: {target}", file=sys.stderr)
        return 1

    try:
        errors = lint_file(target)
    except Exception as exc:  # noqa: BLE001
        print(f"ERROR: failed to parse {target}: {exc}", file=sys.stderr)
        return 1

    if errors:
        print(f"FAILED: {target} has {len(errors)} policy violation(s):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(f"OK: {target} passed all Headscale policy checks")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
