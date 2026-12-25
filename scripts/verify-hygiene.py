#!/usr/bin/env python3
"""Unified static syntax, JSON/YAML, anti-detection, Tailscale IP, and secret guardrails.

Shared by both `.github/workflows/ci.yml` and `.github/workflows/release.yml` to prevent
rule drift between CI and release pipelines.
"""

from __future__ import annotations

import argparse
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
SELF_PATTERN_EXEMPT_MARKER = "# hygiene: ignore-pattern"
SKIP_DIRS = {"__pycache__", "node_modules", ".git"}

CDP_RE = re.compile(
    r"(--remote-debugging-port|--enable-automation|chrome\.debugger"  # hygiene: ignore-pattern
    r"|ws://[^\s]*devtools|Runtime\.evaluate|Target\.createTarget)"  # hygiene: ignore-pattern
)

TAILSCALE_IP_RE = re.compile(
    r"(^|[^0-9])100\.(6[4-9]|[7-9][0-9]|1[0-1][0-9]|12[0-7])\.[0-9]{1,3}\.[0-9]{1,3}([^0-9]|$)"
)
TAILSCALE_ALLOWED_CIDR_RE = re.compile(r"100\.64\.0\.0/10")

SECRET_RE = re.compile(
    r"(-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----"  # hygiene: ignore-pattern
    r"|gh[pousr]_[A-Za-z0-9_]{36,}"  # hygiene: ignore-pattern
    r"|github_pat_[A-Za-z0-9_]{22,}"  # hygiene: ignore-pattern
    r"|AKIA[0-9A-Z]{16}"  # hygiene: ignore-pattern
    r"|sk-[A-Za-z0-9]{20,}"  # hygiene: ignore-pattern
    r"|AIza[0-9A-Za-z_-]{35}"  # hygiene: ignore-pattern
    r"|tskey-(auth|api|client)-)"  # hygiene: ignore-pattern
)


def is_binary_file(fp: Path) -> bool:
    try:
        with fp.open("rb") as handle:
            chunk = handle.read(8192)
    except OSError:
        return True
    return b"\x00" in chunk


def iter_text_files(root_dir: Path, rel_paths: list[str], require_dist: bool = False) -> list[Path]:
    result: list[Path] = []
    seen: set[Path] = set()
    for raw in rel_paths:
        p = root_dir / raw
        if not p.exists():
            if raw == "dist":
                if require_dist:
                    raise FileNotFoundError(
                        "Required build output directory 'dist' does not exist (run `npm run build` first)."
                    )
                print(
                    "WARNING: 'dist' not found; skipping compiled artifact scan (pass --require-dist to enforce).",
                    file=sys.stderr,
                )
                continue
            raise FileNotFoundError(f"Expected scan path does not exist: {raw}")
        if p.is_file():
            if p not in seen and not is_binary_file(p):
                seen.add(p)
                result.append(p)
        else:
            for walk_root, dirs, files in os.walk(p):
                dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)
                for name in sorted(files):
                    fp = Path(walk_root) / name
                    if fp not in seen and not is_binary_file(fp):
                        seen.add(fp)
                        result.append(fp)
    return result


def discover_files_by_suffix(root_dir: Path, rel_dirs: list[str], suffixes: tuple[str, ...]) -> list[Path]:
    found: list[Path] = []
    for raw in rel_dirs:
        base = root_dir / raw
        if not base.exists():
            continue
        for walk_root, dirs, files in os.walk(base):
            dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)
            for name in sorted(files):
                if name.endswith(suffixes):
                    found.append(Path(walk_root) / name)
    return sorted(set(found))


def check_shell_and_python_syntax(root_dir: Path = REPO_ROOT) -> None:
    shell_scripts = discover_files_by_suffix(root_dir, ["deploy", "scripts"], (".sh",))
    for script in shell_scripts:
        subprocess.run(["bash", "-n", str(script)], check=True)

    python_scripts = discover_files_by_suffix(root_dir, ["deploy", "scripts", "tests"], (".py",))
    for py_script in python_scripts:
        py_compile.compile(str(py_script), doraise=True)

    print(f"Syntax checks passed ({len(shell_scripts)} shell + {len(python_scripts)} Python scripts).")


def check_json_and_yaml(root_dir: Path = REPO_ROOT) -> None:
    json_paths = [root_dir / "package.json", root_dir / "tsconfig.json"]
    for jpath in json_paths:
        with jpath.open("r", encoding="utf-8") as fp:
            json.load(fp)

    yaml_paths = sorted(
        set(
            [root_dir / "cordis.patch.yml", root_dir / "openspec/config.yaml"]
            + discover_files_by_suffix(root_dir, ["config", "deploy", ".github/workflows"], (".yml", ".yaml"))
        )
    )
    for ypath in yaml_paths:
        with ypath.open("r", encoding="utf-8") as fp:
            yaml.safe_load(fp)
    print(f"Validated {len(json_paths)} JSON and {len(yaml_paths)} YAML files.")


def scan_line(rel: Path, idx: int, line: str, *, check_cdp: bool) -> list[str]:
    if rel == SELF_REL and SELF_PATTERN_EXEMPT_MARKER in line:
        return []

    line_errors: list[str] = []
    if check_cdp and CDP_RE.search(line):
        line_errors.append(f"[CDP] {rel}:{idx}: {line.strip()}")

    scrubbed_cidr = TAILSCALE_ALLOWED_CIDR_RE.sub("", line)
    if TAILSCALE_IP_RE.search(scrubbed_cidr):
        line_errors.append(f"[TAILSCALE_IP] {rel}:{idx}: {line.strip()}")

    if SECRET_RE.search(line):
        line_errors.append(f"[SECRET] {rel}:{idx}: <redacted>")

    return line_errors


def check_hygiene(root_dir: Path = REPO_ROOT, require_dist: bool = False) -> list[str]:
    code_files = iter_text_files(
        root_dir,
        ["dist", "src", "scripts", "deploy", "config", "cordis.patch.yml", "package.json"],
        require_dist=require_dist,
    )
    doc_files = iter_text_files(root_dir, ["README.md", "README.zh-CN.md", "CHANGELOG.md"], require_dist=False)

    code_set = set(code_files)
    all_files = code_files + [fp for fp in doc_files if fp not in code_set]

    errors: list[str] = []
    for fp in all_files:
        rel = fp.relative_to(root_dir)
        is_code = fp in code_set
        text = fp.read_text(encoding="utf-8", errors="replace")
        for idx, line in enumerate(text.splitlines(), start=1):
            errors.extend(scan_line(rel, idx, line, check_cdp=is_code))

    if not errors:
        print(
            f"Hygiene guardrails passed ({len(code_files)} code/config files + {len(doc_files)} doc files scanned)."
        )
    return errors


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Run unified repository syntax, JSON/YAML, and hygiene checks.")
    parser.add_argument(
        "--require-dist",
        action="store_true",
        help="Fail if the compiled dist/ directory is missing (recommended in CI and Release workflows).",
    )
    args = parser.parse_args(argv)

    check_shell_and_python_syntax(REPO_ROOT)
    check_json_and_yaml(REPO_ROOT)
    errors = check_hygiene(REPO_ROOT, require_dist=args.require_dist)
    if errors:
        for err in errors:
            print(f"::error::{err}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
