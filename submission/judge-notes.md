# MandiPilot v2 — judge notes

Everything here is verifiable from the public repository and the live production
deployment. Where a claim has a limit, the limit is stated next to it.

- Production: https://mandipilot-v2.vercel.app
- Repository: https://github.com/Swapneel-Sethi/mandipilot-v2
- Branch: `master`

---

## 1. What the product does

MandiPilot compares candidate mandi destinations on **seller net realization**
after seller borne costs, rather than on headline modal price.

```
seller net realization = gross sale value − seller borne costs
gross sale value       = observed selected price × quantity
```

Buyer borne charges are tracked separately and excluded from seller net.

## 2. The verified demonstration case

Request against production `POST /api/compare`:

```json
{
  "originMarketId": "mkt-maharashtra-nashik-apmc-nasik-210c732adc",
  "commodityId": "cmd-onion-red-4d86651905",
  "quantityKg": 10000,
  "quantityUnit": "kg",
  "destinationMarketIds": [
    "mkt-maharashtra-amarawati-amrawati-frui-veg-market-7a6840251b",
    "mkt-maharashtra-nashik-apmc-manmad-98cb8669b5"
  ],
  "priceSelection": { "field": "modal", "grade": "Local" }
}
```

Result, read from the live response:

| | Amrawati (Frui & Veg. Market) | APMC Manmad |
|---|---:|---:|
| Modal price | INR 2,100.00 / qtl | INR 2,000.00 / qtl |
| Distance | 425.9 km | 72.9 km |
| Seller borne cost | INR 25,282.42 | INR 11,537.81 |
| **Seller net realization** | **INR 184,717.58** | **INR 188,462.19** |
| Rank | 2 | 1 |

The market quoting 100 rupees per quintal more returns **INR 3,744.61 less** to
the seller. Decision Artifact ID:
`mpd1_eAEWXVNJNvaYFmm4AdeWt1KNQDwyjLUrr_BP1AOf8WE`.
Verification: 18 of 18 checks passed. Evidence level: medium.

## 3. Where the numbers come from

| Field | Value |
|---|---|
| Dataset | Current Daily Price of Various Commodities from Various Markets (Mandi) |
| Publisher | Ministry of Agriculture and Farmers Welfare, Department of Agriculture and Farmers Welfare |
| Source ID | `src-ogd-agmarknet-daily-mandi` |
| Source URL | `https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070` |
| Snapshot captured | `2026-12-11T14:44:38.907Z` |
| Observation date | `2026-12-11` |
| Observations | 17,357 |
| Markets | 1,851 |
| Commodities | 854 |
| Snapshot SHA-256 | `758eadea6852dc7de55dd0a9e136ed0958c0e952c83d224d2a5c12763b7cac15` |

**This is a captured snapshot, not a live feed.** Runtime price APIs are not
called. The snapshot hash is verified when the repository loads. The product does
not claim real-time pricing anywhere in its UI or copy.

Coordinates: 173 of 1,851 markets are resolved, from OpenStreetMap Nominatim,
with attribution and licence recorded in `data/market-locations.json`. 1,678
markets remain unresolved and are refused rather than guessed. Distance is
Haversine great-circle estimation, **not** road distance, and no routing API is
called.

## 4. Determinism boundary

| Layer | Authority |
|---|---|
| Price observation | Snapshot (official, hashed) |
| Route economics | `lib/economics/route.ts`, integer paise |
| Ranking | `lib/economics/compare.ts`, declared tie-break policy |
| Scenario | `lib/economics/scenario.ts` |
| Artifact identity | `lib/decision/artifact.ts`, SHA-256, content addressed |
| Verification | `lib/decision/artifact.ts`, 18 deterministic checks |
| Model | Tool selection and explanation only |

What the model can never do:

- introduce a price, cost, distance, ranking, net realization or scenario value
- reconstruct a Decision Artifact from its own prose
- override a tool result

How that is enforced:

- Every numeric literal in model prose is replaced with `the deterministic value`
  before it reaches the browser (`sanitizeAgentExplanation`), including
  incremental stream deltas.
- Authoritative figures are rendered from tool result displays, not from prose.
- Tool arguments and tool results are schema validated on both sides.
- Unknown tool names are rejected.
- A browser supplied Decision Artifact is re-verified server side before use; a
  failed verification ends the turn with `INVALID_PREVIOUS_ARTIFACT`.

## 5. Agent architecture

```
Question → /api/agent → Adaption Responses API → MandiPilot tool
        → existing deterministic engine → schema validated result
        → Adaption explanation → SSE stream → Ask UI
```

