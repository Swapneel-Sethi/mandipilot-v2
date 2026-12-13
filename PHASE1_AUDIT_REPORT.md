# Phase 1 Audit Report - Current MandiPilot v2 Market Data Architecture

## Executive Summary
The current MandiPilot v2 application uses a **static, build-time market snapshot** loaded from `data/market-snapshot.json`. There is **no existing refresh mechanism** - the snapshot is embedded at build time and never updated at runtime.

## Current Architecture Summary

### 1. Data Source
- **Official Source**: Government of India Open Government Data (OGD) Platform
- **Dataset**: "Current Daily Price of Various Commodities from Various Markets (Mandi)"
- **Resource ID**: `9ef84268-d588-465a-a308-a864a43d0070`
- **API Endpoint**: `https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070`
- **Publisher**: Ministry of Agriculture and Farmers Welfare, Department of Agriculture and Farmers Welfare
- **Authentication**: Requires `DATA_GOV_IN_API_KEY` (server-side only)
- **API Format**: JSON, supports `format=json`, `limit=all`

### 2. Current Snapshot (data/market-snapshot.json)
- **Schema Version**: 1.0.0
- **Captured At**: 2026-12-11T14:44:38.907Z
- **Source Updated At**: 2026-12-11T14:00:49Z
- **SHA256**: `758eadea6852dc7de55dd0a9e136ed0958c0e952c83d224d2a5c12763b7cac15`
- **Row Count**: 17,357 price observations
- **Market Count**: 1,851 markets
- **Commodity Count**: 854 commodities
- **Observation Date**: 2026-12-11 (single day only)
- **SHA256**: `758eadea6852dc7de55dd0a9e136ed0958c0e952c83d224d2a5c12763b7cac15`

### 2. Data Ingestion Pipeline (`scripts/ingest-market-data.ts`)
- Fetches from `https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070`
- Requires `DATA_GOV_IN_API_KEY` environment variable
- Normalizes, validates, deduplicates raw API data
- Creates `data/market-snapshot.json` with SHA256 hash
- Validates against `MarketSnapshotSchema` (Zod)
- Outputs: `data/market-snapshot.json` with SHA256 hash

### 3. Market Repository (`lib/market/repository.ts`)
- Loads snapshot at **module initialization** (static import)
- Provides typed access to markets, commodities, price observations
- All data access from static `data/market-snapshot.json`
- No runtime refresh capability

### 4. Market Locations (`data/market-locations.json`)
- 173 resolved coordinates (OpenStreetMap Nominatim)
- 1,678 unresolved (outside priority scope / no match)
- Built by `scripts/build-market-locations.ts` (one-time geocoding)

### 5. API Routes
- `/api/markets` - filtered market/price data
- `/api/sources` - snapshot metadata and provenance
- `/api/compare` - route comparison with Decision Artifact
- `/api/scenario` - what-if scenarios
- `/api/agent` - AI agent endpoint
- `/api/market-data/refresh` - **DOES NOT EXIST** (need to create)

### 5. Key Findings

#### What Works
- ✅ Static snapshot loaded at build time
- ✅ Rigorous Zod schema validation
- ✅ SHA256 integrity verification
- ✅ Rigorous data normalization and deduplication
- ✅ Type-safe market/price access via repository
- ✅ Provenance tracking (source, hash, timestamps)

#### What's Missing
- ❌ **No runtime refresh capability** - snapshot is static
- ❌ **No refresh API endpoint**
- ❌ **No UI refresh control**
- ❌ **No storage for multiple snapshots** (single file)
- ❌ **No automated scheduled refresh**
- ❌ **No refresh UI feedback**

#### Critical Architecture Constraints
1. **Static snapshot at build time** - loaded via `import marketSnapshotJson from "../../data/market-snapshot.json" with { type: "json" }`
2. **Module-level initialization** - `marketRepository` created at module load time
3. **No runtime data source switching** - repository is a singleton
4. **Official API requires API key** (`DATA_GOV_IN_API_KEY` env var)
5. **Official API may not be publicly accessible** (403/400 errors without valid key)

## Recommendations for Phase 2

### Architecture Decisions Needed
1. **Storage**: Vercel Blob (preferred) vs filesystem
2. **Active snapshot tracking**: Manifest file vs database
3. **Refresh trigger**: Manual API + optional scheduled job
4. **Snapshot versioning**: Immutable snapshots + active manifest
5. **Schema migration**: Preserve existing schema (v1.0.0) unless breaking change required

### Risk Assessment
| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Official API unavailable | Medium | High | Fallback to last verified snapshot |
| API schema changes | Low | High | Schema validation fails closed |
| API key expires/rate limited | Low | Medium | Graceful degradation |
| Blob storage unavailable | Low | High | Fallback to filesystem |
| Concurrent refresh corruption | Low | High | Atomic writes + manifest |

---

**Status**: Phase 1 Complete - Ready for Phase 2 Architecture Decision