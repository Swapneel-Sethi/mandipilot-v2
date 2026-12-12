"""Generate the MandiPilot v2 Rack It Up 2026 deck as PPTX and PDF.

Both files are rendered from the same slide data so they cannot drift apart.
Every figure in the deck comes from the live production API or the snapshot
metadata recorded in the repository.
"""

from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR, MSO_AUTO_SIZE
from pptx.enum.shapes import MSO_SHAPE

from reportlab.pdfgen import canvas as pdfcanvas
from reportlab.lib.utils import simpleSplit

# Product palette, taken from app/globals.css. No gradients, no shadows.
CANVAS = "FAFAFA"
SURFACE = "FFFFFF"
BORDER = "DADCE0"
ACTION = "1A73E8"
ACTION_STRONG = "1967D2"
TINT = "E8F0FE"
INK = "202124"
MUTED = "5F6368"
SUCCESS = "188038"
SUBTLE = "F1F3F4"

W_IN, H_IN = 13.333, 7.5
W_PT, H_PT = W_IN * 72, H_IN * 72

PRODUCTION = "https://mandipilot-v2.vercel.app"
REPOSITORY = "https://github.com/Swapneel-Sethi/mandipilot-v2"

SLIDES = [
    {
        "kind": "title",
        "kicker": "RACK IT UP 2026",
        "title": "MandiPilot v2",
        "subtitle": "Where a farmer actually keeps the most money —\nnot where the price merely looks highest.",
        "bullets": [
            "Deterministic seller net realization over official mandi data",
            "Verified Decision Artifacts · 18 checks · content addressed",
            "An agent that explains the result and never becomes the source of truth",
        ],
        "footnote": PRODUCTION,
    },
    {
        "kind": "bullets",
        "kicker": "01 · PROBLEM",
        "title": "A modal price is a quote, not a payout",
        "bullets": [
            "A farmer with a load ready to sell sees one number per market: the modal price.",
            "Freight, commission, market charges, labour and handling are deducted after the sale.",
            "Those costs grow with distance and differ by destination.",
            "So the highest headline price can leave the seller with the least money.",
            "The question that matters is not “which mandi pays most”, it is “where do I keep most”.",
        ],
        "callout": "MandiPilot answers the second question, and refuses to guess the first.",
    },
    {
        "kind": "bullets",
        "kicker": "02 · GOLDEN JOURNEY",
        "title": "“I have 10 tonnes of onions in Nashik. Where should I sell?”",
        "bullets": [
            "Ask sends the question to the agent runtime on /ask.",
            "search_markets resolves canonical market and commodity IDs from the validated snapshot.",
            "compare_routes runs the existing deterministic route and comparison engines.",
            "A verified Decision Artifact is returned and linked as /decision/[id].",
            "The decision page shows the recommendation, ranked candidates, cost composition, evidence and verification.",
            "Copy JSON copies the exact verified artifact object. The scenario lab recalculates what-ifs without mutating the baseline.",
        ],
        "callout": "The same comparison is reproducible without the agent from /markets.",
    },
    {
        "kind": "flow",
        "kicker": "03 · HOW IT WORKS",
        "title": "One chain, one authority per layer",
        "flow": [
            ("Validated snapshot", "official, hashed"),
            ("Deterministic economics", "integer paise"),
            ("Comparison + evidence", "declared tie-break"),
            ("Decision Artifact", "content addressed"),
            ("Scenario engine", "what-if only"),
            ("Agent tool boundary", "schema validated"),
            ("Ask UI", "explanation"),
        ],
        "bullets": [
            "The model selects tools and explains results. It never produces a price, cost, distance, ranking, net realization or scenario value.",
            "Every numeric literal in model prose is replaced with “the deterministic value” before it reaches the browser.",
        ],
    },
    {
        "kind": "table",
        "kicker": "04 · DATA AND PROVENANCE",
        "title": "Official mandi data, captured and hashed",
        "table": {
            "headers": ["Field", "Value"],
            "rows": [
                ["Dataset", "Daily price of commodities from various markets (Mandi)"],
                ["Publisher", "Ministry of Agriculture and Farmers Welfare"],
                ["Source ID", "src-ogd-agmarknet-daily-mandi"],
                ["Snapshot captured", "2026-12-11T14:44:38.907Z"],
                ["Observations / markets / commodities", "17,357 / 1,851 / 854"],
                ["Snapshot SHA-256", "758eadea6852dc7de55dd0a9e136ed0958c0e952c83d224d2a5c12763b7cac15"],
            ],
            "widths": [3.6, 8.2],
        },
        "bullets": [
            "A captured snapshot, not a live feed. Runtime price APIs are not called, and the product never claims real-time pricing.",
            "Coordinates: 173 of 1,851 markets resolved from OpenStreetMap, licence recorded. 1,678 unresolved and refused, not guessed.",
            "Distance is Haversine great-circle estimation, not road routing.",
        ],
    },
    {
        "kind": "table",
        "kicker": "05 · DETERMINISTIC ECONOMICS",
        "title": "The higher price loses by INR 3,744.61",
        "subtitle": "10,000 kg Red Onion · Local grade · modal price · origin APMC Nasik · live production result",
        "table": {
            "headers": ["", "Amrawati (Frui & Veg.)", "APMC Manmad"],
            "rows": [
                ["Modal price", "INR 2,100.00 / qtl", "INR 2,000.00 / qtl"],
                ["Distance", "425.9 km", "72.9 km"],
                ["Seller borne cost", "INR 25,282.42", "INR 11,537.81"],
                ["Seller net realization", "INR 184,717.58", "INR 188,462.19"],
                ["Rank", "2", "1"],
            ],
            "widths": [4.6, 4.6, 2.6],
            "highlight_row": 3,
            "highlight_col": 2,
        },
        "bullets": [
            "Freight and market charges scale with distance. The quoted price does not.",
            "Ranking is by seller net realization, under a declared, identity-bound tie-break policy.",
            "Every amount is integer paise and every percentage charge is integer basis points, so ordering is exact and reproducible.",
        ],
        "callout": "gross sale value = observed price × quantity · seller net = gross − seller borne costs · buyer borne charges excluded",
    },
    {
        "kind": "bullets",
        "kicker": "06 · DECISION ARTIFACT",
        "title": "The result is an artifact, not a chat message",
        "bullets": [
            "Artifact version 1.1.0. Identity is deterministic and content addressed with SHA-256, URL-safe, mpd1_ prefixed.",
            "Objective and tie-break policy are identity bound, so changing either changes the ID.",
            "18 deterministic checks run on every artifact: schema, price evidence, route arithmetic, buyer borne exclusion, coordinate provenance, ranking consistency, artifact ID recomputation.",
            "Tampering breaks verification. Browser storage is transport only; the server re-verifies before any authoritative use.",
            "Copy JSON copies the exact verified object through one serializer. It never rebuilds the artifact from prose and never recomputes a paisa.",
        ],
        "callout": "mpd1_eAEWXVNJNvaYFmm4AdeWt1KNQDwyjLUrr_BP1AOf8WE · 18 / 18 checks passed · evidence medium",
    },
    {
        "kind": "bullets",
        "kicker": "07 · AGENT AND ADAPTION",
        "title": "The model orchestrates. It does not calculate.",
        "bullets": [
            "Flow: question → /api/agent → Adaption Responses API → deterministic tool → existing engine → validated result → explanation → SSE → Ask UI.",
            "Six registered tools: search_markets, calculate_route, compare_routes, run_scenario, get_assumptions, get_provenance.",
            "Tool arguments and results are schema validated on both sides. Unknown tool names are rejected.",
            "Defect found during submission preparation: the flagship question completed in only 1 of 4 observed production runs, ending in a tool loop limit with no artifact.",
            "Root cause proven from the tool results: “onions” never matched the canonical commodity “Onion”, so the agent re-searched until the budget ran out.",
            "Fixed inside the orchestration layer only — plural tolerant matching, deterministic guidance to compare, explicit order, adequate budget. Contracts, endpoint, economics and schema unchanged.",
            "After the fix: 4 of 4 observed runs completed with a verified Decision Artifact.",
        ],
    },
    {
        "kind": "bullets",
        "kicker": "08 · LIVE PRODUCT",
        "title": "Running today, verified today",
        "bullets": [
            "Production: https://mandipilot-v2.vercel.app · repository: github.com/Swapneel-Sethi/mandipilot-v2",
            "798 tests pass. Typecheck, lint and production build are clean.",
            "31 of 31 automated production checks pass against the live deployment.",
            "The agent completes the golden question with a verified artifact, and an adversarial prompt that demands invented numbers returns no numeric prose at all.",
            "Who it is for: farmers and sellers choosing a destination, traders and analysts checking a route, reviewers who need the arithmetic to be auditable.",
            "What it changes: a price list becomes a net-realization decision with evidence attached.",
        ],
        "callout": "No live pricing, no forecasting, no guaranteed realization. The product says so on its own surfaces.",
    },
    {
        "kind": "closing",
        "kicker": "09 · CLOSING",
        "title": "MandiPilot does not show the highest mandi price.",
        "subtitle": "It determines where the farmer achieves the best seller net realization after the costs that apply — using official market data, deterministic economics, explicit provenance, verification, and an agent that explains the result without ever becoming the source of truth.",
        "bullets": [
            PRODUCTION,
            REPOSITORY,
        ],
        "footnote": "Rack It Up 2026 · Thank you",
    },
]


