"""Validated, revision-checked local state with recoverable snapshots."""

import json
import os
import re
import tempfile
from datetime import date
from pathlib import Path
from threading import RLock

from . import workspace


def data_dir():
    configured = os.environ.get("RESEARCH_DESK_HOME")
    if configured:
        return Path(configured).expanduser().resolve()
    root = Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local" / "share")
    return root / "ResearchDesk" / "workspace"


CATEGORIES = ("论文", "实验", "资料", "组会", "计划", "查新", "其他")
PROJECT_ID = re.compile(r"main|p[a-f0-9-]{8,48}")


class Conflict(Exception):
    pass


def blank():
    return {"version": 3, "revision": 0, "projects": {"main": workspace.project()}}


def require(condition):
    if not condition:
        raise ValueError("科研台数据字段或类型无效")


def validate_project(project):
    require(isinstance(project, dict))
    require(project.keys() - {"milestones"} == set(workspace.project()))
    require(all(isinstance(project[k], str) for k in ("title", "question", "stage")))
    require(project["title"].strip() and len(project["title"]) <= 80)
    require(len(project["question"]) <= 1800 and len(project["stage"]) <= 30)
    workspace.check_project(project, require)
    if "milestones" in project:
        rows = project["milestones"]
        require(isinstance(rows, list) and 1 <= len(rows) <= 12)
        for row in rows:
            require(isinstance(row, dict) and row.keys() == {"name", "status", "note"})
            require(isinstance(row["name"], str) and row["name"].strip() and len(row["name"]) <= 36)
            require(row["status"] in ("done", "active", "waiting", "planned"))
            require(isinstance(row["note"], str) and len(row["note"]) <= 1200)
    ids = set()
    for kind in ("tasks", "notes"):
        require(isinstance(project[kind], list) and len(project[kind]) <= 10000)
        for row in project[kind]:
            keys = {"id", "title", "body", "category"} | ({"due", "done"} if kind == "tasks" else {"updated"})
            require(isinstance(row, dict) and row.keys() == keys)
            require(all(isinstance(value, str) for key, value in row.items() if key != "done"))
            require(re.fullmatch(r"[A-Za-z0-9_-]{1,80}", row["id"]) and row["id"] not in ids)
            ids.add(row["id"])
            require(row["title"].strip() and len(row["title"]) <= 240 and row["category"] in CATEGORIES)
            require(len(row["body"]) <= 2_000_000)
            if kind == "tasks":
                require(type(row["done"]) is bool)
                require(not row["due"] or date.fromisoformat(row["due"]))
            else:
                require(date.fromisoformat(row["updated"]))
    require(isinstance(project["draft"], dict) and len(project["draft"]) <= 9)
    for key, value in project["draft"].items():
        require(key in {str(i) for i in range(9)} and isinstance(value, str) and len(value) <= 2_000_000)
    return project


def validate(value):
    require(isinstance(value, dict) and value.keys() == {"version", "revision", "projects"})
    require(value["version"] == 3 and type(value["revision"]) is int and value["revision"] >= 0)
    require(isinstance(value["projects"], dict) and 1 <= len(value["projects"]) <= 500)
    for key, project in value["projects"].items():
        require(PROJECT_ID.fullmatch(key) and key not in ("constructor", "prototype"))
        validate_project(project)
    require(len(workspace.payload(value)) <= 48 << 20)
    return value


class Store:
    def __init__(self, base=None):
        self.file = Path(base) / "workspace.json" if base is not None else data_dir() / "workspace.json"
        self.lock = RLock()

    def read(self):
        return validate(json.loads(self.file.read_bytes())) if self.file.exists() else blank()

    def backups(self):
        return sorted(self.file.parent.glob("revision-*.json"), reverse=True)

    def save(self, obj):
        with self.lock:
            data = validate(obj)
            current = self.read()
            if current["revision"] != data["revision"]:
                raise Conflict
            base = self.file.parent
            base.mkdir(parents=True, exist_ok=True)
            if current != data:
                data["revision"] += 1
                snapshot = base / f"revision-{current['revision']:010d}.json"
                if not snapshot.exists():
                    snapshot.write_text(json.dumps(current, ensure_ascii=False), encoding="utf-8")
                with tempfile.NamedTemporaryFile(dir=base, delete=False, mode="w", encoding="utf-8") as tmp:
                    tmp.write(workspace.payload(data).decode("utf-8"))
                    tmp.flush()
                    os.fsync(tmp.fileno())
                os.replace(tmp.name, self.file)
                for old in self.backups()[30:]:
                    old.unlink(missing_ok=True)
            return data
