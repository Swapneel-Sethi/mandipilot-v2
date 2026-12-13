"""Build the MandiPilot v2 submission deck inside the official Rack It Up 2026 template.

The official template file is only ever read. Every slide in the output comes from
a slide that exists in the template: the five official sections, the cover and the
thank-you slide are edited in place, and the three added slides are duplicated from
the template's own content slide so they inherit its branding, panel style, header
and footer exactly.
"""

import copy
import os

from lxml import etree
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

TEMPLATE = "RackItUp-2026-PPT-Template.pptx"
OUTPUT = "submission/MandiPilot-Rack-It-Up-2026.pptx"
ASSETS = "submission/assets"

PRODUCTION_URL = "https://mandipilot-v2.vercel.app"
REPOSITORY_URL = "https://github.com/Swapneel-Sethi/mandipilot-v2"

# Palette read from the official template slides.
INK = RGBColor(0xF3, 0xF3, 0xEE)
MUTED = RGBColor(0xA9, 0xBF, 0xB7)
DIM = RGBColor(0x6D, 0x86, 0x7E)
MINT = RGBColor(0x7E, 0xE0, 0xB8)
PANEL = RGBColor(0x15, 0x2C, 0x26)
EDGE = RGBColor(0x2A, 0x48, 0x40)
DEEP = RGBColor(0x0D, 0x1F, 0x1B)

FONT = "Inter"
FONT_SEMI = "Inter SemiBold"
MONO = "JetBrains Mono"
BULLET = "\u25b8  "


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------


def by_name(slide, name):
    for shape in slide.shapes:
        if shape.name == name:
            return shape
    raise KeyError(f"shape {name!r} not found")


def set_simple_text(shape, text):
    """Replace a single-run textbox's text, keeping the template formatting."""
    paragraph = shape.text_frame.paragraphs[0]
    runs = paragraph.runs
    if not runs:
        run = paragraph.add_run()
        run.text = text
        return
    runs[0].text = text
    for extra in runs[1:]:
        extra._r.getparent().remove(extra._r)


def set_bullets(shape, items, size=None):
    """Rewrite a template bullet textbox, keeping its bullet glyph and body runs."""
    frame = shape.text_frame
    prototype = frame.paragraphs[1] if len(frame.paragraphs) > 1 else frame.paragraphs[0]

    while len(frame.paragraphs) < len(items):
        frame._txBody.append(copy.deepcopy(prototype._p))
    while len(frame.paragraphs) > len(items):
        last = frame.paragraphs[-1]
        last._p.getparent().remove(last._p)

    for paragraph, text in zip(frame.paragraphs, items):
        runs = paragraph.runs
        runs[0].text = BULLET
        runs[1].text = text
        if size is not None:
            for run in runs:
                run.font.size = Pt(size)


def add_text(
    slide,
    x,
    y,
    width,
    height,
    text,
    *,
    size=14,
    color=INK,
    font=FONT_SEMI,
    bold=False,
    align=PP_ALIGN.LEFT,
    anchor=MSO_ANCHOR.TOP,
    line=1.12,
    link=None,
    wrap=True,
):
    box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(width), Inches(height))
    frame = box.text_frame
    frame.word_wrap = wrap
    frame.auto_size = MSO_AUTO_SIZE.NONE
    frame.vertical_anchor = anchor
    frame.margin_left = 0
    frame.margin_right = 0
    frame.margin_top = 0
    frame.margin_bottom = 0

    paragraph = frame.paragraphs[0]
    paragraph.alignment = align
    paragraph.line_spacing = line
    run = paragraph.add_run()
    run.text = text
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.name = font
    run.font.color.rgb = color
    if link is not None:
        run.hyperlink.address = link
    return box


def add_panel(slide, x, y, width, height, *, fill=PANEL, edge=EDGE):
    shape = slide.shapes.add_shape(
        MSO_SHAPE.ROUNDED_RECTANGLE,
        Inches(x),
        Inches(y),
        Inches(width),
        Inches(height),
    )
    shape.adjustments[0] = 0.04
    shape.fill.solid()
    shape.fill.fore_color.rgb = fill
    shape.line.color.rgb = edge
    shape.line.width = Pt(0.75)
    shape.shadow.inherit = False
    return shape


def add_rule(slide, x, y, width, *, color=EDGE):
    shape = slide.shapes.add_shape(
        MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(width), Inches(0.01)
    )
    shape.fill.solid()
    shape.fill.fore_color.rgb = color
    shape.line.fill.background()
    shape.shadow.inherit = False
    return shape


