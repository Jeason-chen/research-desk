import base64
import io
import unittest
from hashlib import sha256
from zipfile import ZipFile

from research_desk.publication import audit, package
from research_desk.workspace import project

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")


class PublicationTests(unittest.TestCase):
    def test_preflight_reports_internal_codes_claims_and_unverified_references(self):
        item = project()
        item["references"]["Author2026"] = {"title": "Title", "link": "", "status": "已核对摘要", "date": "", "note": "", "topic": ""}
        result = audit("v36\n全球首创\n[@Author2026]\n[@Missing]", item)
        self.assertEqual(len(result["warnings"]), 4)
        self.assertIn("审阅核对表", result["report"])

    def test_export_contains_word_latex_figures_tables_bibliography_and_hashes(self):
        item = project("测试论文")
        item["references"]["Author2026"] = {"title": "Title", "link": "https://example.test", "status": "已核对全文", "date": "2026-01-02", "note": "Checked", "topic": "Method"}
        text = "# 测试论文\n\n正文[@Author2026]。\n\n![示意图](figure.png)\n\n|列甲|列乙|\n|---|---|\n|1|2|"
        raw = package(text, item, {"figure.png": PNG})
        with ZipFile(io.BytesIO(raw)) as archive:
            names = set(archive.namelist())
            self.assertTrue({"main.docx", "main.tex", "references.bib", "figures/figure.png", "tables/table-1.tex", "PREFLIGHT_REPORT.md", "SHA256SUMS.txt", "export.json"} <= names)
            self.assertTrue(archive.read("main.docx").startswith(b"PK"))
            for line in archive.read("SHA256SUMS.txt").decode().splitlines():
                digest, name = line.split("  ", 1)
                self.assertEqual(sha256(archive.read(name)).hexdigest(), digest)
        with self.assertRaises(ValueError):
            package("![缺失](missing.png)", item, {})


if __name__ == "__main__":
    unittest.main()
