import importlib.util
import unittest
from pathlib import Path

COLLECTOR_PATH = Path(__file__).resolve().parents[1] / "scripts" / "wave3" / "collector.py"
spec = importlib.util.spec_from_file_location("wave3_collector", COLLECTOR_PATH)
assert spec and spec.loader
collector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(collector)


def make_valid_payload(**overrides):
    base = {
        "env": {"runId": "run-01", "webdriver": False},
        "allEventsPresent": True,
        "allEventsTrusted": True,
        "counts": {},
        "bezier": {
            "n": 24,
            "monotonicTs": True,
            "maxJumpPx": 18.5,
            "totalTurningRad": 0.42,
            "linearStepRatio": 0.0,
        },
        "keystrokeTiming": {"n": 8, "meanMs": 85.0, "stdMs": 14.2},
    }
    base.update(overrides)
    return base


class CollectorTests(unittest.TestCase):
    def test_accepts_ideal_bezier_with_zero_linear_ratio_and_zero_jump(self):
        payload = make_valid_payload()
        payload["bezier"]["linearStepRatio"] = 0.0
        payload["bezier"]["maxJumpPx"] = 0.0
        ok, failures = collector.evaluate_payload(payload)
        self.assertTrue(ok, f"expected pass, got failures: {failures}")

    def test_rejects_webdriver_true_and_untrusted_events(self):
        payload = make_valid_payload(allEventsTrusted=False)
        payload["env"]["webdriver"] = True
        ok, failures = collector.evaluate_payload(payload)
        self.assertFalse(ok)
        self.assertTrue(any("webdriver" in f for f in failures))
        self.assertTrue(any("untrusted" in f for f in failures))

    def test_rejects_missing_bezier_metrics_and_high_linear_ratio(self):
        payload = make_valid_payload()
        payload["bezier"]["maxJumpPx"] = None
        payload["bezier"]["linearStepRatio"] = 0.95
        ok, failures = collector.evaluate_payload(payload)
        self.assertFalse(ok)
        self.assertTrue(any("maxJumpPx" in f or "pointer jump" in f for f in failures))
        self.assertTrue(any("linearStepRatio" in f for f in failures))

    def test_sanitize_run_id_blocks_path_traversal(self):
        self.assertEqual(collector.sanitize_run_id("run-01_ok"), "run-01_ok")
        self.assertEqual(collector.sanitize_run_id("../../etc/evil"), "unknown")
        self.assertEqual(collector.sanitize_run_id("a\\..\\b"), "unknown")
        self.assertEqual(collector.sanitize_run_id(""), "unknown")
        self.assertEqual(collector.sanitize_run_id("..."), "unknown")


if __name__ == "__main__":
    unittest.main()