Registered tools, unchanged by this submission: `search_markets`,
`calculate_route`, `compare_routes`, `run_scenario`, `get_assumptions`,
`get_provenance`.

The agent is an orchestration and explanation layer over the deterministic
engines. It is not a calculation layer.

### Defect found and fixed during submission preparation

The flagship question completed in only **1 of 4** observed production runs,
ending in `TOOL_LOOP_LIMIT` without a Decision Artifact.

Root cause, established from the actual tool results rather than from a guess:
`search_markets` matched text as an exact substring, so the plural a user
actually says ("onions") returned `NO_PRICE_OBSERVATION` against the canonical
commodity name "Onion". The model then re-searched until the step budget ran out.

Fix, inside the existing orchestration layer only: plural tolerant substring
matching, deterministic guidance to call `compare_routes` after a successful
search, an explicit where-to-sell order in the system instructions, and a tool
budget with enough headroom. Tool contracts, the Adaption endpoint, the
economics, the assumptions, the snapshot, and the Decision Artifact schema were
not changed.

After the fix: **4 of 4** observed runs completed with a verified Decision
Artifact, and the same question completes in production.

## 6. Verification

Eighteen deterministic checks run on every artifact, including: payload schema,
candidate set, request reconciliation, recommendation identity and rank, ranking
policy, snapshot price evidence, price selection ambiguity, route arithmetic,
buyer borne exclusion, coordinate provenance, snapshot provenance, assumption
provenance, evidence grade, recommendation rationale, recommendation evidence,
and unresolved markets.

The UI does not trust browser storage because JSON exists. Artifacts and scenario
responses are revalidated before rendering, and failures render explicit states
instead of partially recovered data.

A tampered baseline sent to `/api/scenario` is refused.

## 7. Copy Decision Artifact JSON

The verified Decision Artifact view carries a **Copy JSON** action.

- It serializes the exact artifact object the deterministic runtime produced and
  verification accepted, through one serializer: `JSON.stringify(artifact, null, 2)`.
- It does not derive, recalculate, or reshape anything.
- It is disabled when no artifact is available, and it is rendered only inside
  the verified report.
- Success shows a small "Copied" status; a clipboard rejection shows "Copy
  failed" with no error detail.
- It uses the existing `Button` component and the existing type scale. No new
  visual language.

## 8. Evidence from this submission run

| Check | Result |
|---|---|
| `npm run test` | 861 tests, 861 pass, 0 fail |
| `npm run typecheck` | `tsc --noEmit` exit 0 |
| `npm run lint` | eslint exit 0, 0 findings |
| `npm run build` | Next.js production build succeeded, 14 routes |
| Production QA | 31 of 31 checks against the live deployment |

The production QA pass covered: home, Ask, markets API, sources API, the golden
comparison, artifact economics invariants, buyer borne exclusion, provenance,
evidence and verification, content addressed ID, candidate ranking, unknown
market rejection, invalid quantity rejection, single-destination rejection,
scenario calculation, tampered baseline rejection, agent golden journey, agent
tool usage, absence of raw numbers in prose, absence of key material in the
stream, an adversarial prompt attempting to force invented numbers, and the
presence of the Copy JSON action in the deployed bundle.

## 9. Known limitations

- The snapshot is captured, not live. One observation date.
- Coordinate coverage is 173 of 1,851 markets; the rest are refused.
- Haversine distance is not road distance.
- Several commercial cost rates are model or benchmark assumptions, not
  destination-specific schedules.
- Storage cost can remain unquantified because the registry uses a zero sentinel.
- The product does not forecast prices and does not guarantee future realization.
- The Ask agent requires the server side `ADAPTION_API_KEY`. Without it, Ask
  reports that the runtime is not configured instead of inventing a
  recommendation.
- `/history` exists as a route; no complete local history browser is implemented.

## 10. Repository history

The repository history was preserved exactly as it was. No commit was amended,
squashed, rebased, reset, or force pushed during this submission.

Facts, stated plainly so that reviewers can judge them:

- First commit `cf08ef5` is dated 2026-12-07.
- `master` contains the full history: 8 commits before this submission's work,
  plus the OxCode Copy JSON commit and the agent fix.
- The public remote was at `33bc3d8` before this submission; that commit is
  historical. The current `master` head is `bfa20b8647968aa6777f6753901adaacf04d43d1`.

Nothing about the history has been altered to make it look different from what
it is.

## 11. Attribution

The Copy JSON action and the agent reliability fix were implemented with OxCode,
recorded in the commit trailers. Commit authorship is unchanged.
