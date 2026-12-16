# MandiPilot v2

Agricultural commerce intelligence. Compare market routes on net realization, not headline price.

MandiPilot helps a seller compare candidate mandi destinations using observed market prices and a deterministic cost model. It is built for agricultural commerce reviewers, farmers, traders, and analysts who need to know what remains after selling costs rather than only which market shows the highest headline price. A route with a high modal price can still return less money after freight, commission, market charges, labour, and handling. Trust comes from explicit provenance, versioned assumptions, deterministic arithmetic, evidence verification, and verified Decision Artifacts rather than unsupported narrative claims. MandiPilot is not a forecasting product.

## Live product

| Field | Value |
|---|---|
| Production | <https://mandipilot-v2.vercel.app> |
| Repository | <https://github.com/Swapneel-Sethi/mandipilot-v2> |
| Branch | `master` |
| Submission | Rack It Up 2026 |

The production deployment is built from the `master` branch of the public repository.

## The problem

A farmer with a load ready to sell usually sees one number per market: the modal price. That number is not what the farmer keeps. Freight, commission, market charges, labour, and handling are deducted after the sale, and they differ by destination and by distance. A market quoting the highest price can still leave the seller with less money than a nearer market quoting less.

MandiPilot answers the question the seller actually has, which is where the load should go, and it answers it in seller net realization after the seller borne costs that the model can defend.

## Golden journey

The reference question is:

```text
I have 10 tonnes of onions in Nashik. Where should I sell?
```

The journey through the product:

1. `/ask` sends the question to the agent runtime.
2. The agent calls `search_markets` to resolve canonical market and commodity IDs from the validated snapshot.
3. The agent calls `compare_routes`, which runs the existing deterministic route and comparison engines.
4. The verified Decision Artifact is returned and the Ask surface links to `/decision/[id]`.
5. The Decision Artifact page shows the recommendation, the ranked candidates, cost composition, evidence, and verification results.
6. The Copy JSON action copies the exact verified artifact object.
7. The scenario lab recalculates what-if values without mutating the baseline decision.

The same comparison is reachable without the agent from `/markets`, which is useful when the reviewer wants to confirm that the agent and the deterministic engine agree.

## Core architecture

The current implementation follows this chain:

```text
Repository / validated snapshot
-> deterministic economics
-> comparison + evidence verification
-> Decision Artifact
-> scenario engine
-> agent tool boundary
-> Ask UI
```

Market prices are observed snapshot data. Economics are deterministic. LLM output through the Ask agent is explanation and orchestration only; it is not the authority for monetary values. Decision Artifacts are verified before rendering. Scenario runs are temporary what-if results and do not mutate the baseline decision.

## Current implementation status

Implemented at this checkpoint:

- Validated market snapshot with schema, identity, and hash checks
- Market repository and price observation access
- Cached coordinate registry with resolved and unresolved markets
- Versioned assumption registry
- Deterministic route economics
- Route comparison with tie-break policy
- Evidence verification
- Scenario engine with price, freight, and storage overrides
- Decision Artifact v1.1.0
- Markets explorer
- Overview analytics
- Decision Artifact page with cost composition and scenario lab
- Copy Decision Artifact JSON action on the verified Decision Artifact view
- Sources page with provenance, assumptions, methodology, and limitations
- Ask agent runtime over the Adaption Responses API with deterministic function tools
- Local browser Decision Artifact storage and verification

Implemented routes:

| Route | Status |
|---|---|
| `/` | Overview analytics using validated data |
| `/decision/[id]` | Verified Decision Artifact view, costs, and scenario lab |
| `/sources` | Provenance, assumptions, methodology, and limitations |
| `/ask` | Agent command surface over deterministic MandiPilot tools |

APIs:

| API | Purpose |
|---|---|
| `/api/markets` | Validated market observations |
| `/api/compare` | Deterministic route comparison and Decision Artifact |
| `/api/scenario` | Deterministic scenario calculation against a verified artifact |
| `/api/sources` | Snapshot provenance, coverage, and methodology |
| `/api/agent` | Server-sent-event Ask runtime using Adaption and MandiPilot tools |

Not implemented at this checkpoint:

