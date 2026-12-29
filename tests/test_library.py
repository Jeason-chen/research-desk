import json
import shutil
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile

from research_desk import workspace
from research_desk.library import Library, MAX_FILE
from research_desk.state import Store


class LibraryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.library = Library(self.root / "library")

    def test_project_isolation_upload_download_and_hash(self):
        raw = "# 研究计划\n".encode()
        row = self.library.upload("main", "计划.md", "计划", raw)
        self.library.upload("p12345678", "其他.md", "其他", b"other")
        self.assertEqual(self.library.get("main", row["id"])[1], raw)
        self.assertEqual(row["sha256"], sha256(raw).hexdigest())
        with self.assertRaises(FileNotFoundError):
            self.library.get("p12345678", row["id"])
        self.assertEqual(self.library.catalogue()["main"][0]["group"], "计划")

    def test_rejects_unsupported_duplicate_empty_and_oversize_files(self):
        self.library.upload("main", "same.md", "论文", b"one")
        for name, group, raw in (
            ("same.md", "论文", b"two"),
            ("program.exe", "其他", b"no"),
            ("empty.md", "论文", b""),
            ("large.md", "论文", b"x" * (MAX_FILE + 1)),
        ):
            with self.assertRaises(ValueError):
                self.library.upload("main", name, group, raw)
        with self.assertRaises(ValueError):
            self.library.upload("bad id", "new.md", "论文", b"text")

    def test_tampered_asset_and_missing_project_are_not_served(self):
        row = self.library.upload("main", "note.md", "论文", b"original")
        path = self.root / "library" / "main" / "note.md"
        self.assertFalse(path.exists())
        stored = self.root / "library" / "main" / (row["id"] + ".md")
        stored.write_bytes(b"changed")
        with self.assertRaises(ValueError):
            self.library.get("main", row["id"])
        with self.assertRaises(ValueError):
            self.library.get("../main", row["id"])

    def test_complete_backup_restore_in_temporary_directory(self):
        store = Store(self.root / "workspace")
        data = store.read()
        data["projects"]["main"]["tasks"].append({"id": "task1", "title": "测试任务", "body": "正文", "category": "计划", "done": False, "due": ""})
        store.save(data)
        row = self.library.upload("main", "evidence.csv", "实验", b"a,b\n1,2\n")
        expected = self.library.archive_files()
        raw = workspace.backup(store, self.library)
        receipt = workspace.preview(store, raw, self.library)
        (store.file.parent / "workspace.json").unlink()
        shutil.rmtree(self.library.root)
        restored = workspace.restore(store, raw, receipt["sha256"], 0, self.library)
        self.assertEqual(restored["projects"]["main"]["tasks"][0]["title"], "测试任务")
        self.assertEqual(self.library.get("main", row["id"])[1], b"a,b\n1,2\n")
        self.assertEqual(self.library.archive_files(), expected)

    def test_archive_hash_or_unknown_path_blocks_restore(self):
        store = Store(self.root / "workspace")
        self.library.upload("main", "note.md", "论文", b"text")
        raw = bytearray(workspace.backup(store, self.library))
        raw[-20] ^= 1
        with self.assertRaises(ValueError):
            workspace.preview(store, bytes(raw), self.library)

    def test_backup_never_creates_an_archive_above_restore_limit(self):
        store = Store(self.root / "workspace")
        self.library.upload("main", "note.md", "论文", b"text")
        with unittest.mock.patch.object(workspace, "ARCHIVE_LIMIT", 10):
            with self.assertRaises(ValueError):
                workspace.backup(store, self.library)


if __name__ == "__main__":
    unittest.main()
import unittest.mock
