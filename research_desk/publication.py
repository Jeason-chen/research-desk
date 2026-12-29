"""Manuscript preflight and portable Word/LaTeX review packages."""

import io
import json
import re
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile

from .workspace import REVIEW, STATUS

PICTURE = re.compile(r"!\[([^\]]*)\]\(([A-Za-z0-9_.一-鿿 -]+\.(?:png|jpe?g))\)", re.I)
RULES = [
    (r"\bv\d+(?:\.\d+)*\b|GO\s*/\s*NO-GO", "内部版本或门禁代号建议改为方法名称与评价条件"),
    (r"全球首创|保证录用|完全证明|全域提升|已通过实机验证", "请核对证据范围并限定结论条件"),
    (r"TODO|TBD|待补充|待填写", "正文仍有待完成标记"),
]


def audit(text, project):
    warnings = []
    for number, line in enumerate(text.splitlines(), 1):
        for pattern, message in RULES:
            match = re.search(pattern, line, re.I)
            if match:
                warnings.append(f"第 {number} 行 · {match[0]} · {message}")
    refs = project["references"]
    for key in re.findall(r"\[@([A-Za-z][A-Za-z0-9_-]*)\]", text):
        if key not in refs:
            warnings.append(f"引用 {key} 尚未登记")
        elif refs[key]["status"] in STATUS[:2]:
            warnings.append(f"引用 {key} 当前为“{refs[key]['status']}”，请核对原文")
    lines = ["# 导出前终检", "", "## 自动提示", *["- " + item for item in warnings or ["未触发预置规则"]]]
    lines += ["", "## 审阅核对表"]
    lines += [
        f"- [{'x' if project['review'].get(key, {}).get('done') else ' '}] {key}　{project['review'].get(key, {}).get('note', '')}"
        for key in REVIEW
    ]
    return {"warnings": warnings, "report": "\n".join(lines)}


def blocks(text):
    lines = text.splitlines()
    index = 0
    while index < len(lines):
        line = lines[index].strip()
        index += 1
        if not line:
            continue
        if line.startswith("|"):
            table = [line.strip("|").split("|")]
            while index < len(lines) and lines[index].strip().startswith("|"):
                if not re.fullmatch(r"[|\s:-]+", lines[index]):
                    table.append(lines[index].strip().strip("|").split("|"))
                index += 1
            if len(table) > 1000 or max(map(len, table)) > 30:
                raise ValueError("请拆分过大的正文表格")
            yield "table", [[cell.strip() for cell in row] for row in table]
        elif match := PICTURE.fullmatch(line):
            yield "figure", match.groups()
        elif match := re.match(r"^(#+)\s+(.+)", line):
            yield min(4, len(match[1])), match[2]
        else:
            yield "p", re.sub(r"\*\*(.+?)\*\*|`(.+?)`", r"\1\2", line)


def word(parts, assets):
    try:
        from docx import Document
        from docx.oxml import OxmlElement
        from docx.oxml.ns import qn
        from docx.shared import Inches, Pt, RGBColor
    except ImportError as exc:
        raise ValueError("请安装项目依赖后导出 Word") from exc
    doc = Document()
    section = doc.sections[0]
    section.left_margin = section.right_margin = section.top_margin = section.bottom_margin = Inches(1)
    for name, size in (("Normal", 11), ("Title", 16), ("Heading 1", 15), ("Heading 2", 13), ("Heading 3", 12), ("Caption", 10)):
        style = doc.styles[name]
        style.font.name = "Times New Roman"
        style.font.size = Pt(size)
        style.font.color.rgb = RGBColor(0, 0, 0)
        style.element.get_or_add_rPr().rFonts.set(qn("w:eastAsia"), "宋体")
        style.paragraph_format.line_spacing = 1.25
        style.paragraph_format.space_after = Pt(6)
    table_number = 0
    for kind, value in parts:
        if isinstance(kind, int):
            doc.add_heading(value, level=max(0, kind - 1))
        elif kind == "figure":
            caption, filename = value
            if filename in assets:
                try:
                    doc.add_picture(io.BytesIO(assets[filename]), width=Inches(6.2))
                except Exception as exc:
                    raise ValueError(f"图片 {filename} 无法写入 Word") from exc
            doc.add_paragraph(caption, "Caption").alignment = 1
        elif kind == "table":
            table_number += 1
            doc.add_paragraph(f"表 {table_number}", "Caption")
            width = max(map(len, value))
            table = doc.add_table(rows=len(value), cols=width)
            table.style = "Table Grid"
            for i, row in enumerate(table.rows):
                if i == 0:
                    row._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))
                for j, cell in enumerate(row.cells):
                    run = cell.paragraphs[0].add_run(value[i][j] if j < len(value[i]) else "")
                    run.bold = i == 0
                    run.font.size = Pt(9)
        else:
            doc.add_paragraph(re.sub(r"\[@([A-Za-z][\w-]*)\]", r"[\1]", value))
    result = io.BytesIO()
    doc.save(result)
    return result.getvalue()


