#!/usr/bin/env python3
"""Unified static syntax, JSON/YAML, anti-detection, Tailscale IP, and secret guardrails.

Shared by both `.github/workflows/ci.yml` and `.github/workflows/release.yml` to prevent
rule drift between CI and release pipelines.
"""

from __future__ import annotations

import glob
import json
import os
import py_compile
import re
import subprocess
import sys
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent
SELF_REL = Path("scripts/verify-hygiene.py")

TEXT_EXTENSIONS = {
    ".ts",
    ".tsx",
    ".js",
    ".mjs",
    ".cjs",
    ".d.ts",
    ".sh",
    ".yml",
    ".yaml",
    ".json",
    ".py",
    ".html",
    ".md",
}

CDP_RE = re.compile(
    r"(--remote-debugging-port|--enable-automation|chrome\.debugger"
    r"|ws://[^\s]*devtools|Runtime\.evaluate|Target\.createTarget)"
)

TAILSCALE_IP_RE = re.compile(
    r"(^|[^0-9])100\.(6[4-9]|[7-9][0-9]|1[0-1][0-9]|12[0-7])\.[0-9]{1,3}\.[0-9]{1,3}([^0-9]|$)"
)
TAILSCALE_ALLOWED_CIDR_RE = re.compile(r"100\.64\.0\.0/10")

SECRET_RE = re.compile(
    r"(-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----"
    r"|gh[pousr]_[A-Za-z0-9_]{36,}"
    r"|github_pat_[A-Za-z0-9_]{22,}"
    r"|AKIA[0-9A-Z]{16}"
    r"|sk-[A-Za-z0-9]{20,}"
    r"|AIza[0-9A-Za-z_-]{35}"
    r"|tskey-(auth|api|client)-)"
)


def iter_files(paths: list[str]) -> list[Path]:
    result: list[Path] = []
    for raw in paths:
        p = REPO_ROOT / raw
        if not p.exists():
            continue
        if p.is_file():
            result.append(p)
        else:
            for root, dirs, files in os.walk(p):
                dirs[:] = [d for d in dirs if d not in ("__pycache__", "node_modules", ".git")]
                for name in sorted(files):
                    fp = Path(root) / name
                    if fp.suffix in TEXT_EXTENSIONS:
                        result.append(fp)
    return result


def check_shell_and_python_syntax() -> None:
    shell_scripts = [
        REPO_ROOT / "deploy/linux-node/setup-node.sh",
        REPO_ROOT / "scripts/wave3/bench-wake-release.sh",
    ]
    for script in shell_scripts:
        subprocess.run(["bash", "-n", str(script)], check=True)

    python_scripts = [
        REPO_ROOT / "scripts/wave3/collector.py",
        REPO_ROOT / "scripts/verify-hygiene.py",
    ]
    for py_script in python_scripts:
        py_compile.compile(str(py_script), doraise=True)


def check_json_and_yaml() -> None:
    for rel in ["package.json", "tsconfig.json"]:
        with (REPO_ROOT / rel).open("r", encoding="utf-8") as fp:
            json.load(fp)

    yaml_paths = (
        [REPO_ROOT / "cordis.patch.yml", REPO_ROOT / "openspec/config.yaml"]
        + [Path(p) for p in sorted(glob.glob(str(REPO_ROOT / "config/*.yml")))]
        + [Path(p) for p in sorted(glob.glob(str(REPO_ROOT / "deploy/**/*.yml"), recursive=True))]
        + [Path(p) for p in sorted(glob.glob(str(REPO_ROOT / ".github/workflows/*.yml")))]
    )
    for ypath in yaml_paths:
        with ypath.open("r", encoding="utf-8") as fp:
            yaml.safe_load(fp)
    print(f"Validated 2 JSON and {len(yaml_paths)} YAML files.")


def check_hygiene() -> None:
    code_files = iter_files(
        ["dist", "src", "scripts", "deploy", "config", "cordis.patch.yml", "package.json"]
    )
    doc_files = iter_files(["README.md", "CHANGELOG.md"])

    errors: list[str] = []

    for fp in code_files:
        rel = fp.relative_to(REPO_ROOT)
        if rel == SELF_REL:
            continue
        text = fp.read_text(encoding="utf-8", errors="ignore")
        for idx, line in enumerate(text.splitlines(), start=1):
            if CDP_RE.search(line):
                errors.append(f"[CDP] {rel}:{idx}: {line.strip()}")

    for fp in code_files + doc_files:
        rel = fp.relative_to(REPO_ROOT)
        if rel == SELF_REL:
            continue
        text = fp.read_text(encoding="utf-8", errors="ignore")
        for idx, line in enumerate(text.splitlines(), start=1):
            if TAILSCALE_IP_RE.search(line) and not TAILSCALE_ALLOWED_CIDR_RE.search(line):
                errors.append(f"[TAILSCALE_IP] {rel}:{idx}: {line.strip()}")
            if SECRET_RE.search(line):
                errors.append(f"[SECRET] {rel}:{idx}: <redacted>")

    if errors:
        for err in errors:
            print(f"::error::{err}", file=sys.stderr)
        sys.exit(1)

    print(
        f"Hygiene guardrails passed ({len(code_files)} code/config files + {len(doc_files)} doc files scanned)."
    )


def main() -> None:
    check_shell_and_python_syntax()
    check_json_and_yaml()
    check_hygiene()


if __name__ == "__main__":
    main()
