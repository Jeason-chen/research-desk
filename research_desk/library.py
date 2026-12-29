"""Project-scoped imported documents. The API never accepts a source file path."""

import json
import os
import re
import shutil
import tempfile
import uuid
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from threading import RLock

from .state import PROJECT_ID
from .workspace import payload

GROUPS = ("计划", "参考文献", "论文", "实验", "汇报", "其他")
EXTENSIONS = {".md", ".txt", ".pdf", ".docx", ".pptx", ".png", ".jpg", ".jpeg", ".svg", ".csv", ".bib", ".tex"}
MAX_FILE = 16 << 20
MAX_FILES = 500
FIELDS = {"id", "filename", "title", "group", "ext", "size", "sha256", "created"}


def safe_project(value):
    if not isinstance(value, str) or not PROJECT_ID.fullmatch(value):
        raise ValueError("项目编号无效")
    return value


def valid_record(row):
    return (
        isinstance(row, dict)
        and row.keys() == FIELDS
        and all(isinstance(row[key], str) for key in FIELDS - {"size"})
        and type(row["size"]) is int
        and 0 <= row["size"] <= MAX_FILE
        and re.fullmatch(r"[a-f0-9]{32}", row["id"])
        and re.fullmatch(r"[a-f0-9]{64}", row["sha256"])
        and "." + row["ext"] in EXTENSIONS
        and row["group"] in GROUPS
        and row["filename"]
        and len(row["filename"]) <= 180
        and not any(ord(c) < 32 for c in row["filename"])
        and row["title"]
        and len(row["title"]) <= 180
        and row["created"]
    )