def duplicate_slide(prs, source):
    """Duplicate a template slide, including its background and every shape."""
    new_slide = prs.slides.add_slide(source.slide_layout)

    for shape in list(new_slide.shapes):
        shape._element.getparent().remove(shape._element)

    source_cSld = source._element.find(qn("p:cSld"))
    source_bg = source_cSld.find(qn("p:bg"))
    if source_bg is not None:
        new_cSld = new_slide._element.find(qn("p:cSld"))
        new_cSld.insert(0, copy.deepcopy(source_bg))

    for shape in source.shapes:
        new_slide.shapes._spTree.append(copy.deepcopy(shape._element))

    # Copied picture elements still point at the source slide's relationship ids.
    # Re-relate each image to the new slide so the logos actually render.
    for shape in new_slide.shapes:
        for blip in shape._element.iter(qn("a:blip")):
            old_rid = blip.get(qn("r:embed"))
            if old_rid is None:
                continue
            image_part = source.part.related_part(old_rid)
            blip.set(qn("r:embed"), new_slide.part.relate_to(image_part, RT.IMAGE))

    return new_slide


def delete_slide(prs, slide):
    sldIdLst = prs.slides._sldIdLst
    original = list(prs.slides)
    index = original.index(slide)
    sldId = list(sldIdLst)[index]
    prs.part.drop_rel(sldId.get(qn("r:id")))
    sldIdLst.remove(sldId)


def reorder(prs, order):
    sldIdLst = prs.slides._sldIdLst
    elements = list(sldIdLst)
    original = list(prs.slides)
    index_of = {id(slide): position for position, slide in enumerate(original)}

    for element in elements:
        sldIdLst.remove(element)
    for slide in order:
        sldIdLst.append(elements[index_of[id(slide)]])


def set_title(slide, text):
    set_simple_text(by_name(slide, "TextBox 13"), text)


def set_section_number(slide, text):
    set_simple_text(by_name(slide, "TextBox 12"), text)


def set_page_number(slide, text):
    set_simple_text(by_name(slide, "TextBox 10"), text)


def drop_content_block(slide):
    """Remove the template's instruction panel and bullet block from a slide."""
    for name in ("Rounded Rectangle 14", "TextBox 15"):
        element = by_name(slide, name)._element
        element.getparent().remove(element)


def mint_hyperlinks(prs):
    """Keep hyperlinks inside the official palette instead of the default blue."""
    theme_part = prs.slide_masters[0].part.part_related_by(RT.THEME)
    root = etree.fromstring(theme_part.blob)

    changed = False
    for link in root.iter(qn("a:hlink")):
        for child in list(link):
            link.remove(child)
        link.append(link.makeelement(qn("a:srgbClr"), {"val": "7EE0B8"}))
        changed = True

    if changed:
        theme_part._blob = etree.tostring(
            root, xml_declaration=True, encoding="UTF-8", standalone=True
        )


def add_rich_text(
    slide,
    x,
    y,
    width,
    height,
    parts,
    *,
    anchor=MSO_ANCHOR.MIDDLE,
    align=PP_ALIGN.LEFT,
    line=1.12,
):
    """A textbox whose paragraph is made of several differently styled runs."""
    box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(width), Inches(height))
    frame = box.text_frame
    frame.word_wrap = True
    frame.auto_size = MSO_AUTO_SIZE.NONE
    frame.vertical_anchor = anchor
    frame.margin_left = 0
    frame.margin_right = 0
    frame.margin_top = 0
    frame.margin_bottom = 0

    paragraph = frame.paragraphs[0]
    paragraph.alignment = align
    paragraph.line_spacing = line
    for text, size, color, font, bold in parts:
        run = paragraph.add_run()
        run.text = text
        run.font.size = Pt(size)
        run.font.bold = bold
        run.font.name = font
        run.font.color.rgb = color
    return box


