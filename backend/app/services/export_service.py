"""查询结果导出：把列表接口拿到的数据渲染成 Excel / Word / PDF。

设计取舍：

- 三种格式共用一份「列定义」，避免各页面自己拼表格导致口径不一致；
- 只做渲染，不查库：数据由调用方（api/export.py）用它自己的列表接口取，
  这样筛选条件、数据范围和权限判定与页面完全一致；
- PDF 用嵌入的中文字体，避免在没有思源/宋体环境的机器上出现方块。
"""

from __future__ import annotations

import io
import os
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any, Callable

FMT_LABELS = {"xlsx": "Excel", "docx": "Word", "pdf": "PDF"}

# macOS 自带 Arial Unicode；Linux 上退到思源黑体/文泉驿。可用环境变量覆盖。
_PDF_FONT_CANDIDATES = (
    os.getenv("EXPORT_PDF_FONT", ""),
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
)


@dataclass
class Column:
    """一列：表头文字、取值键（支持 a.b）、列宽权重、可选格式化函数。"""

    label: str
    key: str
    width: int = 16
    formatter: Callable[[Any], str] | None = None


@dataclass
class Table:
    """一张待导出的表。"""

    title: str
    columns: list[Column]
    rows: list[dict[str, Any]] = field(default_factory=list)
    subtitle: str = ""

    def header(self) -> list[str]:
        return [column.label for column in self.columns]

    def cell(self, row: dict[str, Any], column: Column) -> str:
        value = row
        for part in column.key.split("."):
            if isinstance(value, dict):
                value = value.get(part)
            else:
                value = getattr(value, part, None)
            if value is None:
                break
        if column.formatter is not None:
            return column.formatter(value)
        return fmt_value(value)


# ---------------------------------------------------------------- 值格式化


STATUS_LABELS = {
    "PENDING": "待处理",
    "PROCESSING": "处理中",
    "RESOLVED": "已解决",
    "APPROVED": "已通过",
    "REJECTED": "已驳回",
    "CANCELLED": "已取消",
    "OPEN": "待跟进",
    "FOLLOWING_UP": "跟进中",
    "NEW": "新线索",
    "SIGNED": "已签约",
    "LOST": "已流失",
    "REGISTERED": "已报名",
    "ATTENDED": "已参加",
    "DRAFT": "草稿",
    "PUBLISHED": "已发布",
    "FINISHED": "已结束",
    "ACTIVE": "在读",
    "GRADUATED": "已毕业",
    "WITHDRAWN": "已退学",
    "HIGH": "高危",
    "MEDIUM": "中风险",
    "LOW": "平稳",
}


def status_text(value: Any) -> str:
    """枚举状态转中文；未知值原样保留。"""
    if value is None:
        return ""
    return STATUS_LABELS.get(str(value), str(value))


def yes_no(value: Any) -> str:
    """布尔转「是/否」。"""
    return "是" if value else "否"


def fmt_value(value: Any) -> str:
    """通用值转字符串：时间精确到分钟，空值留空。"""
    if value is None:
        return ""
    if isinstance(value, bool):
        return yes_no(value)
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d %H:%M")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float):
        return f"{value:g}"
    if isinstance(value, (list, tuple)):
        return "、".join(str(item) for item in value)
    return str(value)


