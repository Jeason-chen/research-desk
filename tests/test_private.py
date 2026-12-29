import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from research_desk.private import PrivateAccess


class PrivateAccessTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.access = PrivateAccess(Path(self.temp.name))

    def test_no_auto_approval_device_limit_and_revocation(self):
        access = self.access
        self.assertEqual(access.snapshot()["Phase"], "Off")
        self.assertFalse(access.snapshot()["Installed"])
        with self.assertRaises(ValueError):
            access.change({"action": "enable"})
        access.program.touch()
        with patch.object(access, "resume") as resume:
            config = access.change({"action": "enable"})
            self.assertEqual(config["Allowed"], {})
            resume.assert_called_once()
        access.process = Mock()
        access.process.poll.return_value = None
        access.status = {"Devices": {str(i): "device" for i in range(6)}, "Phase": "Running"}
        with self.assertRaises(ValueError):
            access.change({"action": "allow", "device": "unknown"})
        for index in range(5):
            access.change({"action": "allow", "device": str(index)})
        with self.assertRaises(ValueError):
            access.change({"action": "allow", "device": "5"})
        access.change({"action": "revoke", "device": "0"})
        access.change({"action": "allow", "device": "5"})
        child = access.process
        self.assertEqual(access.change({"action": "disable"})["Phase"], "Off")
        child.stdin.close.assert_called_once()
        self.assertEqual(len(access.policy()["Allowed"]), 5)

    def test_missing_program_or_invalid_policy_never_starts(self):
        access = self.access
        access.file.write_text('{"Enabled":true,"Allowed":{}}', encoding="utf-8")
        with patch("research_desk.private.subprocess.Popen") as launch:
            access.resume()
            access.program.touch()
            for invalid in ("[]", "{}", '{"Enabled":"yes","Allowed":{}}', '{"Enabled":true,"Allowed":{"d":1}}'):
                access.file.write_text(invalid, encoding="utf-8")
                with self.assertRaises(ValueError):
                    access.resume()
            launch.assert_not_called()


if __name__ == "__main__":
    unittest.main()
