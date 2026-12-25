import importlib.util
import tempfile
import unittest
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve().parent.parent / "scripts" / "verify-hygiene.py"
SPEC = importlib.util.spec_from_file_location("verify_hygiene", SCRIPT_PATH)
assert SPEC is not None and SPEC.loader is not None
verify_hygiene = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(verify_hygiene)


class VerifyHygieneTests(unittest.TestCase):
    def test_tailscale_cidr_does_not_mask_private_ip_on_same_line(self) -> None:
        rel = Path("deploy/linux-node/setup-node.sh")
        allowed = verify_hygiene.scan_line(
            rel, 1, "glass config allow-from 100.64.0.0/10", check_cdp=True
        )
        self.assertEqual(allowed, [])

        bypass_attempt = verify_hygiene.scan_line(
            rel, 2, "node=100.88.12.34 # allow 100.64.0.0/10", check_cdp=True
        )
        self.assertEqual(len(bypass_attempt), 1)
        self.assertIn("[TAILSCALE_IP]", bypass_attempt[0])

    def test_scans_extensionless_and_secret_files_while_skipping_binaries(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cfg = root / "config"
            cfg.mkdir()
            secret_file = cfg / "id_rsa"
            secret_file.write_text("-----BEGIN OPENSSH PRIVATE KEY-----\n", encoding="utf-8")
            binary_file = cfg / "blob.bin"
            binary_file.write_bytes(b"\x00\x01\x02-----BEGIN OPENSSH PRIVATE KEY-----\x00")

            scanned = verify_hygiene.iter_text_files(root, ["config"])
            self.assertEqual(scanned, [secret_file])

            errors = verify_hygiene.scan_line(
                Path("config/id_rsa"), 1, secret_file.read_text(encoding="utf-8"), check_cdp=True
            )
            self.assertEqual(len(errors), 1)
            self.assertIn("[SECRET]", errors[0])

    def test_self_file_only_exempts_marked_pattern_lines(self) -> None:
        self_rel = Path("scripts/verify-hygiene.py")
        exempt = verify_hygiene.scan_line(
            self_rel, 10, 'r"--remote-debugging-port"  # hygiene: ignore-pattern', check_cdp=True
        )
        self.assertEqual(exempt, [])

        leaked_ip = verify_hygiene.scan_line(
            self_rel, 99, 'LEAKED_NODE = "100.77.88.99"', check_cdp=True
        )
        self.assertEqual(len(leaked_ip), 1)
        self.assertIn("[TAILSCALE_IP]", leaked_ip[0])

    def test_require_dist_raises_when_dist_missing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaises(FileNotFoundError):
                verify_hygiene.iter_text_files(root, ["dist"], require_dist=True)


if __name__ == "__main__":
    unittest.main()
