# MandiPilot v2

MandiPilot helps a seller compare estimated returns across Maharashtra markets. It ranks selected markets by an illustrative planning net: observed sale value less estimated seller costs and cross-crop proxy adjustments. It does not forecast prices or guarantee a payout.

## Live product and source

- Production: https://mandipilot-v2.vercel.app
- Repository: https://github.com/Swapneel-Sethi/mandipilot-v2
- Current production development branch: `arena/90483448-mandipilot-v2`. The repository's `master` branch may differ; check the deployed commit before presenting or submitting.

## Guided selling journey

1. Open `/ask` (labelled **Compare markets**).
2. Select an available commodity and variety, enter the quantity in quintals, and select an origin district. The list includes only commodities with at least two distinct mapped markets sharing a price date and grade in the active snapshot.
3. The app prefers eligible markets in the origin district, otherwise it looks across Maharashtra. It compares up to four closest eligible markets using straight-line distance and ranks those candidates by estimated seller net. It does not claim to rank every market.
4. The results show observation date, grade, estimated seller costs and net. A negative net is shown as an estimated loss, not hidden or treated as an error.
5. Open the decision link for the same 12 seller-paid cost estimates and ranking. The planning layer is recalculated after verifying the baseline artifact; it is not part of the artifact JSON, and its ranking may differ from the baseline. The artifact is saved in browser local storage and re-verified on the server; a different browser or cleared storage cannot open that local artifact.

The origin is a mapped district reference locality, not a farm coordinate. Commodity availability changes when the active snapshot changes; the form refreshes its list if the snapshot changes between selection and submission.

## Data and limitations

Prices are dated observations, not live quotes. The scheduled/on-demand refresh tries the Government of India data.gov.in AGMARKNET API and may use a **third-party AGMARKNET mirror** as a fallback. The active source and method are displayed on `/ask`, `/sources`, and `/api/sources`; do not describe a mirror result as a direct government API response. Runtime reads a validated active Blob snapshot when available and falls back to the bundled snapshot if it cannot be loaded. Refreshes and active data coverage can change the available commodities, markets and dates.

The repository validates the snapshot schema, references, and canonical snapshot SHA-256 on load. A source hash is recorded; the original source payload is not retained and cannot be independently re-hashed on load. Coordinates are sourced from OpenStreetMap and can be locality or administrative-area proxies, not verified market entrances. Unless an OSRM routing service is configured, distances are Haversine straight-line estimates, not road distances. Freight and some charges are assumptions, not market quotes. The guided comparison subtracts exactly 12 listed estimates from gross sale value: commission, yard handling, weighing, bags, grading, first-mile carting, farm loading, freight, holding rent, market fee, brokerage and other yard charges. This is an illustrative **all-seller-pays** scenario, not a statement of actual legal incidence. In Maharashtra commission and market fee may be buyer-borne. Brokerage may overlap commission; farm and yard services, and the assumed first-mile and district-to-market legs, may overlap. Bag price is a prorated 50 kg jute-bag listing, first-mile carting extrapolates a local-transport study, and rent assumes one day prorated from a monthly dry-warehouse tariff. Freight can be zero when the mapped district reference coincides with the market; the actual farm location is unknown. Prices and services vary, and none are local quotes. Taxes, payment discounts, transit loss and cultivation costs are not included in this 12-item scenario.

See `/sources` and `/api/sources` for the active snapshot identity, source and limitations. The bundled data file's national totals are not the active Maharashtra counts and must not be presented as current production coverage.

## Routes

| Route | Purpose |
| --- | --- |
| `/` | Overview of the active snapshot and selling economics |
| `/ask` | Guided commodity, quintal and district comparison form |
| `/decision/[id]` | 12-cost planning report from a verified locally stored baseline |
| `/sources` | Source, snapshot, methodology and assumptions |
| `/api/guided-compare` | GET comparable options; POST a snapshot-bound guided comparison |
| `/api/markets` | Validated market and price observations |
| `/api/compare` | Deterministic comparison for explicit destinations |
| `/api/scenario` | What-if calculation against a verified baseline |
| `/api/sources` | Active snapshot provenance and coverage |
| `/api/agent` | Optional legacy agent API; not the guided `/ask` interface |

There is no `/markets` page. The guided comparison does not require an LLM key.

## Development and verification

Requires a recent Node.js release with native TypeScript stripping (Node 22.18+ or Node 24) and npm.

```sh
npm ci
npm test
npm run typecheck
npm run lint
npm run build
npm run dev
```

`scripts/audit-guided-options.ts` exercises every listed commodity for every listed origin at small, ordinary and maximum supported quantities against the bundled snapshot. Optionally pass a schema-valid, hash-matching captured snapshot file to audit a different snapshot. The bundled snapshot is not a substitute for testing the currently deployed snapshot.

Font files are installed with npm, so the build does not need Google Fonts. Optional integrations and refresh credentials belong in the server environment, never in the repository. See `data/README.md` and `submission/demo-script.md` for data and presentation notes.