def tex(value):
    replacements = {"\\": r"\textbackslash{}", "&": r"\&", "%": r"\%", "$": r"\$", "#": r"\#", "_": r"\_", "{": r"\{", "}": r"\}", "~": r"\textasciitilde{}", "^": r"\textasciicircum{}"}
    return "".join(replacements.get(char, char) for char in value)


def latex(parts, files):
    output = [
        r"\documentclass[11pt]{ctexart}",
        r"\usepackage[margin=25mm]{geometry}",
        r"\usepackage{graphicx,booktabs,hyperref}",
        r"\begin{document}",
    ]
    count = 0
    for kind, value in parts:
        if isinstance(kind, int):
            command = ["title", "section", "subsection", "subsubsection"][kind - 1]
            output.append(f"\\{command}{{{tex(value)}}}")
            if kind == 1:
                output.append(r"\maketitle")
        elif kind == "figure":
            caption, filename = value
            path = "figures/" + filename
            if path in files:
                output.append(r"\begin{figure}[htbp]\centering\includegraphics[width=\linewidth]{" + path + r"}\caption{" + tex(caption) + r"}\end{figure}")
        elif kind == "table":
            count += 1
            width = max(map(len, value))
            name = f"tables/table-{count}.tex"
            rows = [" & ".join(tex(cell) for cell in row + [""] * (width - len(row))) + r" \\" for row in value]
            files[name] = "\n".join([
                r"\begin{table}[htbp]\centering", r"\begin{tabular}{" + "c" * width + "}",
                r"\toprule", rows[0], r"\midrule", *rows[1:], r"\bottomrule", r"\end{tabular}", r"\end{table}",
            ]).encode()
            output.append(r"\input{" + name + "}")
        else:
            output.append(re.sub(r"\[@([A-Za-z][A-Za-z0-9_-]*)\]", r"\\cite{\1}", tex(value)))
    output += [r"\bibliographystyle{plain}", r"\bibliography{references}", r"\end{document}"]
    return "\n\n".join(output).encode()


def bibliography(refs):
    entries = []
    for key, row in refs.items():
        fields = [("title", tex(row["title"])), ("note", tex(row["note"]))]
        if row["link"]:
            link = re.sub(r"[{}\\\r\n]", "", row["link"])
            fields.append(("howpublished", r"\url{" + link + "}"))
        if row["date"]:
            fields.append(("year", row["date"][:4]))
        entries.append("@misc{" + key + ",\n" + ",\n".join(f"  {k} = {{{v}}}" for k, v in fields) + "\n}")
    return "\n\n".join(entries).encode()


def package(text, project, assets):
    parts = list(blocks(text))
    files = {"manuscript.md": text.encode(), "references.bib": bibliography(project["references"])}
    for caption, filename in (value for kind, value in parts if kind == "figure"):
        if filename not in assets:
            raise ValueError(f"正文引用的图片 {filename} 未在当前项目资料中登记")
        files["figures/" + Path(filename).name] = assets[filename]
    files["main.tex"] = latex(parts, files)
    files["main.docx"] = word(parts, assets)
    files["PREFLIGHT_REPORT.md"] = audit(text, project)["report"].encode()
    checksums = {name: sha256(raw).hexdigest() for name, raw in files.items()}
    files["SHA256SUMS.txt"] = "\n".join(f"{digest}  {name}" for name, digest in checksums.items()).encode()
    files["export.json"] = json.dumps({
        "schema": 1,
        "project": project["title"],
        "exported": datetime.now(timezone.utc).isoformat(),
        "files": checksums,
    }, ensure_ascii=False, indent=2).encode()
    result = io.BytesIO()
    with ZipFile(result, "w") as archive:
        for name, raw in files.items():
            archive.writestr(name, raw)
    return result.getvalue()