def economics_card(
    slide,
    x,
    y,
    width,
    height,
    *,
    market,
    rank,
    price,
    distance,
    cost,
    net,
    winner,
):
    add_panel(slide, x, y, width, height)
    inner_left = x + 0.4
    inner_width = width - 0.8

    add_text(slide, inner_left, y + 0.28, inner_width, 0.24,
             f"RANK {rank}", size=10, color=MINT, font=MONO, bold=True)
    add_text(slide, inner_left, y + 0.52, inner_width, 0.36,
             market, size=17, color=INK, font=FONT_SEMI)
    add_rule(slide, inner_left, y + 1.02, inner_width)

    rows = [
        ("modal price", price),
        ("distance", distance),
        ("seller borne cost", cost),
    ]
    for offset, (label, value) in enumerate(rows):
        row_y = y + 1.16 + offset * 0.34
        add_text(slide, inner_left, row_y, inner_width * 0.5, 0.24,
                 label, size=9.5, color=DIM, font=MONO)
        add_text(slide, inner_left + inner_width * 0.5, row_y, inner_width * 0.5, 0.24,
                 value, size=11.5, color=INK, font=FONT, align=PP_ALIGN.RIGHT)

    add_text(slide, inner_left, y + 2.24, inner_width, 0.44,
             net, size=25, color=(MINT if winner else INK), font=FONT_SEMI)
    add_text(slide, inner_left, y + 2.68, inner_width, 0.22,
             "seller net realization", size=9.5, color=DIM, font=MONO)


# ---------------------------------------------------------------------------
# build
# ---------------------------------------------------------------------------

prs = Presentation(TEMPLATE)
slides = list(prs.slides)

cover = slides[0]
problem = slides[1]
solution = slides[2]
live_demo = slides[3]
tech_stack = slides[4]
feasibility = slides[5]
thanks = slides[6]
instructions = slides[7]

# The template's own instruction to delete its instructions slide before upload.
delete_slide(prs, instructions)

# --- 01 cover: fill the official team details block -------------------------

# The Theme and Sponsor Track values are the longest strings on the cover. At
# 11pt the widest of them measures 3.40 in against a 3.72 in field, so no row
# wraps into the row above and every value stays inside the official panel.
cover_fields = [
    (4.08, "MandiPilot v2"),
    (4.49, "Swapneel Sethi"),
    (4.90, "Swapneel Sethi"),
    (5.31, "SOLO"),
    (5.72, "Local Business & Commerce"),
    (6.13, "Best Use of Adaption \u00b7 Best Build with OxCode"),
]
for top, value in cover_fields:
    add_text(cover, 3.72, top + 0.02, 3.72, 0.28, value,
             size=11, color=INK, font=FONT_SEMI, anchor=MSO_ANCHOR.BOTTOM)

add_text(cover, 0.7, 3.15, 7.1, 0.26,
         "Where a farmer keeps the most money, not where the price looks highest.",
         size=11, color=MINT, font=FONT_SEMI)

# --- 02 problem statement ---------------------------------------------------

set_bullets(by_name(problem, "TextBox 15"), [
    "A farmer with 10 tonnes of onions sees one number per mandi: the modal price. "
    "That is a quote, not a payout.",
    "Freight grows with distance, while other seller borne costs vary by destination and "
    "applicable charges.",
    "So the highest headline price can leave the seller with the least money. The real "
    "question is where do I keep the most.",
    "Many price portals surface price observations but leave seller borne costs to the user.",
], size=16)

# --- 03 your solution -------------------------------------------------------

set_bullets(by_name(solution, "TextBox 15"), [
    "MandiPilot v2 compares candidate mandi routes on seller net realization: gross sale "
    "value at the observed price, minus the costs the seller actually bears.",
    "One deterministic chain: validated snapshot, route economics, comparison, Decision "
    "Artifact, scenario engine, agent tools, Ask UI.",
    "Money is stored in integer paise and percentage charges are integer basis points, so "
    "ranking is exact and reproducible. Nothing is recalculated in the browser.",
    "What makes it different: the result is a content addressed artifact that is re-verified "
    "server side, and an agent that can explain it but never author it.",
], size=16)

# --- 04 live demo -----------------------------------------------------------

set_bullets(by_name(live_demo, "TextBox 15"), [
    "Open /ask and type: I have 10 tonnes of onions in Nashik. Where should I sell?",
    "The agent resolves canonical IDs with search_markets, then calls compare_routes on the "
    "existing deterministic engine.",
    "The answer links to /decision/[id]: recommendation, ranked candidates, cost composition, "
    "evidence and verification.",
    "Copy JSON copies the verified artifact. The scenario lab recalculates what if "
    "scenarios without mutating the baseline.",
], size=16)

link_rows = [
    (3.50, "mandipilot-v2.vercel.app", PRODUCTION_URL, 10.5),
    (4.50, "github.com/Swapneel-Sethi/mandipilot-v2", REPOSITORY_URL, 9.5),
    (5.50, "Not recorded \u2014 see demo-script.md", None, 9.5),
]
for top, value, link, size in link_rows:
    add_text(live_demo, 8.65, top + 0.18, 3.63, 0.26, value,
             size=size, color=MINT, font=MONO, link=link, anchor=MSO_ANCHOR.BOTTOM)

