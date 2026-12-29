import io
import json
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from zipfile import ZipFile
from urllib.parse import urlencode

from research_desk.__main__ import Desk


class DeskTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.server = Desk(0, self.temp.name)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        def stop():
            self.server.shutdown()
            self.server.server_close()
            self.thread.join()
        self.addCleanup(stop)

    def request(self, path, body=None, **headers):
        connection = HTTPConnection(*self.server.server_address, timeout=15)
        request_headers = {"Origin": self.server.origin, "X-Desk": "1"} | headers
        try:
            connection.request("POST" if body is not None else "GET", path, body, request_headers)
            response = connection.getresponse()
            return response.status, response.read(), dict(response.headers)
        finally:
            connection.close()

    def test_blank_catalogue_and_host_origin_protection(self):
        status, raw, _ = self.request("/api/state")
        self.assertEqual(status, 200)
        self.assertEqual(set(json.loads(raw)["projects"]), {"main"})
        self.assertEqual(self.request("/api/state", Host="example.invalid")[0], 403)
        self.assertEqual(self.request("/api/save", b"{}", Origin="null")[0], 403)
        self.assertEqual(self.request("/api/save", b"{}")[0], 400)
        self.assertEqual(self.request("/api/private", b"{}", **{"X-Desk-Remote": "1"})[0], 403)
        self.assertEqual(self.request("/api/private", b"{}")[0], 403)

    def test_http_upload_download_project_scope_and_delete(self):
        query = urlencode({"project": "main", "group": "论文", "filename": "note.md"})
        status, row, _ = self.request("/api/library/upload?" + query, b"# note")
        self.assertEqual(status, 200, row)
        row = json.loads(row)
        status, raw, headers = self.request(f"/asset/{row['id']}?project=main&download=1")
        self.assertEqual((status, raw), (200, b"# note"))
        self.assertIn("attachment", headers["Content-Disposition"])
        state = json.loads(self.request("/api/state")[1])
        state["projects"]["p12345678"] = state["projects"]["main"] | {"title": "另一个项目"}
        self.assertEqual(self.request("/api/save", json.dumps(state).encode())[0], 200)
        self.assertEqual(self.request(f"/asset/{row['id']}?project=p12345678")[0], 404)
        status, _, _ = self.request("/api/library/delete", json.dumps({"project": "main", "id": row["id"]}).encode())
        self.assertEqual(status, 200)
        self.assertEqual(self.request(f"/asset/{row['id']}?project=main")[0], 404)

    def test_remote_catalogue_hides_local_paths_and_admin_routes(self):
        status, raw, _ = self.request("/api/library", **{"X-Desk-Remote": "1"})
        data = json.loads(raw)
        self.assertEqual(status, 200)
        self.assertTrue(data["remote"])
        self.assertFalse(data["storage"] or data["isolation"] or data["private"])
        for route in ("private", "backup", "preview", "exit", "suggest", "folder"):
            self.assertEqual(self.request("/api/" + route, b"{}", **{"X-Desk-Remote": "1"})[0], 403, route)

    def test_backup_round_trip_and_preflight_export_http(self):
        state = json.loads(self.request("/api/state")[1])
        state["projects"]["main"]["draft"]["1"] = "正文[@Reference]"
        state["projects"]["main"]["references"]["Reference"] = {"title": "Title", "link": "", "status": "已核对全文", "date": "", "note": "", "topic": ""}
        self.assertEqual(self.request("/api/save", json.dumps(state).encode())[0], 200)
        query = urlencode({"project": "main", "group": "实验", "filename": "data.csv"})
        self.assertEqual(self.request("/api/library/upload?" + query, b"a,b\n1,2")[0], 200)
        status, raw, _ = self.request("/api/backup", b"{}")
        self.assertEqual(status, 200)
        with ZipFile(io.BytesIO(raw)) as archive:
            self.assertIn("workspace.json", archive.namelist())
        status, receipt, _ = self.request("/api/preview", raw)
        receipt = json.loads(receipt)
        self.assertEqual(status, 200)
        status, restored, _ = self.request(f"/api/restore?confirm=yes&rev={receipt['revision']}&digest={receipt['sha256']}", raw)
        self.assertEqual(status, 200, restored)
        status, report, _ = self.request("/api/preflight", json.dumps({"project": "main", "text": "正文"}).encode())
        self.assertEqual(status, 200)
        self.assertIn("report", json.loads(report))


if __name__ == "__main__":
    unittest.main()