- Live price fetching
- Price forecasting
- Maps
- Authentication
- Cloud history
- Mobile app
- Multilingual support
- PDF export
- Collaboration

## Data provenance

The application uses a captured official snapshot. It is not live, not real time, not streaming, and not continuously updated. Runtime price APIs are not called.

Current validated snapshot metadata:

| Field | Value |
|---|---|
| Dataset | Current Daily Price of Various Commodities from Various Markets (Mandi) |
| Publisher | Ministry of Agriculture and Farmers Welfare, Department of Agriculture and Farmers Welfare |
| Source ID | `src-ogd-agmarknet-daily-mandi` |
| Source URL | `https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070` |
| Source method | `official_api` |
| Snapshot capturedAt | `2026-12-11T14:44:38.907Z` |
| Source updatedAt | `2026-12-11T14:00:49Z` |
| Snapshot schema version | `1.0.0` |
| Snapshot SHA-256 | `758eadea6852dc7de55dd0a9e136ed0958c0e952c83d224d2a5c12763b7cac15` |
| Source payload SHA-256 | `e658dd2eb6d34bc12a7f150ee2d62218dfd13b2d4e7aa17a86255a00527e8583` |
| Observation date coverage | `2026-12-11` |
| Observation count | `17,357` |
| Snapshot market count | `1,851` |
| Snapshot commodity count | `854` |
| Observed grade count | `14` |

Ingestion follows this process:

```text
official source
-> fetch
-> validate
-> normalize
-> reject invalid rows
-> preserve grade
-> canonicalize
-> SHA-256 hash
-> immutable validated snapshot
```

The source payload hash is recorded, but the raw source payload is not retained for independent rehashing. The snapshot hash is verified against the canonical validated snapshot content during repository loading.

## Price semantics

Prices are observed fields from snapshot observations:

- Minimum price
- Modal price
- Maximum price
- Grade
- Observation date
- Quintal-based pricing

A modal price is an observed recorded price, not a prediction. Minimum and maximum are also observed values. Multiple grade records remain separate observations. For example, Jamkhed and red gram expose `FAQ` and `Non-FAQ` as distinct grade records, so explicit grade selection exists rather than collapsing or averaging grades.

## Economics methodology

The deterministic model is intentionally simple to audit:

```text
Gross sale value
= observed selected price x quantity

Seller net realization
= gross sale value - seller borne costs
```

Buyer borne charges are tracked separately and excluded from seller net realization.

Key model rules:

- Money is integer paise.
- Percentage charges are integer basis points.
- Route distance uses validated coordinates and Haversine great-circle estimation.
- Freight uses a named benchmark assumption.
- Commercial market charges can use official market schedule inputs.
- Scenario overrides support destination price, freight rate, and storage days.
- Break-even price uses `minimal_integer_price_meeting_target`.
- Break-even freight uses `maximal_integer_freight_meeting_target`.

Economics are not recalculated in React. User interfaces read verified route results, Decision Artifacts, and scenario responses.

## Assumption methodology

Assumptions are versioned, sourced, payer-aware, scope-aware, classified by evidence kind, and exposed with `appliesTo` metadata. There are 12 current assumptions in the validated registry.

Major evidence classifications:

| Classification | Meaning |
|---|---|
| Official market schedule | Rate taken from a named official market schedule |
| Official benchmark | Rate or loss factor taken from a named official benchmark source |
| Model assumption | Registry model value, not an observed per-market charge |

Supervision wording is explicit:

- Supervision model rate: 5 bps
- Statutory ceiling: 10 bps

The 5 bps value is the applied model rate supported by the Maharashtra Directorate of Agricultural Marketing guidance. The 10 bps value is the statutory ceiling under Maharashtra APMC Act 1963 s.34A(2), as amended by Maharashtra Act 27 of 2022. The model rate is not described as the statutory ceiling.

Lasalgaon APMC market schedule values are applied only where the official schedule explicitly establishes commodity applicability. These market-specific values are NOT reused as general Maharashtra rates for other destinations. The market snapshot does not contain destination-specific commercial cost schedules.

## Geography

Bundled snapshot coordinate coverage (the refreshed live snapshot can differ):

