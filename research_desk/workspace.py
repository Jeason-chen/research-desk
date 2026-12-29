"""Project records and versioned ZIP archives. Files stay outside the source tree."""

import io
import json
import re
from datetime import date
from hashlib import sha256
from pathlib import Path
from zipfile import BadZipFile, ZipFile

REVIEW = ("问题与方法", "数据分区", "结果口径", "误差与统计", "机理与外推", "结论强度")
STATUS = ("仅记录题录", "已核对摘要", "已核对全文", "BibTeX 已确认")
ARCHIVE_LIMIT = 128 << 20


def project(title="我的第一个研究项目"):
    return {
        "title": title,
        "question": "",
        "stage": "研究设计",
        "tasks": [],
        "notes": [],
        "draft": {},
        "references": {},
        "review": {},
    }


def check_project(obj, require):
    refs, review = obj["references"], obj["review"]
    require(isinstance(refs, dict) and len(refs) <= 10000)
    for key, row in refs.items():
        require(re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]{0,59}", key))
        require(key not in ("constructor", "prototype") and isinstance(row, dict))
        require(row.keys() == {"title", "link", "status", "date", "note", "topic"})
        require(all(isinstance(value, str) for value in row.values()))
        require(row["title"].strip() and len(row["title"]) <= 2000 and row["status"] in STATUS)
        require(len(row["link"]) <= 2000 and len(row["note"]) <= 10000 and len(row["topic"]) <= 200)
        require(not row["date"] or date.fromisoformat(row["date"]))
    require(isinstance(review, dict) and len(review) <= len(REVIEW))
    for key, row in review.items():
        require(key in REVIEW and isinstance(row, dict) and row.keys() == {"done", "note"})
        require(type(row["done"]) is bool and isinstance(row["note"], str) and len(row["note"]) <= 5000)


def storage(store):
    base = store.file.parent.resolve()
    source = Path(__file__).resolve().parents[1]
    return {
        "outside": not base.is_relative_to(source),
        "root": str(base),
        "source": str(source),
    }


def payload(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def backup(store, library):
    files = {"workspace.json": payload(store.read())}
    files.update(library.archive_files())
    if sum(len(raw) for raw in files.values()) > ARCHIVE_LIMIT:
        raise ValueError("当前工作区超过 128 MiB 备份上限，请减少导入文件后再备份")
    manifest = {"schema": 3, "files": {name: sha256(raw).hexdigest() for name, raw in files.items()}}
    files["manifest.json"] = payload(manifest)
    result = io.BytesIO()
    with ZipFile(result, "w") as archive:
        for name, raw in files.items():
            archive.writestr(name, raw)
    return result.getvalue()


def parse(raw, library):
    from .state import validate

    try:
        with ZipFile(io.BytesIO(raw)) as archive:
            infos = archive.infolist()
            names = [info.filename for info in infos]
            if (
                len(raw) > ARCHIVE_LIMIT
                or len(names) != len(set(names))
                or sum(info.file_size for info in infos) > ARCHIVE_LIMIT
                or {"workspace.json", "manifest.json"} - set(names)
            ):
                raise ValueError("备份结构或大小异常")
            manifest = json.loads(archive.read("manifest.json"))
            if manifest.get("schema") != 3 or set(manifest.get("files", {})) != set(names) - {"manifest.json"}:
                raise ValueError("清单版本或目录不符")
            for name, digest in manifest["files"].items():
                if not re.fullmatch(r"[a-f0-9]{64}", digest) or sha256(archive.read(name)).hexdigest() != digest:
                    raise ValueError("备份 SHA-256 验证失败")
            data = validate(json.loads(archive.read("workspace.json")))
            assets = {name: archive.read(name) for name in names if name.startswith("library/")}
            library.check_archive(assets, data)
            return data, assets
    except (BadZipFile, RuntimeError, KeyError, TypeError, AttributeError, NotImplementedError) as exc:
        raise ValueError("无效的科研台备份") from exc


def entries(data, library_assets=None):
    result = {}
    for key, obj in data["projects"].items():
        result[key] = [obj[k] for k in ("title", "question", "stage")]
        if "milestones" in obj:
            result[key, "milestones"] = obj["milestones"]
        for field in ("notes", "tasks", "draft", "references", "review"):
            rows = obj[field]
            if isinstance(rows, list):
                rows = {row["id"]: row for row in rows}
            result.update({(key, field, k): v for k, v in rows.items()})
    for name, raw in (library_assets or {}).items():
        result["file", name] = sha256(raw).hexdigest()
    return result


def preview(store, raw, library):
    current = store.read()
    incoming, assets = parse(raw, library)
    before = entries(current, library.archive_files())
    after = entries(incoming, assets)
    return {
        "revision": current["revision"],
        "sha256": sha256(raw).hexdigest(),
        "added": len(after.keys() - before.keys()),
        "removed": len(before.keys() - after.keys()),
        "changed": sum(before[k] != after[k] for k in before.keys() & after.keys()),
        "files": sum(name.startswith("library/") and not name.endswith("/index.json") for name in assets),
    }


def restore(store, raw, digest, revision, library):
    if sha256(raw).hexdigest() != digest:
        raise ValueError("请先校验并确认同一份备份")
    data, assets = parse(raw, library)
    with store.lock:
        if store.read()["revision"] != revision:
            from .state import Conflict

            raise Conflict
        staged = library.stage(assets)
        try:
            library.replace(staged)
            try:
                return store.save(data | {"revision": revision})
            except Exception:
                library.rollback()
                raise
        finally:
            library.cleanup()