def rgb(hex_value):
    return RGBColor.from_string(hex_value)


# ---------------------------------------------------------------------------
# PPTX
# ---------------------------------------------------------------------------

def add_text(slide, left, top, width, height, text, size, bold=False,
             color=INK, align=PP_ALIGN.LEFT, line_spacing=1.15, space_after=0):
    box = slide.shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height))
    frame = box.text_frame
    frame.word_wrap = True
    frame.margin_left = 0
    frame.margin_right = 0
    frame.margin_top = 0
    frame.margin_bottom = 0
    lines = text.split("\n")
    for index, line in enumerate(lines):
        paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
        paragraph.alignment = align
        paragraph.line_spacing = line_spacing
        paragraph.space_after = Pt(space_after)
        run = paragraph.add_run()
        run.text = line
        run.font.size = Pt(size)
        run.font.bold = bold
        run.font.color.rgb = rgb(color)
        run.font.name = "Segoe UI"
    return box


def add_rule(slide, left, top, width, height, color=BORDER):
    shape = slide.shapes.add_shape(
        MSO_SHAPE.RECTANGLE, Inches(left), Inches(top), Inches(width), Inches(height)
    )
    shape.fill.solid()
    shape.fill.fore_color.rgb = rgb(color)
    shape.line.fill.background()
    shape.shadow.inherit = False
    return shape