# --- 05 tech stack and partner tools ---------------------------------------

drop_content_block(tech_stack)
add_panel(tech_stack, 0.7, 2.65, 5.85, 4.10)
add_text(tech_stack, 1.1, 2.88, 5.05, 0.24, "STACK AND PARTNER TOOLS",
         size=10, color=MINT, font=MONO, bold=True)
add_rich_text(tech_stack, 1.1, 3.22, 5.05, 3.30, [
    ("Next.js 16 App Router, React 19, TypeScript, Zod, Tailwind. Deployed on Vercel "
     "from a clean working tree.\n", 12, MUTED, FONT, False),
    ("\nAdaption Responses API: orchestration and explanation only. Six registered tools, "
     "arguments and results schema validated both ways.\n", 12, MUTED, FONT, False),
    ("\nOxCode: implementation and submission engineering. The Copy JSON action and the agent "
     "reliability fix both sit in commits carrying its trailer.\n", 12, MUTED, FONT, False),
    ("\nAgmarknet daily mandi snapshot from data.gov.in: 17,357 observations across 1,851 markets "
     "and 854 commodities, ingested, validated and hashed before any number is used.",
     12, MUTED, FONT, False),
], anchor=MSO_ANCHOR.TOP, line=1.1)

add_panel(tech_stack, 6.85, 2.65, 5.78, 4.10)
add_text(tech_stack, 7.25, 2.88, 4.98, 0.24, "ONE AUTHORITY PER LAYER",
         size=10, color=MINT, font=MONO, bold=True)

chain = [
    ("Validated snapshot", "official, hashed"),
    ("Deterministic economics", "integer paise"),
    ("Comparison", "declared tie-break"),
    ("Decision Artifact", "content addressed"),
    ("Scenario engine", "what-if only"),
    ("Agent tool boundary", "schema validated"),
    ("Ask UI", "explanation"),
]
for index, (label, note) in enumerate(chain):
    row_y = 3.22 + index * 0.49
    add_panel(tech_stack, 7.25, row_y, 4.98, 0.40, fill=DEEP, edge=EDGE)
    add_rich_text(tech_stack, 7.45, row_y, 4.58, 0.40, [
        (label, 11.5, INK, FONT_SEMI, False),
        ("   " + note, 9, DIM, MONO, False),
    ])

# --- 06 feasibility, impact and conclusion ---------------------------------

set_bullets(by_name(feasibility, "TextBox 15"), [
    "Practical now: a captured official snapshot, no runtime price API. Every displayed "
    "figure is traceable to the captured snapshot, deterministic formulas, or named "
    "assumptions, with the snapshot hash recorded.",
    "Impact: the seller compares what they keep after costs, with the evidence attached, "
    "instead of ranking markets by a quote.",
    "Next: road routing instead of Haversine, more resolved coordinates (173 of 1,851 today), "
    "destination specific schedules, more commodities.",
    "It stands out because the trust layer is the product: provenance, deterministic "
    "arithmetic, verification, a content addressed artifact, and an agent that never becomes "
    "the source of truth.",
], size=16)

# --- 10 thank you -----------------------------------------------------------

set_simple_text(
    by_name(thanks, "TextBox 13"),
    "Swapneel Sethi   \u00b7   mandipilot-v2.vercel.app   \u00b7   github.com/Swapneel-Sethi/mandipilot-v2",
)

# --- 04 deterministic economics (added slide, duplicated from the template) --

economics = duplicate_slide(prs, problem)
set_title(economics, "Deterministic economics")
by_name(economics, "Rounded Rectangle 14")._element.getparent().remove(
    by_name(economics, "Rounded Rectangle 14")._element
)
by_name(economics, "TextBox 15")._element.getparent().remove(
    by_name(economics, "TextBox 15")._element
)

add_text(
    economics, 0.7, 2.52, 11.93, 0.24,
    "Top two of four ranked routes \u00b7 10,000 kg Red Onion \u00b7 Local grade \u00b7 modal price \u00b7 "
    "origin APMC Nasik \u00b7 live production result",
    size=10.5, color=DIM, font=MONO,
)

economics_card(
    economics, 0.7, 2.92, 5.75, 3.02,
    market="APMC Lasalgaon", rank=1,
    price="INR 2,100.00 / qtl", distance="49.0 km", cost="INR 11,035.03",
    net="INR 198,964.97", winner=True,
)
economics_card(
    economics, 6.88, 2.92, 5.75, 3.02,
    market="APMC Manmad", rank=2,
    price="INR 2,000.00 / qtl", distance="72.9 km", cost="INR 11,537.81",
    net="INR 188,462.19", winner=False,
)

