"""Verify the MandiPilot submission deck is built on the official template.

Checks structure, branding, content, hyperlinks, geometry and the PDF export.
Exits non-zero on the first failure.
"""

import sys

import pymupdf
from pptx import Presentation
from pptx.util import Emu

PPTX = "submission/MandiPilot-Rack-It-Up-2026.pptx"
PDF = "submission/MandiPilot-Rack-It-Up-2026.pdf"
EXPECTED_SLIDES = 10

PRODUCTION = "mandipilot-v2.vercel.app"
REPOSITORY = "github.com/Swapneel-Sethi/mandipilot-v2"
ARTIFACT_ID = "mpd1_eAEWXVNJNvaYFmm4AdeWt1KNQDwyjLUrr_BP1AOf8WE"

HEADER_MARKERS = ["KARMA ENTERPRISES", "RACK'EM IND", "RACK IT UP 2026", "rackitup.karmaenterprises.tech"]
FORBIDDEN = [
    "DELETE THIS SLIDE",
    "Keep it to a maximum of 10 slides",
    "Pick one of the 5 themes",
    "Give a short summary of what you built",
    "Add 1–2 screenshots",
    "Keep the layout simple and visual",
    "Explain why your solution is practical",
    "Keep your explanation short",
    "Team member names only",
    "[ Team name ]",
    "[ Live link ]",
    "[ Contact email ]",
    "07 / 07",
]

failures = []


def check(condition, message):
    if condition:
        print(f"  PASS  {message}")
    else:
        print(f"  FAIL  {message}")
        failures.append(message)


def slide_text(slide):
    chunks = []
    for shape in slide.shapes:
        if shape.has_text_frame:
            chunks.append(shape.text_frame.text)
    return "\n".join(chunks)


prs = Presentation(PPTX)
slides = list(prs.slides)
width = prs.slide_width
height = prs.slide_height

print("PPTX")
check(len(slides) == EXPECTED_SLIDES, f"slide count is {len(slides)} (<= {EXPECTED_SLIDES})")

for index, slide in enumerate(slides, start=1):
    text = slide_text(slide)
    label = f"slide {index:02d}"

    for marker in HEADER_MARKERS:
        check(marker in text, f"{label} keeps official header text {marker!r}")

    pictures = [s for s in slide.shapes if s.shape_type == 13]
    check(len(pictures) >= 2, f"{label} keeps its official logo images ({len(pictures)} pictures)")

    check(f"{index:02d} / {EXPECTED_SLIDES:02d}" in text, f"{label} page number reads {index:02d} / {EXPECTED_SLIDES:02d}")

    for forbidden in FORBIDDEN:
        check(forbidden not in text, f"{label} has no template instruction {forbidden!r}")

    for shape in slide.shapes:
        if shape.left is None or shape.top is None:
            continue
        right = shape.left + (shape.width or 0)
        bottom = shape.top + (shape.height or 0)
        inside = (
            shape.left >= -Emu(1)
            and shape.top >= -Emu(1)
            and right <= width + Emu(1)
            and bottom <= height + Emu(1)
        )
        if not inside:
            check(False, f"{label} shape {shape.name!r} sits outside the slide bounds")

print("\nCONTENT")
joined = "\n".join(slide_text(slide) for slide in slides)
for fact, label in [
    (PRODUCTION, "production URL"),
    (REPOSITORY, "repository URL"),
    (ARTIFACT_ID, "verified Decision Artifact ID"),
    ("17,357", "observation count"),
    ("1,851", "market count"),
    ("854", "commodity count"),
    ("198,964.97", "winning net realization"),
    ("188,462.19", "runner up net realization"),
    ("10,502.78", "net realization gap"),
    ("18 / 18 checks passed", "artifact verification result"),
    ("Deterministic economics", "economics slide"),
    ("Adaption", "Adaption partner tool"),
    ("OxCode", "OxCode partner tool"),
]:
    check(fact in joined, f"deck states {label}")

print("\nREQUIRED WORDING")
for sentence, label in [
    ("Local Business & Commerce", "the exact official theme label"),
    ("Best Use of Adaption", "the Adaption sponsor track"),
    ("Best Build with OxCode", "the OxCode sponsor track"),
    (
        "Freight grows with distance, while other seller borne costs vary by destination "
        "and applicable charges.",
        "the problem slide cost sentence",
    ),
    (
        "Many price portals surface price observations but leave seller borne costs to the user.",
        "the problem slide competitor sentence",
    ),
    (
        "Money is stored in integer paise and percentage charges are integer basis points, so "
        "ranking is exact and reproducible. Nothing is recalculated in the browser.",
        "the solution slide integer paise sentence",
    ),
    (
        "Top two of four ranked routes",
        "the economics slide states how many routes were ranked",
    ),
    (
        "Lasalgaon returns INR 10,502.78 more than Manmad: INR 100 more per quintal and 24 km less freight.",
        "the economics slide narrative",
    ),
    (
        "The scenario lab recalculates what if scenarios without mutating the baseline.",
        "the live demo scenario sentence",
    ),
    ("Not recorded \u2014 see demo-script.md", "the honest demo video state"),
    ("ASK \u00b7 golden question, completed run", "the Ask screenshot caption"),
    (
        "Every displayed figure is traceable to the captured snapshot, deterministic formulas, "
        "or named assumptions, with the snapshot hash recorded.",
        "the traceability statement",
    ),
]:
    check(sentence in joined, f"deck states {label}")

print("\nUNSUPPORTED CLAIMS")
for claim, label in [
    ("AgriTech", "no AgriTech suffix on the official theme"),
    ("real time", "no real time data claim"),
    ("real-time", "no real-time data claim"),
    ("road distance", "no claim that Haversine is road distance"),
    ("youtube.com", "no invented demo video link"),
    ("youtu.be", "no invented demo video link"),
]:
    check(claim not in joined, f"deck has {label}")

print("\nHYPERLINKS")
links = []
for slide in slides:
    for shape in slide.shapes:
        if not shape.has_text_frame:
            continue
        for paragraph in shape.text_frame.paragraphs:
            for run in paragraph.runs:
                if run.hyperlink and run.hyperlink.address:
                    links.append(run.hyperlink.address)
check(f"https://{PRODUCTION}" in links, "production URL is a working hyperlink")
check(f"https://{REPOSITORY}" in links, "repository URL is a working hyperlink")

print("\nPDF")
document = pymupdf.open(PDF)
check(document.page_count == len(slides), f"PDF has {document.page_count} pages matching the deck")
for index, page in enumerate(document, start=1):
    text = page.get_text().strip()
    check(len(text) > 80, f"PDF page {index:02d} carries text ({len(text)} chars)")
    check(page.rect.width > page.rect.height, f"PDF page {index:02d} is landscape 16:9")
    check("KARMA ENTERPRISES" in text, f"PDF page {index:02d} keeps the official header")
pdf_text = "\n".join(page.get_text() for page in document)
check(PRODUCTION in pdf_text, "PDF contains the production URL")
check(REPOSITORY in pdf_text, "PDF contains the repository URL")

print()
if failures:
    print(f"FAILED {len(failures)} checks")
    sys.exit(1)
print("ALL DECK CHECKS PASSED")