def build_pptx(path):
    presentation = Presentation()
    presentation.slide_width = Inches(W_IN)
    presentation.slide_height = Inches(H_IN)
    title_layout = presentation.slide_layouts[5]

    for spec in SLIDES:
        slide = presentation.slides.add_slide(title_layout)
        background = slide.background
        background.fill.solid()
        background.fill.fore_color.rgb = rgb(SURFACE if spec["kind"] == "title" else CANVAS)

        add_rule(slide, 0, 0, 0.14, H_IN, ACTION)

        add_text(slide, 0.75, 0.5, 10.5, 0.3, spec.get("kicker", ""), 11, True, ACTION_STRONG)

        title_size = 40 if spec["kind"] == "title" else 28
        title_shape = slide.shapes.title
        title_shape.left = Inches(0.75)
        title_shape.top = Inches(0.85)
        title_shape.width = Inches(11.8)
        title_shape.height = Inches(1.2)
        title_frame = title_shape.text_frame
        title_frame.word_wrap = True
        title_frame.auto_size = MSO_AUTO_SIZE.NONE
        title_frame.margin_left = 0
        title_frame.margin_right = 0
        title_frame.margin_top = 0
        title_frame.margin_bottom = 0
        title_paragraph = title_frame.paragraphs[0]
        title_paragraph.alignment = PP_ALIGN.LEFT
        title_run = title_paragraph.add_run()
        title_run.text = spec.get("title", "")
        title_run.font.size = Pt(title_size)
        title_run.font.bold = True
        title_run.font.color.rgb = rgb(INK)
        title_run.font.name = "Segoe UI"

        cursor = 2.05

        if "subtitle" in spec:
            add_text(slide, 0.75, cursor, 11.4, 0.9, spec["subtitle"], 15, False, MUTED, line_spacing=1.3)
            cursor += 0.95

        if spec["kind"] == "flow":
            y = cursor
            for index, (label, note) in enumerate(spec["flow"]):
                add_rule(slide, 0.75, y + 0.06, 0.1, 0.34, ACTION)
                add_text(slide, 1.0, y, 2.6, 0.3, label, 13, True, INK)
                add_text(slide, 3.7, y + 0.02, 2.6, 0.3, note, 12, False, MUTED)
                y += 0.42
            cursor = y + 0.15

        if "table" in spec:
            table_spec = spec["table"]
            widths = table_spec["widths"]
            rows = [table_spec["headers"]] + table_spec["rows"]
            row_h = 0.46
            table_height = row_h * len(rows)
            shape = slide.shapes.add_table(
                len(rows), len(widths), Inches(0.75), Inches(cursor),
                Inches(sum(widths)), Inches(table_height)
            )
            table = shape.table
            for column, width in enumerate(widths):
                table.columns[column].width = Inches(width)
            for row_index, row in enumerate(rows):
                table.rows[row_index].height = Inches(row_h)
                for column, value in enumerate(row):
                    cell = table.cell(row_index, column)
                    cell.text = ""
                    cell.margin_left = Inches(0.12)
                    cell.margin_right = Inches(0.12)
                    cell.margin_top = Inches(0.06)
                    cell.margin_bottom = Inches(0.06)
                    cell.vertical_anchor = MSO_ANCHOR.MIDDLE
                    cell.fill.solid()
                    is_header = row_index == 0
                    highlight = (
                        table_spec.get("highlight_row") == row_index - 1
                        and table_spec.get("highlight_col") == column
                    )
                    if is_header:
                        cell.fill.fore_color.rgb = rgb(SUBTLE)
                    elif highlight:
                        cell.fill.fore_color.rgb = rgb(TINT)
                    else:
                        cell.fill.fore_color.rgb = rgb(SURFACE)
                    frame = cell.text_frame
                    frame.word_wrap = True
                    paragraph = frame.paragraphs[0]
                    run = paragraph.add_run()
                    run.text = value
                    run.font.size = Pt(12)
                    run.font.name = "Segoe UI"
                    run.font.bold = is_header or highlight
                    run.font.color.rgb = rgb(INK if (is_header or highlight) else MUTED if column == 0 else INK)
            cursor += table_height + 0.35

        if "bullets" in spec:
            for item in spec["bullets"]:
                add_rule(slide, 0.75, cursor + 0.11, 0.11, 0.11, ACTION)
                add_text(slide, 1.05, cursor, 11.4, 0.4, item, 13, False, INK, line_spacing=1.25)
                cursor += 0.52 if len(item) < 110 else 0.72

        if "callout" in spec:
            add_rule(slide, 0.75, cursor + 0.05, 11.8, 0.02, BORDER)
            add_text(slide, 0.75, cursor + 0.2, 11.8, 0.6, spec["callout"], 12.5, True, ACTION_STRONG, line_spacing=1.25)

        if "footnote" in spec:
            add_text(slide, 0.75, H_IN - 0.75, 11.8, 0.3, spec["footnote"], 11, False, MUTED)

    presentation.save(path)
    return len(SLIDES)


