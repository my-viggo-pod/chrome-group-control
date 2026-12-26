#!/usr/bin/env python3
"""Unit tests for Wave 1 Headscale mesh config, policy linter, DERP, and node installer."""

from __future__ import annotations

import importlib.util
import pathlib
import unittest

import yaml

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
LINTER_PATH = REPO_ROOT / "scripts" / "lint-headscale-policy.py"


def _load_linter():
    spec = importlib.util.spec_from_file_location("lint_headscale_policy", LINTER_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load linter from {LINTER_PATH}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class TestHeadscalePolicyLinter(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.linter = _load_linter()

    def _base_policy(self) -> dict:
        return {
            "tagOwners": {
                "tag:controller": ["admin@"],
                "tag:chrome-node": ["admin@"],
                "tag:operator": ["admin@"],
                "tag:ops": ["admin@"],
            },
            "grants": [
                {
                    "src": ["tag:chrome-node"],
                    "dst": ["tag:controller"],
                    "ip": ["tcp:8443"],
                },
                {
                    "src": ["tag:operator"],
                    "dst": ["tag:controller"],
                    "ip": ["tcp:8080", "tcp:8443"],
                },
            ],
        }

    def test_hujson_strips_comments_and_trailing_commas_safely(self):
        sample = """
        {
          // line comment
          "note": "https://headscale.example.com/api", /* inline */
          "tagOwners": {
            "tag:controller": ["admin@",],
            "tag:chrome-node": ["admin@"],
            "tag:operator": ["admin@"],
            "tag:ops": ["admin@"],
          },
          "grants": [
            { "src": ["tag:chrome-node"], "dst": ["tag:controller"], "ip": ["tcp:8443"], },
            { "src": ["tag:operator"], "dst": ["tag:controller"], "ip": ["tcp:8080", "tcp:8443"], },
          ],
        }
        """
        parsed = self.linter.parse_hujson(sample)
        self.assertEqual(parsed["note"], "https://headscale.example.com/api")
        self.assertEqual(self.linter.validate_policy(parsed), [])

    def test_real_policy_file_passes(self):
        policy_path = REPO_ROOT / "deploy" / "headscale" / "policy.hujson"
        self.assertTrue(policy_path.is_file(), f"Missing real policy file: {policy_path}")
        self.assertEqual(self.linter.lint_file(policy_path), [])

    def test_negative_missing_grants_fails(self):
        policy = self._base_policy()
        del policy["grants"]
        errors = self.linter.validate_policy(policy)
        self.assertTrue(any("grants" in e for e in errors), errors)

    def test_negative_chrome_node_lateral_movement_fails(self):
        policy = self._base_policy()
        policy["grants"].append(
            {
                "src": ["tag:chrome-node"],
                "dst": ["tag:chrome-node"],
                "ip": ["tcp:8443"],
            }
        )
        errors = self.linter.validate_policy(policy)
        self.assertTrue(any("lateral movement" in e for e in errors), errors)

    def test_negative_operator_to_chrome_node_bypass_fails(self):
        policy = self._base_policy()
        policy["grants"].append(
            {
                "src": ["tag:operator"],
                "dst": ["tag:chrome-node"],
                "ip": ["tcp:8080"],
            }
        )
        errors = self.linter.validate_policy(policy)
        self.assertTrue(any("direct bypass" in e for e in errors), errors)

    def test_negative_wildcard_src_and_dst_fail(self):
        policy = self._base_policy()
        policy["grants"].append({"src": ["*"], "dst": ["tag:controller"], "ip": ["tcp:8443"]})
        policy["grants"].append({"src": ["tag:ops"], "dst": ["*"], "ip": ["tcp:22"]})
        errors = self.linter.validate_policy(policy)
        self.assertTrue(any("wildcard '*' in src" in e for e in errors), errors)
        self.assertTrue(any("wildcard '*' in dst" in e for e in errors), errors)

    def test_negative_wildcard_port_fails(self):
        policy = self._base_policy()
        policy["grants"][0]["ip"] = ["*"]
        errors = self.linter.validate_policy(policy)
        self.assertTrue(any("wildcard port" in e for e in errors), errors)


class TestWave1DeployConfigs(unittest.TestCase):
    def test_headscale_config_yaml(self):
        path = REPO_ROOT / "deploy" / "headscale" / "config.yaml"
        self.assertTrue(path.is_file(), f"Missing {path}")
        cfg = yaml.safe_load(path.read_text(encoding="utf-8"))
        self.assertEqual(str((cfg.get("database") or {}).get("type", "")).lower(), "sqlite")
        self.assertEqual((cfg.get("prefixes") or {}).get("v4"), "100.64.0.0/10")
        self.assertIs(((cfg.get("derp") or {}).get("server") or {}).get("enabled"), False)
        self.assertEqual((cfg.get("policy") or {}).get("mode"), "file")

    def test_headscale_docker_compose(self):
        path = REPO_ROOT / "deploy" / "headscale" / "docker-compose.yml"
        self.assertTrue(path.is_file(), f"Missing {path}")
        compose = yaml.safe_load(path.read_text(encoding="utf-8"))
        services = compose.get("services") or {}
        self.assertIn("headscale", services)
        self.assertIn("litestream", services)
        self.assertIn("v0.29.9", str(services["headscale"].get("image", "")))

    def test_headscale_derp_map(self):
        path = REPO_ROOT / "deploy" / "headscale" / "derp-map.yaml"
        self.assertTrue(path.is_file(), f"Missing {path}")
        derp = yaml.safe_load(path.read_text(encoding="utf-8"))
        self.assertTrue(derp.get("omitdefaultregions"))
        regions = derp.get("regions") or {}
        custom_ids = [int(k) for k in regions.keys() if 900 <= int(k) <= 999]
        self.assertGreaterEqual(len(custom_ids), 2)
        for rid in custom_ids:
            region = regions[rid] if rid in regions else regions[str(rid)]
            nodes = region.get("nodes") or []
            self.assertGreaterEqual(len(nodes), 1)
            for node in nodes:
                self.assertEqual(node.get("derpport"), 443)
                self.assertEqual(node.get("stunport"), 3478)

    def test_derper_fail_closed_configs(self):
        for rel in ("deploy/derper/docker-compose.yml", "deploy/derper/derper.service"):
            path = REPO_ROOT / rel
            self.assertTrue(path.is_file(), f"Missing {path}")
            text = path.read_text(encoding="utf-8")
            self.assertIn("-verify-client-url=", text)
            self.assertIn("-verify-client-url-fail-open=false", text)

    def test_node_installer_enroll_script(self):
        path = REPO_ROOT / "deploy" / "node-installer" / "enroll-tailscaled.sh"
        self.assertTrue(path.is_file(), f"Missing {path}")
        text = path.read_text(encoding="utf-8")
        self.assertIn("--force-reauth", text)
        self.assertIn("--advertise-tags=", text)
        self.assertIn("--accept-dns=false", text)
        self.assertIn("--auth-key=file:", text)


if __name__ == "__main__":
    unittest.main()
