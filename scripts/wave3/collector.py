#!/usr/bin/env python3
"""Zero-CDP Wave 3 telemetry collector for chrome-group-control.

Serves `probe.html` on GET /probe.html and validates POST /telemetry payloads
against the Task 4.3 anti-detection and human-like input acceptance criteria.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any

PROBE_PATH = Path(__file__).resolve().parent / "probe.html"
MAX_BODY_BYTES = 2 * 1024 * 1024
RUN_ID_RE = re.compile(r"[^A-Za-z0-9._-]")


def sanitize_run_id(raw: Any) -> str:
    text = str(raw if raw is not None else "").strip()
    if not text or ".." in text or "/" in text or "\\" in text:
        return "unknown"
    cleaned = RUN_ID_RE.sub("_", text).strip("._")
    if not cleaned or ".." in cleaned:
        return "unknown"
    return cleaned[:120]


def evaluate_payload(payload: dict[str, Any]) -> tuple[bool, list[str]]:
    failures: list[str] = []
    env = payload.get("env") or {}
    bezier = payload.get("bezier") or {}
    keystroke = payload.get("keystrokeTiming") or {}

    if env.get("webdriver") is not False:
        failures.append(f"navigator.webdriver expected False, got {env.get('webdriver')!r}")
    if payload.get("allEventsPresent") is not True:
        failures.append(f"missing required event types: {payload.get('counts')}")
    if payload.get("allEventsTrusted") is not True:
        failures.append(f"untrusted events detected: {payload.get('counts')}")
    if bezier.get("monotonicTs") is not True:
        failures.append("mousemove timestamps are not monotonic")

    move_n = bezier.get("n")
    if move_n is None or move_n < 10:
        failures.append(f"insufficient mousemove samples: {move_n}")

    max_jump = bezier.get("maxJumpPx")
    if max_jump is None or max_jump >= 120:
        failures.append(f"pointer jump too large or missing: {max_jump}px")

    turning_rad = bezier.get("totalTurningRad")
    if turning_rad is None or turning_rad <= 0.05:
        failures.append(f"pointer path too linear (turningRad={turning_rad})")

    linear_ratio = bezier.get("linearStepRatio")
    if linear_ratio is None or linear_ratio >= 0.90:
        failures.append(f"linearStepRatio too high or missing: {linear_ratio}")

    key_n = keystroke.get("n")
    key_std = keystroke.get("stdMs")
    if key_n is None or key_n < 5 or key_std is None or key_std < 5.0:
        failures.append(f"keystroke jitter below threshold: {keystroke}")

    return (len(failures) == 0, failures)


def read_json_body(handler: BaseHTTPRequestHandler) -> tuple[int, dict[str, Any] | str]:
    raw_len = handler.headers.get("Content-Length")
    if raw_len is None:
        return (400, "missing Content-Length header")
    try:
        length = int(raw_len)
    except ValueError:
        return (400, f"invalid Content-Length: {raw_len!r}")
    if length < 0:
        return (400, f"negative Content-Length: {length}")
    if length > MAX_BODY_BYTES:
        return (413, f"payload exceeds {MAX_BODY_BYTES} bytes limit")

    raw = handler.rfile.read(length)
    try:
        payload = json.loads(raw.decode("utf-8"))
    except Exception as exc:
        return (400, f"invalid json: {exc}")
    if not isinstance(payload, dict):
        return (400, "telemetry payload must be a JSON object")
    return (200, payload)


def make_handler(out_dir: Path, exit_on_first: bool, state: dict[str, Any]):
    base_resolved = out_dir.resolve()

    class CollectorHandler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            if self.path.split("?", 1)[0] in ("/", "/probe.html"):
                body = PROBE_PATH.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            self.send_error(404)

        def do_POST(self) -> None:  # noqa: N802
            if self.path.split("?", 1)[0] != "/telemetry":
                self.send_error(404)
                return

            status_code, body_or_err = read_json_body(self)
            if status_code != 200 or not isinstance(body_or_err, dict):
                self.send_error(status_code, str(body_or_err))
                return
            payload = body_or_err

            run_id = sanitize_run_id((payload.get("env") or {}).get("runId"))
            out_dir.mkdir(parents=True, exist_ok=True)
            out_file = (out_dir / f"{run_id}.json").resolve()
            if not out_file.is_relative_to(base_resolved):
                self.send_error(400, "invalid runId path")
                return
            out_file.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")

            ok, failures = evaluate_payload(payload)
            result = {"ok": ok, "runId": run_id, "savedTo": str(out_file), "failures": failures}
            print(json.dumps(result, ensure_ascii=False), flush=True)

            resp = json.dumps(result).encode("utf-8")
            self.send_response(200 if ok else 422)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(resp)))
            self.end_headers()
            self.wfile.write(resp)

            if exit_on_first:
                state["done"] = True
                state["ok"] = ok

        def log_message(self, fmt: str, *args: Any) -> None:
            sys.stderr.write(f"[collector] {self.address_string()} - {fmt % args}\n")

    return CollectorHandler


def main() -> int:
    parser = argparse.ArgumentParser(description="Wave 3 zero-CDP telemetry collector")
    parser.add_argument(
        "--host",
        default="127.0.0.1",
        help="Bind address (default: 127.0.0.1; pass Tailscale IP for cross-node tests)",
    )
    parser.add_argument("--port", type=int, default=18443, help="Bind port (default: 18443)")
    parser.add_argument(
        "--out-dir",
        default="/var/tmp/cgc-wave3",
        help="Directory to write telemetry JSON reports",
    )
    parser.add_argument(
        "--once",
        action="store_true",
        help="Exit after receiving the first telemetry report (exit 0 on pass, 1 on fail)",
    )
    args = parser.parse_args()

    state: dict[str, Any] = {"done": False, "ok": False}
    server = HTTPServer((args.host, args.port), make_handler(Path(args.out_dir), args.once, state))
    print(f"[collector] serving {PROBE_PATH.name} on http://{args.host}:{args.port}/probe.html", flush=True)

    try:
        while not state["done"]:
            server.handle_request()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()

    return 0 if (not args.once or state["ok"]) else 1


if __name__ == "__main__":
    raise SystemExit(main())
