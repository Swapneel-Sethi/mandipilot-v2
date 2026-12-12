# MandiPilot v2 — demo shot list

Exact screen sequence for the 3:00 demo. Production only. No local environment,
no slides during the demo, no pre-recorded footage.

| # | Clock | Route | Action | What must be on screen | Why it is here |
|---|---|---|---|---|---|
| 1 | 0:00–0:20 | `/` | Land, do not scroll | Product shell, snapshot date visible | Establishes a real product, not a mock |
| 2 | 0:20–0:40 | `/ask` | Open page, leave the field focused | Prompt field, tool surface | Shows the agent entry point |
| 3 | 0:40–1:15 | `/ask` | Type the golden question, submit, wait for completion | Tool call chips, then the answer | Proves the agent orchestrates deterministic tools |
| 4 | 0:40–1:15 | `/ask` | Point at a tool result panel | Authoritative values from the tool, not the prose | Proves the model is not numerically authoritative |
| 5 | 1:15–1:25 | `/decision/[id]` or `/markets` | Open the verified decision | Recommendation, rank, artifact ID | The decision, not a chat answer |
| 6 | 1:25–1:45 | Decision page | Point at the ranked candidate rows | Amrawati 2,100/qtl → net 184,717.58 · Manmad 2,000/qtl → net 188,462.19 | The entire thesis in two rows |
| 7 | 1:45–1:55 | Decision page | Scroll to verification | 18 checks, all passed, evidence medium | Verification is visible, not claimed |
| 8 | 1:55–2:05 | Decision page | Click **Copy JSON** | Button, then the small "Copied" status | The new action, working |
| 9 | 2:05–2:20 | `/sources` | Open page, point at snapshot identity | Source ID, captured timestamp, SHA-256, 17,357 observations | Provenance is a surface |
| 10 | 2:20–2:35 | `/sources` | Point at coverage and assumptions | 173 resolved / 1,678 unresolved, 12 assumptions | Honest about coverage gaps |
| 11 | 2:35–3:00 | `/` | Return to home, stop | Product shell | Clean close |

## Camera and capture notes

- 1920×1080 or higher. Browser at 100% zoom, no bookmarks bar.
- One browser window, one tab at a time. Close devtools.
- Cursor visible. Move it deliberately, never circle.
- No mouse jiggle while talking.
- Do not open a terminal during the demo.
- Do not show `.env`, the Vercel dashboard, or any key material.

## Timing discipline

| Segment | Budget | Hard stop |
|---|---|---|
| Problem | 20s | 0:20 |
| Ask entry | 20s | 0:40 |
| Golden question | 35s | 1:15 |
| Net realization | 30s | 1:45 |
| Verification and Copy JSON | 20s | 2:05 |
| Provenance | 30s | 2:35 |
| Close | 25s | 3:00 |

If the agent run has not completed by 1:15, cut to the fallback in
`demo-script.md` and continue from shot 5. Never let the demo run past 3:00.

## What not to show

- The raw model prose as if it were the answer. It is explanation.
- Any number typed by hand into the UI as a "result".
- Any invented comparison. The two markets in shot 6 are a live production
  result and must be re-run, not re-typed.
- A slide deck in place of the product.

## Recording status

No screen recording was produced for this submission. The environment used to
prepare the submission has no browser automation or screen capture facility, so
no video file exists and none is claimed. This shot list plus `demo-script.md`
is the reproducible path to the recording.