# ---------------------------------------------------------------------------
# PDF
# ---------------------------------------------------------------------------

MARGIN = 54
CONTENT_W = W_PT - MARGIN * 2


def pdf_text(c, text, x, top, size, bold=False, color=INK, leading=None, max_width=CONTENT_W):
    font = "Helvetica-Bold" if bold else "Helvetica"
    leading = leading or size * 1.35
    c.setFont(font, size)
    c.setFillColor("#" + color)
    lines = []
    for raw in text.split("\n"):
        lines.extend(simpleSplit(raw, font, size, max_width))
    y = top
    for line in lines:
        c.drawString(x, H_PT - y - size, line)
        y += leading
    return y


def pdf_rect(c, x, top, width, height, color):
    c.setFillColor("#" + color)
    c.rect(x, H_PT - top - height, width, height, stroke=0, fill=1)


def build_pdf(path):
    c = pdfcanvas.Canvas(path, pagesize=(W_PT, H_PT))
    c.setTitle("MandiPilot v2 — Rack It Up 2026")
    c.setAuthor("Swapneel Sethi")
    c.setSubject("Deterministic seller net realization over official mandi data")

    for spec in SLIDES:
        pdf_rect(c, 0, 0, W_PT, H_PT, SURFACE if spec["kind"] == "title" else CANVAS)
        pdf_rect(c, 0, 0, 10, H_PT, ACTION)

        pdf_text(c, spec.get("kicker", ""), MARGIN, 34, 9, True, ACTION_STRONG)

        title_size = 30 if spec["kind"] == "title" else 21
        cursor = pdf_text(c, spec.get("title", ""), MARGIN, 52, title_size, True, INK, leading=title_size * 1.2)
        cursor += 10

        if "subtitle" in spec:
            cursor = pdf_text(c, spec["subtitle"], MARGIN, cursor, 12, False, MUTED, leading=18)
            cursor += 14

        if spec["kind"] == "flow":
            for label, note in spec["flow"]:
                pdf_rect(c, MARGIN, cursor + 2, 6, 11, ACTION)
                pdf_text(c, label, MARGIN + 16, cursor, 10.5, True, INK, max_width=200)
                pdf_text(c, note, MARGIN + 220, cursor, 9.5, False, MUTED, max_width=200)
                cursor += 22
            cursor += 10

        if "table" in spec:
            table_spec = spec["table"]
            widths = [width * 72 for width in table_spec["widths"]]
            rows = [table_spec["headers"]] + table_spec["rows"]
            row_h = 24
            x = MARGIN
            for row_index, row in enumerate(rows):
                top = cursor + row_index * row_h
                is_header = row_index == 0
                column_x = x
                for column, value in enumerate(row):
                    highlight = (
                        table_spec.get("highlight_row") == row_index - 1
                        and table_spec.get("highlight_col") == column
                    )
                    fill = SUBTLE if is_header else (TINT if highlight else SURFACE)
                    pdf_rect(c, column_x, top, widths[column], row_h, fill)
                    c.setStrokeColor("#" + BORDER)
                    c.setLineWidth(0.5)
                    c.rect(column_x, H_PT - top - row_h, widths[column], row_h, stroke=1, fill=0)
                    color = INK if (is_header or highlight or column > 0) else MUTED
                    pdf_text(
                        c, value, column_x + 8, top + 7, 9,
                        bold=is_header or highlight, color=color,
                        max_width=widths[column] - 16,
                    )
                    column_x += widths[column]
            cursor += row_h * len(rows) + 18

        if "bullets" in spec:
            for item in spec["bullets"]:
                pdf_rect(c, MARGIN, cursor + 4, 5, 5, ACTION)
                end = pdf_text(c, item, MARGIN + 16, cursor, 10.5, False, INK, leading=15, max_width=CONTENT_W - 16)
                cursor = end + 8

        if "callout" in spec:
            cursor += 4
            pdf_rect(c, MARGIN, cursor, CONTENT_W, 1, BORDER)
            cursor = pdf_text(c, spec["callout"], MARGIN, cursor + 12, 10.5, True, ACTION_STRONG, leading=15)

        if "footnote" in spec:
            pdf_text(c, spec["footnote"], MARGIN, H_PT - 62, 9, False, MUTED)

        c.showPage()

    c.save()
    return len(SLIDES)


if __name__ == "__main__":
    import os

    here = os.path.dirname(os.path.abspath(__file__))
    pptx_path = os.path.join(here, "MandiPilot-Rack-It-Up-2026.pptx")
    pdf_path = os.path.join(here, "MandiPilot-Rack-It-Up-2026.pdf")

    slide_count = build_pptx(pptx_path)
    page_count = build_pdf(pdf_path)

    print(f"slides={slide_count} pptx={pptx_path}")
    print(f"pages={page_count} pdf={pdf_path}")
    print(f"pptx_bytes={os.path.getsize(pptx_path)} pdf_bytes={os.path.getsize(pdf_path)}")