class Library:
    def __init__(self, root):
        self.root = Path(root)
        self.lock = RLock()
        self._old = None
        self._staged = None

    def _folder(self, project):
        return self.root / safe_project(project)

    def _index_file(self, project):
        return self._folder(project) / "index.json"

    def _read_index(self, project):
        file = self._index_file(project)
        if not file.exists():
            return []
        rows = json.loads(file.read_bytes())
        if not isinstance(rows, list) or len(rows) > MAX_FILES or not all(valid_record(row) for row in rows):
            raise ValueError("资料索引格式无效")
        ids = [row["id"] for row in rows]
        if len(ids) != len(set(ids)):
            raise ValueError("资料索引包含重复编号")
        return rows

    def _write_index(self, project, rows):
        folder = self._folder(project)
        folder.mkdir(parents=True, exist_ok=True)
        temp = folder / ".index.tmp"
        temp.write_bytes(payload(rows))
        os.replace(temp, folder / "index.json")

    def catalogue(self):
        result = {}
        if not self.root.exists():
            return result
        for folder in self.root.iterdir():
            if folder.is_symlink() or not folder.is_dir() or not PROJECT_ID.fullmatch(folder.name):
                continue
            result[folder.name] = sorted(self._read_index(folder.name), key=lambda row: row["created"], reverse=True)
        return result

    def upload(self, project, filename, group, raw):
        filename = (filename or "").replace("\\", "/").split("/")[-1]
        ext = Path(filename).suffix.lower()
        if (
            not filename
            or filename != (filename or "").strip()
            or len(filename) > 180
            or any(ord(c) < 32 for c in filename)
            or ext not in EXTENSIONS
            or group not in GROUPS
        ):
            raise ValueError("文件名称、类型或资料分类不受支持")
        if not 0 < len(raw) <= MAX_FILE:
            raise ValueError("单个文件须为 1 字节至 16 MiB")
        with self.lock:
            rows = self._read_index(project)
            if len(rows) >= MAX_FILES:
                raise ValueError("每个项目最多导入 500 个文件")
            if any(row["filename"].casefold() == filename.casefold() for row in rows):
                raise ValueError("当前项目已存在同名文件，请先重命名")
            row = {
                "id": uuid.uuid4().hex,
                "filename": filename,
                "title": filename,
                "group": group,
                "ext": ext.lstrip("."),
                "size": len(raw),
                "sha256": sha256(raw).hexdigest(),
                "created": datetime.now(timezone.utc).isoformat(),
            }
            folder = self._folder(project)
            folder.mkdir(parents=True, exist_ok=True)
            target = folder / (row["id"] + ext)
            if target.exists() or target.is_symlink():
                raise ValueError("资料编号冲突，请重试")
            try:
                target.write_bytes(raw)
                self._write_index(project, [row, *rows])
            except Exception:
                target.unlink(missing_ok=True)
                raise
            return row

    def get(self, project, asset_id):
        row = next((item for item in self._read_index(project) if item["id"] == asset_id), None)
        if row is None:
            raise FileNotFoundError(asset_id)
        path = self._folder(project) / (row["id"] + "." + row["ext"])
        if path.is_symlink() or not path.is_file():
            raise FileNotFoundError(asset_id)
        raw = path.read_bytes()
        if len(raw) != row["size"] or sha256(raw).hexdigest() != row["sha256"]:
            raise ValueError("资料内容与登记散列不一致")
        return row, raw

    def remove(self, project, asset_id):
        with self.lock:
            rows = self._read_index(project)
            row, raw = self.get(project, asset_id)
            path = self._folder(project) / (row["id"] + "." + row["ext"])
            self._write_index(project, [item for item in rows if item["id"] != asset_id])
            path.unlink(missing_ok=True)
            return row

    def export_assets(self, project):
        result = {}
        for row in self._read_index(project):
            _, raw = self.get(project, row["id"])
            result[row["filename"]] = raw
        return result

    def archive_files(self):
        files = {}
        for project, rows in self.catalogue().items():
            prefix = f"library/{project}/"
            files[prefix + "index.json"] = payload(rows)
            for row in rows:
                _, raw = self.get(project, row["id"])
                files[prefix + row["id"] + "." + row["ext"]] = raw
        return files

    def check_archive(self, assets, data):
        indices = {}
        for name, raw in assets.items():
            parts = name.split("/")
            if len(parts) != 3 or parts[0] != "library" or parts[1] not in data["projects"]:
                raise ValueError("备份包含未知资料路径")
            safe_project(parts[1])
            if parts[2] == "index.json":
                rows = json.loads(raw)
                if not isinstance(rows, list) or len(rows) > MAX_FILES or not all(valid_record(row) for row in rows):
                    raise ValueError("备份资料索引无效")
                indices[parts[1]] = rows
        expected = set()
        for project, rows in indices.items():
            if len({row["id"] for row in rows}) != len(rows):
                raise ValueError("备份资料编号重复")
            for row in rows:
                name = f"library/{project}/{row['id']}.{row['ext']}"
                raw = assets.get(name)
                if raw is None or len(raw) != row["size"] or sha256(raw).hexdigest() != row["sha256"]:
                    raise ValueError("备份资料散列不匹配")
                expected.add(name)
        actual = {name for name in assets if not name.endswith("/index.json")}
        if actual != expected:
            raise ValueError("备份资料清单不完整")

    def stage(self, assets):
        self.root.parent.mkdir(parents=True, exist_ok=True)
        staged = Path(tempfile.mkdtemp(prefix=".library-stage-", dir=self.root.parent))
        self._staged = staged
        for name, raw in assets.items():
            target = staged.joinpath(*name.split("/")[1:])
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(raw)
        return staged

    def replace(self, staged):
        if staged != self._staged or staged.parent != self.root.parent:
            raise ValueError("资料恢复目录无效")
        old = self.root.parent / (".library-previous-" + uuid.uuid4().hex)
        self._old = old
        if self.root.exists():
            os.replace(self.root, old)
        try:
            os.replace(staged, self.root)
        except Exception:
            if old.exists() and not self.root.exists():
                os.replace(old, self.root)
            raise

    def rollback(self):
        if self._old is None or not self._old.exists():
            return
        failed = self.root.parent / (".library-failed-" + uuid.uuid4().hex)
        if self.root.exists():
            os.replace(self.root, failed)
        os.replace(self._old, self.root)
        self._old = failed

    def cleanup(self):
        for path in (self._old, self._staged):
            if path and path.exists() and path.parent == self.root.parent and path.name.startswith(".library-"):
                shutil.rmtree(path)
        self._old = self._staged = None
