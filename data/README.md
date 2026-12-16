# Data documentation

This directory contains the validated inputs used by MandiPilot v2. The application consumes these files through schema-validated repositories and registries. The runtime loads a validated active snapshot from Blob when available, falling back to the bundled snapshot. The refresh service can fetch prices from the official API or a third-party mirror; runtime geocoding is disabled.

## Source of truth files

| File | Source of truth for | Editing rule |
|---|---|---|
| `data/market-snapshot.json` | Validated markets, commodities, sources, and observed price observations | Never edit manually. Regenerate with the ingestion workflow. |
| `data/market-locations.json` | Resolved coordinate provenance, coordinate precision, unresolved markets, coverage, and OSM attribution | Never edit manually. Regenerate with the coordinate workflow. |
| `data/assumptions.json` | Versioned economic assumptions, source metadata, limitations, payer, scope, and ranges | Never edit manually. Update through reviewed registry changes with a version bump. |
| `data/geocode-cache.json` | Cached geocoding build input used to avoid repeated Nominatim requests | Do not treat as the product-facing source of truth. Regenerate or reuse only through `npm run geocode:markets`. |

## Market snapshot

Bundled national snapshot metadata (not necessarily the active Maharashtra snapshot):

| Field | Value |
|---|---|
| Dataset | Current Daily Price of Various Commodities from Various Markets (Mandi) |
| Publisher | Ministry of Agriculture and Farmers Welfare, Department of Agriculture and Farmers Welfare |
| Source ID | `src-ogd-agmarknet-daily-mandi` |
| Source URL | `https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070` |
| Source method | `official_api` |
| Snapshot schema version | `1.0.0` |
| Snapshot capturedAt | `2026-12-11T14:44:38.907Z` |
| Source updatedAt | `2026-12-11T14:00:49Z` |
| Snapshot SHA-256 | `758eadea6852dc7de55dd0a9e136ed0958c0e952c83d224d2a5c12763b7cac15` |
| Source payload SHA-256 | `e658dd2eb6d34bc12a7f150ee2d62218dfd13b2d4e7aa17a86255a00527e8583` |
| Observation count | `17,357` |
| Snapshot market count | `1,851` |
| Snapshot commodity count | `854` |
| Observed grade count | `14` |
| Observation date coverage | `2026-12-11` |

The bundled snapshot is an immutable captured fallback, not live data. The runtime may serve a newer validated Maharashtra-scoped snapshot. Consult `/api/sources` for the active source, method, date and counts.

## Ingestion workflow

Market snapshot ingestion uses `scripts/ingest-market-data.ts`:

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

The ingestion script requires a local environment variable named `DATA_GOV_IN_API_KEY`. Never commit the key. The key value is not stored in this repository. The refresh service can use this key at runtime; if the official API is unavailable, a third-party mirror may be used.

Current ingestion rejection totals are not persisted in the snapshot. The application and documentation report this explicitly instead of inventing rejected-row counts.

## Validation and hashing

Snapshot validation covers:

- Snapshot schema and strict field types
- Unique market IDs, commodity IDs, source IDs, and observation IDs
- Unique market, commodity, date, and grade observation keys
- Valid observation references to markets, commodities, and sources
- Price order: minimum must not exceed modal, and modal must not exceed maximum
- Canonical snapshot SHA-256 compared against stored metadata

The source reference records a source hash; for refreshes this is derived from normalized rows and is not necessarily a hash of the raw response. The raw payload itself is not retained, so it cannot be independently rehashed at load. The snapshot hash is independently recomputed from the canonical validated snapshot content during repository loading.

## Grade preservation

Grades are preserved exactly as supplied by the official source. Multiple grades for the same market, commodity, and date remain separate observations. For example, Jamkhed and red gram retain `FAQ` and `Non-FAQ` as distinct grade records. The repository does not collapse, average, or merge grade prices. A request without an explicit grade can fail as ambiguous when multiple grades exist for the same destination and date.

## Market locations and coverage

`data/market-locations.json` stores cached OpenStreetMap Nominatim coordinate provenance and unresolved market entries.

Historical bundled primary-registry coverage (supplemental records and active snapshots can change this):

| Scope | Markets | Resolved | Unresolved |
|---|---:|---:|---:|
| Full snapshot | 1,851 | 173 | 1,678 |
| Maharashtra | 183 | 173 | 10 |

Full-snapshot unresolved reasons:

| Reason | Count |
|---|---:|
| `outside_priority_scope` | 1,668 |
| `no_defensible_coordinate_match` | 10 |

All 10 unresolved Maharashtra markets use `no_defensible_coordinate_match`. Resolved coordinate precision counts:

| Precision | Count |
|---|---:|
| `town_centroid` | 172 |
| `marketplace` | 1 |

Coordinates are cached from OpenStreetMap Nominatim. The registry credits `OpenStreetMap contributors`, records the `Open Database License (ODbL) 1.0`, and sets runtime geocoding to disabled. Unresolved markets must remain unresolved. Do not guess coordinates, invent centroid fallbacks, or silently claim coverage that is not present.

Distance uses Haversine great-circle estimation from validated coordinates. It is not road routing distance.

## Assumptions registry

`data/assumptions.json` is the validated source of truth for economic assumptions. Every assumption carries version, value, unit, evidence kind, payer, farmer net effect, applicability, source title, source URL, limitations, and where relevant legal reference and range.

See the versioned assumption registry for current assumption counts.

Classification terms are intentionally distinct:

- Official market schedule
- Official benchmark
- Model assumption

Maharashtra APMC supervision wording must remain explicit:

- Supervision model rate: 5 bps
- Statutory ceiling: 10 bps

Do not describe the 5 bps applied model rate as the statutory ceiling. Lasalgaon APMC market schedule values are applied only where the official schedule explicitly establishes commodity applicability. These market-specific values are NOT reused as general Maharashtra rates for other markets. This must not be represented as observed destination-specific charges for other markets.

## Update and rebuild procedure

Use these workflows instead of editing generated data files.

### Rebuild the market snapshot

```bash
# Set DATA_GOV_IN_API_KEY in the local environment before running ingestion.
npm run ingest
```

Do not paste or commit the key. Run the full verification suite after regeneration.

### Rebuild or refresh market locations

```bash
npm run geocode:markets
```

This workflow uses the cached geocoding file and Nominatim only as a build step. Runtime geocoding remains disabled.

### Update assumptions

Update `data/assumptions.json` only with a validated, sourced, versioned change. Preserve payer, applicability, limitations, and provenance. Run tests, typecheck, lint, and build before accepting the change.

### Verify after data work

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

## Warnings

- Do not manually edit `data/market-snapshot.json`.
- Do not manually edit `data/market-locations.json`.
- Do not manually edit `data/assumptions.json`.
- Do not fabricate prices, markets, commodities, grades, coordinates, assumptions, hashes, or counts.
- Do not retain raw source payloads in this repository.
- Do not commit API keys, keys in environment files, or provider secrets.
- Do not turn unresolved markets into resolved markets without defensible cached geocoding evidence.