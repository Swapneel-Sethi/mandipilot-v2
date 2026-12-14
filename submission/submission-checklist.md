# MandiPilot v2 — submission checklist

Rack It Up 2026. Every line below was executed, not assumed. Results are the
actual output of the verification run performed on 2026-12-13. The repository
was then synchronized to its final commit below; no code or tests were changed
after that verification run.

Current repository HEAD: `bfa20b8647968aa6777f6753901adaacf04d43d1`
Final synchronization commit: `bfa20b8647968aa6777f6753901adaacf04d43d1`
Current reported test count: 861 tests, 861 pass, 0 fail

## Repository

| Check | Command / source | Result |
|---|---|---|
| Public repository exists | https://github.com/Swapneel-Sethi/mandipilot-v2 | Reachable |
| Branch is `master` | `git branch -vv` | `master`, tracking `origin/master` |
| Remote | `git remote -v` | `https://github.com/Swapneel-Sethi/mandipilot-v2.git` |
| Copy JSON commit on GitHub | `git ls-remote --heads origin` | `d04d31935523bf62fe206701b477a92b5104bd56` pushed |
| Agent fix commit on GitHub | `git ls-remote --heads origin` | `010c8f0005d97de1048f4a566e65da5353f78f79` pushed |
| Working tree clean | `git status` | Clean |
| No history rewritten | Manual review | No amend, squash, rebase, reset, or force push |
| No secrets committed | Repository scan for key material | None found; `.env*` gitignored |

## Verification

| Check | Command | Result |
|---|---|---|
| Test suite | `npm run test` | 861 tests, 861 pass, 0 fail |
| Typecheck | `npm run typecheck` | exit 0, no output |
| Lint | `npm run lint` | exit 0, 0 findings |
| Production build | `npm run build` | Compiled, TypeScript finished, 14 routes |
| New Copy JSON tests | `node --test tests/decision-artifact-copy.test.ts` | 6 of 6 pass |
| New agent orchestration tests | `node --test tests/agent-orchestration.test.ts` | 5 of 5 pass |

## Deployment

| Check | Result |
|---|---|
| Vercel project | `mandipilot-v2` |
| Production alias | https://mandipilot-v2.vercel.app |
| Deployment status | Ready |
| Deployment source | Clean working tree at the pushed `master` head |
| Homepage responds | 200 |
| Ask page responds | 200 |
| `GET /api/sources` | 200, official source ID present |
| `GET /api/markets` | 200, observations returned |
| `POST /api/compare` | 200, verified Decision Artifact |
| `POST /api/scenario` | 200, verified deltas, baseline unchanged |
| Tampered baseline | Refused, 400 |
| `POST /api/agent` | 200, SSE stream, completes with an artifact |
| Copy JSON in deployed bundle | Present in the shipped client chunk |

## Production QA

| Check | Result |
|---|---|
| Automated production checks | 31 of 31 pass |
| Golden journey completes | Yes, with a verified Decision Artifact |
| Unknown market rejected | 404 `UNKNOWN_MARKET` |
| Invalid quantity rejected | 400 `INVALID_REQUEST` |
| Single destination rejected | 400 `INVALID_REQUEST` |
| Adversarial prompt cannot invent numbers | Model prose contains no digits |
| No key material in the event stream | Clean |
| Buyer borne excluded from seller net | Invariant holds |

## Presentation

The submission deck is built from the official template, not from a custom design.

| Check | Result |
|---|---|
| Source template | `RackItUp-2026-PPT-Template.pptx`, read only, never modified |
| Build | `python submission/build-official-deck.py` |
| Deck | `submission/MandiPilot-Rack-It-Up-2026.pptx`, 10 slides |
| PDF | `submission/MandiPilot-Rack-It-Up-2026.pdf`, 10 pages, exported from that PPTX |
| Slides | Official cover, five official sections, thank you, plus three added slides for the economics comparison, the production screenshots and the Decision Artifact |
| Branding | Official header, logos, footer, palette, type scale and page numbering kept on every slide |
| Template instructions slide | Deleted, as the template itself requires |
| Ask screenshot | A completed golden-journey run captured from the live `/ask` page: the question, `Analysis complete`, three deterministic tool calls, the recommended route with real figures, and the Decision Artifact link |
| Verification | `python submission/verify-deck.py` → 257 checks, all passed |
| Required wording | The verifier asserts the exact theme, sponsor tracks, problem, solution, scenario and traceability sentences, so a rebuild cannot silently regress them |
| Economics slide | States that it compares two candidate routes, and does not claim those two routes are the complete candidate set |

## Submission pack

| File | Status |
|---|---|
| `submission/demo-script.md` | Present, 3:00 timed |
| `submission/demo-shot-list.md` | Present, 11 shots |
| `submission/judge-notes.md` | Present, verified figures |
| `submission/submission-checklist.md` | This file |
| `submission/MandiPilot-Rack-It-Up-2026.pptx` | Present, 10 slides, built from `RackItUp-2026-PPT-Template.pptx` |
| `submission/MandiPilot-Rack-It-Up-2026.pdf` | Present, 10 pages, exported from that PPTX |
| `submission/assets/` | Production screenshots used in the deck |
| `submission/build-official-deck.py` | Rebuilds the deck from the official template |
| `submission/capture-ask-screenshot.mjs` | Recaptures the production Ask screenshot from the live site, and refuses to write anything unless the run completes |
| `submission/verify-deck.py` | Deck and PDF verification |
| `README.md` | Live product, golden journey, submission pack, limitations |

## Honesty checks

| Check | Result |
|---|---|
| Screenshots fabricated | No. The deck's two screenshots are headless Chrome captures of the live production deployment, taken on 2026-12-13 |
| Ask screenshot content | The live page as it actually responded: real tool calls, real route figures, real Decision Artifact ID. Nothing was typed into the image afterwards |
| Statistics invented | None. Every figure is from the live API or the snapshot metadata |
| Test results invented | No. Results above are the run output |
| Video claimed | No. No recording exists and none is claimed |
| "Real time" claimed | No. The snapshot is described as captured |
| Coverage claimed complete | No. 173 of 1,851 markets resolved, stated explicitly |

## Remaining human actions

These cannot be performed by an automated agent:

1. Submit the entry on the Rack It Up 2026 submission form, if one is required.
2. Record the demo video from `demo-shot-list.md`, if a video is required. No
   recording facility was available in this environment.
3. Confirm the hackathon's eligibility window against the first commit date
   (2026-12-07). The history was not altered to fit any window.
4. Optional: connect the Vercel project to GitHub so future pushes deploy
   automatically. It is currently deployed from the CLI.