add_text(economics, 0.7, 6.10, 11.93, 0.28,
         "Lasalgaon returns INR 10,502.78 more than Manmad: INR 100 more per quintal and 24 km less freight.",
         size=15, color=MINT, font=FONT_SEMI)
add_text(economics, 0.7, 6.42, 11.93, 0.24,
         "Freight grows with distance, while seller borne costs vary by route. "
         "Ranking follows a declared, identity bound tie break policy.",
         size=10.5, color=MUTED, font=FONT)

# --- 05 live demo screens (added slide, real production captures) -----------

screens = duplicate_slide(prs, problem)
set_title(screens, "Live demo screens")
by_name(screens, "Rounded Rectangle 14")._element.getparent().remove(
    by_name(screens, "Rounded Rectangle 14")._element
)
by_name(screens, "TextBox 15")._element.getparent().remove(
    by_name(screens, "TextBox 15")._element
)

shots = [
    (0.7, "OVERVIEW \u00b7 validated snapshot and observed spread", "shot-home.png"),
    (6.83, "ASK \u00b7 golden question, completed run", "shot-ask.png"),
]
for left, caption, filename in shots:
    add_text(screens, left, 2.50, 5.8, 0.22, caption, size=9.5, color=MINT, font=MONO)
    picture = screens.shapes.add_picture(
        os.path.join(ASSETS, filename), Inches(left), Inches(2.78), width=Inches(5.8)
    )
    picture.line.color.rgb = EDGE
    picture.line.width = Pt(0.75)

add_text(screens, 0.7, 6.50, 11.93, 0.22,
         "Overview and a completed Ask run, captured from https://mandipilot-v2.vercel.app "
         "on 2026-12-13. Real production, no mock data.",
         size=10, color=DIM, font=MONO)

# --- 06 verified Decision Artifact (added slide) ----------------------------

artifact = duplicate_slide(prs, problem)
set_title(artifact, "Verified Decision Artifact")

panel = by_name(artifact, "Rounded Rectangle 14")
panel.height = Inches(3.35)
bullets = by_name(artifact, "TextBox 15")
bullets.height = Inches(2.85)
set_bullets(bullets, [
    "Artifact 1.1.0. Identity is content addressed with SHA-256, URL safe and mpd1_ prefixed. "
    "Objective and tie-break policy are identity bound.",
    "18 deterministic checks on every artifact: schema, price evidence, route arithmetic, buyer "
    "borne exclusion, coordinate provenance, ranking, and ID recomputation.",
    "Browser storage is transport only. The server re-verifies before any authoritative use, so "
    "tampering fails closed instead of partially recovering.",
    "Copy JSON serializes the exact verified object through one serializer. It never rebuilds the "
    "artifact from prose and never recomputes a paisa.",
], size=14.5)

add_text(artifact, 1.1, 6.16, 11.13, 0.24,
         "mpd1_eAEWXVNJNvaYFmm4AdeWt1KNQDwyjLUrr_BP1AOf8WE",
         size=10.5, color=MINT, font=MONO)
add_text(artifact, 1.1, 6.42, 11.13, 0.22,
         "18 / 18 checks passed \u00b7 evidence medium \u00b7 the result is an artifact, not a chat message",
         size=10.5, color=MUTED, font=MONO)

# --- final order, numbering and save ---------------------------------------

final_order = [
    cover,        # 01 cover
    problem,      # 02 01 problem statement
    solution,     # 03 02 your solution
    economics,    # 04 03 deterministic economics
    live_demo,    # 05 04 live demo
    screens,      # 06 05 live demo screens
    artifact,     # 07 06 verified Decision Artifact
    tech_stack,   # 08 07 tech stack and partner tools
    feasibility,  # 09 08 feasibility, impact and conclusion
    thanks,       # 10 thank you
]
reorder(prs, final_order)

total = len(final_order)
for position, slide in enumerate(final_order, start=1):
    set_page_number(slide, f"{position:02d} / {total:02d}")

for position, slide in enumerate(final_order[1:9], start=1):
    set_section_number(slide, f"{position:02d}")

mint_hyperlinks(prs)

os.makedirs(os.path.dirname(OUTPUT), exist_ok=True)
prs.save(OUTPUT)
print(f"wrote {OUTPUT} with {total} slides")
