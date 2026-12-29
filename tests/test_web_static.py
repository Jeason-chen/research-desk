import re
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "research_desk" / "web"


class WebStaticTests(unittest.TestCase):
    def test_all_javascript_imports_resolve(self):
        for source in WEB.glob("*.js"):
            for target in re.findall(r"from\s+['\"](\./[^'\"]+)['\"]|import\s+['\"](\./[^'\"]+)['\"]", source.read_text(encoding="utf-8")):
                relative = target[0] or target[1]
                self.assertTrue((source.parent / relative).is_file(), f"{source.name}: {relative}")

    def test_application_is_self_contained_and_has_no_legacy_remote_endpoint(self):
        html = (WEB / "index.html").read_text(encoding="utf-8")
        self.assertNotRegex(html, r"(?:src|href)=[\"']https?://")
        self.assertIn("我的科研台", html)
        for source in WEB.glob("*.js"):
            self.assertNotIn("data-hosted", source.read_text(encoding="utf-8"))

    def test_node_syntax_when_available(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("Node.js is optional for source syntax checks")
        for source in WEB.glob("*.js"):
            subprocess.run([node, "--check", str(source)], check=True, capture_output=True)

    def test_reference_key_pattern_escapes_literal_hyphen(self):
        source = (WEB / "materials.js").read_text(encoding="utf-8")
        self.assertNotIn('pattern="[A-Za-z][A-Za-z0-9_-]*"', source)
        self.assertIn('pattern="[A-Za-z][A-Za-z0-9_\\\\-]*"', source)


if __name__ == "__main__":
    unittest.main()
