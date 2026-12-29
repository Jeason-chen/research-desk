"""Run the local Research Desk on loopback: python -m research_desk"""

import argparse
import json
import mimetypes
import os
import shutil
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit
from urllib.request import ProxyHandler, build_opener

from . import assistant, publication, workspace
from .library import EXTENSIONS, GROUPS, MAX_FILE, Library
from .private import PrivateAccess
from .state import Conflict, Store, data_dir

WEB = Path(__file__).parent / "web"
MARK = "Research Desk 0.1"
DEFAULT_PORT = 8765
TYPES = {".js": "text/javascript", ".css": "text/css", ".md": "text/markdown", ".svg": "image/svg+xml", ".csv": "text/csv"}
REMOTE_POST = {"/api/save", "/api/suggest-local", "/api/library/upload", "/api/library/delete", "/api/preflight", "/api/export"}


class Desk(ThreadingHTTPServer):
    request_queue_size = 64
    allow_reuse_address = os.name != "nt"

    def __init__(self, port=DEFAULT_PORT, base=None):
        super().__init__(("127.0.0.1", port), Handler)
        self.origin = f"http://127.0.0.1:{self.server_port}"
        root = Path(base) if base is not None else data_dir()
        self.store = Store(root)
        self.library = Library(root / "library")
        self.private = PrivateAccess(root / "private")
        self.files = {"/" + path.name: path for path in WEB.iterdir() if path.is_file()}
        self.files["/"] = WEB / "index.html"