| Scope | Markets | Resolved | Unresolved |
|---|---:|---:|---:|
| Full snapshot | 1,851 | 180 | 1,671 |
| Maharashtra | 183 | 180 | 3 |

Fourteen additional reviewed locality proxies cover identities seen in refreshed snapshots, including Malegaon, Karad, Ahilyanagar, Digras, Akot, Amalner, Bhiwapur, Narkhed, Dhule, Dondaicha, Paithan, Partur, Satara and Pandharpur. They are not verified market premises.

Unresolved markets remain unresolved. The system does not guess coordinates or fabricate matches.

Distance currently uses Haversine great-circle estimation over validated coordinates. It is an estimated straight-line distance, not road routing distance. No runtime routing API is called.

Coordinates come from cached OpenStreetMap Nominatim geocoding. Attribution and license metadata are stored in `data/market-locations.json`. Runtime geocoding is disabled. Some legacy registry records labeled town centroids are actually administrative-boundary centroids and can be much less precise than market-yard locations. New routes disclose these as `administrative_area_centroid`; historical artifacts retain their original labels for verification.

`data/market-location-history.json` pins the registration generation and content hash of each primary and supplemental location. Do not backdate a newly reviewed identity to the date its coordinates were first captured. Registry updates must preserve historical records and deliberately update the immutable generation history, provenance support, and tests; unregistered or altered records fail closed at startup. Reviewed replacements are recorded separately in `data/market-location-corrections.json` and pinned in `data/market-location-correction-history.json`: Dhamangaon Railway now uses the Dhamangaon Railway town centroid, rather than a different Dhamangaon in Achalpur. Niphad and Vinchur submarkets of Lasalgaon, and the Saykheda submarket of Pimpalgaon Baswant, now use their own locality proxies rather than their parent-market centroids. These coordinates do not establish market-yard locations. Historical decisions retain their original coordinates for verification; scenarios whose selected route uses a corrected coordinate require a new comparison instead of silently recalculating the old baseline.

## Decision Artifact

Decision Artifact identity is deterministic and content addressed.

- Artifact version: `1.1.0`
- ID algorithm: SHA-256
- ID format: URL-safe `mpd1_` prefixed id
- Objective is identity bound
- Tie-break policy is identity bound
- Tampering causes verification failure
- Observed values and derived values are distinguished

The current objective is `maximize_seller_net_realization`.

Current tie-break policy, in order:

1. `higher_net_realization_paise`
2. `higher_net_paise_per_kg`
3. `lower_seller_borne_cost_paise`
4. `shorter_distance_metres`
5. `ascending_destination_market_id`

Example artifact ID from the current verified fixture:

`mpd1_i0WSO62wOnWUY9IwWQjyQ8TZOAM9dMqkoNWlTv2c-Z8`

Artifact schema `1.0.0` artifacts are not silently migrated to `1.1.0`. Identity semantics changed, so old artifacts fail verification rather than being reinterpreted.

## Verification philosophy

A result is considered verified only when deterministic checks pass:

- Schema validation
- Referenced market, commodity, and price evidence
- Arithmetic invariants
- Recommendation and ranking consistency
- Buyer borne exclusion from seller net
- Provenance references
- Decision Artifact ID recomputation
- Scenario verification where a scenario result is returned

The UI does not trust browser storage merely because JSON exists. Artifacts and scenario responses are revalidated before rendering. Failures show explicit states instead of partially recovered data.

## Limitations

Current limitations are:

- The snapshot is captured, not live.
- Current observed price coverage is one observation date.
- Bundled route coordinate coverage is much smaller than price-market coverage: 180 resolved coordinates versus 1,851 snapshot markets. Refreshed coverage differs.
- Haversine distance is not road distance.
- Some commercial cost assumptions are model or benchmark rates.
- Lasalgaon schedule rates are market-specific and commodity-specific; they are NOT reused for other markets.
- The supervision model rate is 5 bps and the statutory ceiling is 10 bps.
- Storage cost can remain unquantified because the storage registry uses the existing zero sentinel.
- MandiPilot does not forecast prices.
- MandiPilot does not guarantee future realization.
- MandiPilot does not verify destination-specific commercial charges unless the schedule is explicitly sourced.
- The Ask agent requires the server side `ADAPTION_API_KEY` name. Without it, Ask reports that the runtime is not configured instead of returning a recommendation.