def _clip(text: str, limit: int = 120) -> str:
    """表格里过长的文字截断，避免一列撑满整页。"""
    text = " ".join(str(text).split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


# ---------------------------------------------------------------- Excel


def render_xlsx(table: Table) -> bytes:
    """生成 xlsx：冻结表头、加筛选、按内容估算列宽。"""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = table.title[:30] or "数据"

    sheet.append(table.header())
    header_fill = PatternFill("solid", fgColor="1F3B57")
    thin = Side(style="thin", color="D8D8D8")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    for index, column in enumerate(table.columns, start=1):
        cell = sheet.cell(row=1, column=index)
        cell.font = Font(bold=True, color="FFFFFF", name="微软雅黑", size=10)
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = border

    for row in table.rows:
        sheet.append([table.cell(row, column) for column in table.columns])

    for index, column in enumerate(table.columns, start=1):
        widest = len(column.label) * 2
        for row in table.rows:
            widest = max(widest, min(len(table.cell(row, column)), 60))
        sheet.column_dimensions[sheet.cell(row=1, column=index).column_letter].width = max(
            column.width * 0.9, min(widest + 2, 60)
        )
    for row in sheet.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = Alignment(vertical="top", wrap_text=True)
            cell.font = Font(name="微软雅黑", size=10)
            cell.border = border

    sheet.freeze_panes = "A2"
    if table.rows:
        sheet.auto_filter.ref = sheet.dimensions
    sheet.row_dimensions[1].height = 22

    stream = io.BytesIO()
    workbook.save(stream)
    return stream.getvalue()


# ---------------------------------------------------------------- Word


def render_docx(table: Table) -> bytes:
    """生成 docx：标题 + 导出说明 + 带表头的表格，长文本截断显示。"""
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml.ns import qn
    from docx.shared import Pt, RGBColor

    document = Document()
    style = document.styles["Normal"]
    style.font.name = "微软雅黑"
    style.font.size = Pt(10)
    style.element.rPr.rFonts.set(qn("w:eastAsia"), "微软雅黑")

    heading = document.add_paragraph()
    heading.alignment = WD_ALIGN_PARAGRAPH.LEFT
    run = heading.add_run(table.title)
    run.bold = True
    run.font.size = Pt(16)
    run.font.color.rgb = RGBColor(0x1F, 0x3B, 0x57)

    meta = document.add_paragraph()
    meta_run = meta.add_run(
        f"{table.subtitle}｜共 {len(table.rows)} 条｜导出时间 {datetime.now():%Y-%m-%d %H:%M}"
    )
    meta_run.font.size = Pt(9)
    meta_run.font.color.rgb = RGBColor(0x77, 0x77, 0x77)

    if table.rows:
        grid = document.add_table(rows=1, cols=len(table.columns))
        grid.style = "Table Grid"
        for index, column in enumerate(table.columns):
            cell = grid.rows[0].cells[index]
            cell.text = ""
            run = cell.paragraphs[0].add_run(column.label)
            run.bold = True
            run.font.size = Pt(9)
        for row in table.rows:
            cells = grid.add_row().cells
            for index, column in enumerate(table.columns):
                text = _clip(table.cell(row, column), 90 if column.width >= 20 else 40)
                cells[index].text = ""
                run = cells[index].paragraphs[0].add_run(text)
                run.font.size = Pt(9)
    else:
        document.add_paragraph("当前筛选条件下没有记录。")

    stream = io.BytesIO()
    document.save(stream)
    return stream.getvalue()


# ---------------------------------------------------------------- PDF


def _pdf_font_path() -> str | None:
    """找一个可用的中文字体文件。"""
    for candidate in _PDF_FONT_CANDIDATES:
        if candidate and os.path.exists(candidate):
            return candidate
    return None


def render_pdf(table: Table) -> bytes:
    """生成 PDF：A4 横向，表头填色，超长单元格自动换行。"""
    from fpdf import FPDF
    from fpdf.fonts import FontFace

    font_path = _pdf_font_path()
    if font_path is None:
        raise RuntimeError("缺少中文字体，无法生成 PDF；可设置 EXPORT_PDF_FONT 指向 ttf 文件")

    pdf = FPDF(orientation="L", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=12)
    pdf.add_font("cjk", "", font_path)
    # 表头用加粗：没有独立粗体文件时复用同一份字体，避免 fpdf 报缺少 B 样式
    pdf.add_font("cjk", "B", font_path)
    pdf.add_page()
    pdf.set_font("cjk", size=15)
    pdf.set_text_color(31, 59, 87)
    pdf.cell(0, 10, table.title, new_x="LMARGIN", new_y="NEXT")

    pdf.set_font("cjk", size=8)
    pdf.set_text_color(120, 120, 120)
    pdf.cell(
        0, 6,
        f"{table.subtitle}｜共 {len(table.rows)} 条｜导出时间 {datetime.now():%Y-%m-%d %H:%M}",
        new_x="LMARGIN", new_y="NEXT",
    )
    pdf.ln(2)

    total_weight = sum(column.width for column in table.columns) or 1
    usable = pdf.w - pdf.l_margin - pdf.r_margin
    widths = [usable * column.width / total_weight for column in table.columns]

    pdf.set_font("cjk", size=8)
    with pdf.table(
        col_widths=widths,
        text_align="LEFT",
        line_height=5.2,
        headings_style=FontFace(emphasis="BOLD", fill_color=(240, 243, 246), color=(31, 59, 87)),
        borders_layout="SINGLE_TOP_LINE",
    ) as pdf_table:
        header = pdf_table.row()
        for column in table.columns:
            header.cell(column.label)
        for row in table.rows:
            cells = pdf_table.row()
            for column in table.columns:
                cells.cell(_clip(table.cell(row, column), 120 if column.width >= 20 else 48))

    if not table.rows:
        pdf.set_text_color(120, 120, 120)
        pdf.cell(0, 8, "当前筛选条件下没有记录。", new_x="LMARGIN", new_y="NEXT")

    return bytes(pdf.output())


RENDERERS = {"xlsx": render_xlsx, "docx": render_docx, "pdf": render_pdf}

MEDIA_TYPES = {
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "pdf": "application/pdf",
}


def build(table: Table, fmt: str) -> tuple[bytes, str]:
    """按格式渲染，返回 (文件内容, Content-Type)。"""
    renderer = RENDERERS.get(fmt)
    if renderer is None:
        raise ValueError(f"不支持的导出格式：{fmt}")
    return renderer(table), MEDIA_TYPES[fmt]