class Handler(BaseHTTPRequestHandler):
    timeout = 20

    def log_message(self, *args):
        pass

    def headers_for(self, mime, length, status=200, download=""):
        self.send_response(status)
        self.send_header("Content-Type", mime + ("; charset=utf-8" if mime.startswith("text/") else ""))
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
            "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        )
        if download:
            self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + quote(download))
        self.end_headers()

    def send_data(self, obj, status=200):
        raw = json.dumps(obj, ensure_ascii=False, allow_nan=False).encode()
        self.headers_for("application/json", len(raw), status)
        self.wfile.write(raw)

    def send_bytes(self, raw, mime, filename):
        self.headers_for(mime, len(raw), download=filename)
        self.wfile.write(raw)

    def allowed(self):
        return self.headers.get("Host") == self.server.origin[7:] and self.headers.get("Sec-Fetch-Site", "none") in {"same-origin", "none"}

    def remote(self):
        return self.headers.get("X-Desk-Remote") == "1"

    def do_GET(self):
        launch = (
            self.path == "/"
            and self.headers.get("Host") == self.server.origin[7:]
            and self.headers.get("Sec-Fetch-Mode") == "navigate"
            and self.headers.get("Sec-Fetch-Dest") == "document"
        )
        if not self.allowed() and not launch:
            return self.send_data({"error": "只接受本机访问"}, 403)
        app = self.server
        url = urlsplit(self.path)
        path = url.path
        if path == "/ping":
            return self.send_data({"app": MARK})
        if path == "/api/library":
            remote = self.remote()
            return self.send_data({
                "projects": app.library.catalogue(),
                "groups": GROUPS,
                "extensions": sorted(EXTENSIONS),
                "maxFile": MAX_FILE,
                "remote": remote,
                "private": app.server_port == DEFAULT_PORT and not remote,
                "storage": "" if remote else str(app.store.file),
                "isolation": {} if remote else workspace.storage(app.store),
                "review": workspace.REVIEW,
            })
        if path == "/api/state":
            try:
                return self.send_data(app.store.read())
            except (ValueError, OSError):
                return self.send_data({"error": "本地记录读取失败，请检查 workspace.json 和历史快照。"}, 500)
        if path == "/api/backups":
            if self.remote():
                return self.send_data({"error": "仅主机可查看备份"}, 403)
            return self.send_data([{"name": p.name, "time": p.stat().st_mtime} for p in app.store.backups()])
        if path.startswith("/asset/"):
            project = parse_qs(url.query).get("project", [""])[0]
            try:
                row, raw = app.library.get(project, path.rsplit("/", 1)[-1])
            except (FileNotFoundError, ValueError):
                return self.send_data({"error": "当前项目中未找到此资料"}, 404)
            mime = mimetypes.guess_type(row["filename"])[0] or "application/octet-stream"
            return self.send_bytes(raw, mime, row["filename"] if "download" in parse_qs(url.query) else "")
        file = app.files.get(path)
        if path.startswith("/backup/"):
            if self.remote():
                return self.send_data({"error": "仅主机可下载备份"}, 403)
            file = next((p for p in app.store.backups() if p.name == path.rsplit("/", 1)[-1]), None)
        if not file or not file.is_file() or file.is_symlink():
            return self.send_data({"error": "当前工作区缺少此文件。"}, 404)
        with file.open("rb") as source:
            self.headers_for(TYPES.get(file.suffix, mimetypes.guess_type(file.name)[0] or "application/octet-stream"), file.stat().st_size)
            try:
                shutil.copyfileobj(source, self.wfile)
            except (ConnectionResetError, BrokenPipeError):
                pass

    def do_POST(self):
        app = self.server
        if not self.allowed() or self.headers.get("Origin") != app.origin or self.headers.get("X-Desk") != "1":
            return self.send_data({"error": "请求来源不匹配"}, 403)
        try:
            size = int(self.headers.get("Content-Length", "-1"))
            url = urlsplit(self.path)
            args = parse_qs(url.query)
            limit = 128 if url.path in ("/api/preview", "/api/restore") else 48
            if not 0 <= size <= limit << 20:
                return self.send_data({"error": f"单次数据限 {limit} MiB"}, 413)
            if url.path == "/api/library/upload" and size > MAX_FILE:
                return self.send_data({"error": "单个文件限 16 MiB"}, 413)
            if url.path in ("/api/suggest", "/api/suggest-local") and size > 160000:
                return self.send_data({"error": "请缩短选文"}, 413)
            raw = self.rfile.read(size)
            if self.remote() and url.path not in REMOTE_POST:
                return self.send_data({"error": "此操作仅限主机"}, 403)
            if url.path == "/api/private":
                if app.server_port != DEFAULT_PORT or self.remote():
                    return self.send_data({"error": "仅允许主机管理设备"}, 403)
                request = json.loads(raw)
                return self.send_data(app.private.change(request) if request else app.private.snapshot())
            if url.path in ("/api/suggest", "/api/suggest-local"):
                return self.send_data(assistant.propose(json.loads(raw), local=url.path == "/api/suggest-local"))
            if url.path == "/api/library/upload":
                project = args.get("project", [""])[0]
                if project not in app.store.read()["projects"]:
                    raise ValueError("项目不存在，请刷新后重试")
                row = app.library.upload(project, args.get("filename", [""])[0], args.get("group", [""])[0], raw)
                return self.send_data(row)
            if url.path == "/api/library/delete":
                request = json.loads(raw)
                if request.get("project") not in app.store.read()["projects"]:
                    raise ValueError("项目不存在")
                return self.send_data(app.library.remove(request["project"], request.get("id", "")))
            if url.path in ("/api/preflight", "/api/export"):
                request = json.loads(raw)
                project = app.store.read()["projects"][request["project"]]
                text = request["text"]
                if not isinstance(text, str) or len(text) > 20_000_000:
                    raise ValueError("正文为空或过长")
                if url.path == "/api/preflight":
                    return self.send_data(publication.audit(text, project))
                data = publication.package(text, project, app.library.export_assets(request["project"]))
                return self.send_bytes(data, "application/zip", "research-manuscript.zip")
            if url.path == "/api/backup":
                return self.send_bytes(workspace.backup(app.store, app.library), "application/zip", "research-desk-backup.zip")
            if url.path == "/api/preview":
                return self.send_data(workspace.preview(app.store, raw, app.library))
            if url.path == "/api/restore":
                if args.get("confirm") != ["yes"]:
                    raise ValueError("需要先预览并确认")
                return self.send_data(workspace.restore(app.store, raw, args["digest"][0], int(args["rev"][0]), app.library))
            if url.path == "/api/save":
                return self.send_data(app.store.save(json.loads(raw)))
            if url.path == "/api/folder":
                app.library.root.mkdir(parents=True, exist_ok=True)
                if os.name == "nt":
                    os.startfile(app.library.root, "explore")
                return self.send_data({"opened": os.name == "nt"})
            if url.path == "/api/exit":
                self.send_data({"ok": True})
                threading.Thread(target=app.shutdown, daemon=True).start()
                return
        except (TypeError, AttributeError, KeyError, IndexError):
            return self.send_data({"error": "请求字段不完整，请核对输入"}, 400)
        except Conflict:
            return self.send_data({"error": "其他页面已保存新版本。请复制当前编辑内容后刷新页面。"}, 409)
        except (UnicodeError, json.JSONDecodeError):
            return self.send_data({"error": "文件内容无效，请检查 UTF-8 编码和格式。"}, 400)
        except ValueError as exc:
            return self.send_data({"error": str(exc)}, 400)
        except OSError:
            return self.send_data({"error": "无法读写本地文件，请检查权限与磁盘空间。"}, 500)
        return self.send_data({"error": "无此操作"}, 404)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=int(os.environ.get("RESEARCH_DESK_PORT", DEFAULT_PORT)))
    parser.add_argument("--open", action="store_true", help="Open the desk in the default browser")
    args = parser.parse_args()
    url = f"http://127.0.0.1:{args.port}"
    try:
        desk = Desk(args.port)
    except OSError:
        with build_opener(ProxyHandler({})).open(url + "/ping", timeout=2) as response:
            if json.load(response).get("app") != MARK:
                raise
        if args.open:
            webbrowser.open(url)
        return
    with desk:
        if desk.server_port == DEFAULT_PORT:
            try:
                desk.private.resume()
            except (OSError, ValueError):
                pass
        print(desk.origin, flush=True)
        if args.open:
            webbrowser.open(desk.origin)
        try:
            desk.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            desk.private.stop()


if __name__ == "__main__":
    main()