## Submission pack

The Rack It Up 2026 submission material lives in `submission/`:

| File | Purpose |
|---|---|
| `submission/demo-script.md` | Three minute demo script against production |
| `submission/demo-shot-list.md` | Exact screen sequence and timing |
| `submission/judge-notes.md` | Technical claims, evidence, and known limits |
| `submission/submission-checklist.md` | Pre-submission verification list |
| `submission/MandiPilot-Rack-It-Up-2026.pptx` | Ten slide presentation, built from `RackItUp-2026-PPT-Template.pptx` |
| `submission/MandiPilot-Rack-It-Up-2026.pdf` | Same deck as PDF |
| `submission/assets/` | Production screenshots used in the deck, captured from the live deployment |
| `submission/build-official-deck.py` | Rebuilds the deck from the untouched official template |
| `submission/verify-deck.py` | Checks the deck and PDF against the official template and verified figures |

The presentation is not a custom deck. It is the official Rack It Up 2026 template
with its own cover, section slides and thank-you slide filled in, plus three added
slides for the economics comparison, the production screenshots and the Decision
Artifact. The template file itself is only ever read.

## Development

Requirements:

- Node 20 or newer, consistent with the repository's declared Node development types
- npm with lockfile support
- A local checkout of this repository

Install and verify:

```bash
npm install
npm test
npm run typecheck
npm run lint
npm run build
```

Run locally:

```bash
npm run dev
npm run start
```

Repository structure:

| Path | Purpose |
|---|---|
| `app/` | App Router pages and API routes |
| `components/` | UI, decision, markets, overview, shell, and design-system components |
| `lib/market/` | Snapshot schema, repository, identity validation |
| `lib/economics/` | Deterministic route, comparison, assumptions, and scenario engines |
| `lib/decision/` | Decision Artifact identity, schema, and verification |
| `lib/geo/` | Location registry parser and coordinate provenance schemas |
| `lib/format-money.ts` | Trusted integer paise display helpers |
| `data/` | Validated snapshot, location registry, assumptions, and geocoding cache |
| `scripts/` | Ingestion and coordinate build workflows |
| `tests/` | Node test suites for data, economics, artifacts, APIs, and component contracts |

## Agent runtime

The `/ask` route uses the Adaption Responses API as the orchestration and explanation layer. The default production API base is `https://api.prod.adaptionlabs.ai/api/v1`, so the Responses endpoint is `https://api.prod.adaptionlabs.ai/api/v1/responses`. The request flow is:

```text
User question
-> /api/agent
-> Adaption Responses API
-> MandiPilot deterministic function tool
-> existing deterministic engine
-> structured authoritative result
-> Adaption explanation
-> SSE stream
-> Ask UI
```

The server executes only these registered tools:

- `search_markets`
- `calculate_route`
- `compare_routes`
- `run_scenario`
- `get_assumptions`
- `get_provenance`

Tool arguments and results are schema validated. Unknown tool names are rejected. The tool loop sends `function_call_output` back to Adaption until a final answer is produced or the tool step limit is reached.

Streaming events include request start, tool call start, tool result, assistant text delta, completion, and error. Internal tool payloads and credentials are not exposed to the browser. Model prose is sanitized so numeric literals are replaced by `the deterministic value`; authoritative figures are rendered only from tool results.

The Ask UI may retain a conversation identifier and the latest verified Decision Artifact for the next turn. Browser data is transport only. The server re-runs `verifyDecisionArtifact` before using any browser supplied artifact for provenance or authoritative context.

Production requires the server side environment variable name `ADAPTION_API_KEY`. The key value is never committed, logged, rendered, or sent to the browser. Optional names are `ADAPTION_MODEL` and `ADAPTION_BASE_URL`.

## AI and agent disclosure

At this checkpoint, MandiPilot is not an autonomous AI decision maker. It is a deterministic commerce intelligence interface over validated evidence. The Ask route uses the Adaption model only to select registered tools and explain returned results. Monetary authority never comes from model-generated text. If the server side Adaption key is absent, the agent run reports that the runtime is not configured and does not invent a recommendation.