# Phase 2 - Architecture Decision: Verified Latest Market Data Refresh System

## Architecture Decision Record

### Decision: Vercel Blob + Active Manifest + Atomic Activation

We will implement a **Vercel Blob-based snapshot storage** with an **active manifest** and **atomic activation** pattern.

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                     REFRESH ARCHITECTURE                        │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌─────────────┐    ┌─────────────┐    ┌──────────────────┐   │
│  │  Official   │───▶│  Refresh    │───▶│  Validate &      │   │
│  │  Gov API    │    │  Function   │    │  Normalize       │   │
│  └─────────────┘    └─────────────┘    └────────┬─────────┘   │
│                                                  │             │
│                                                  ▼             │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │              VERCEL BLOB STORAGE                        │   │
│  │  snapshots/                                             │   │
│  │    2026-12-11-<sha>.json  ◀── immutable, verified      │   │
│  │    2026-12-12-<sha>.json  ◀── immutable, verified      │   │
│  │    2026-12-13-<sha>.json  ◀── immutable, verified      │   │
│  │                                                         │   │
│  │  active-manifest.json  ◀── points to active snapshot   │   │
│  └─────────────────────────────────────────────────────────┘   │
│                              │                                 │
│                              ▼                                 │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │           RUNTIME (Market Repository)                   │   │
│  │  - Reads active-manifest.json at startup                │   │
│  │  - Loads active snapshot from Blob                      │   │
│  │  - Serves all market/price queries                      │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

## Storage Architecture: Vercel Blob

### Why Vercel Blob?
- ✅ Native Vercel integration (no extra infra)
- ✅ Server-side only (no client credentials)
- ✅ Atomic writes + eventual consistency
- ✅ Immutable objects (perfect for snapshots)
- ✅ Global CDN for fast reads
- ✅ No separate database/infrastructure

### Blob Structure
```
vercel-blob-store/
├── snapshots/
│   ├── 2026-12-11-758eadea6852dc7de55dd0a9e136ed09.json
│   ├── 2026-12-12-a1b2c3d4e5f678901234567890abcdef.json
│   └── 2026-12-13-33bc3d80fd69f2181d49f08bb5dddaeb.json
├── active-manifest.json
└── metadata/
    └── refresh-history.json
```

### Active Manifest Schema
```json
{
  "schemaVersion": "1.0.0",
  "activeSnapshot": {
    "id": "2026-12-12-a1b2c3d4e5f678901234567890abcdef",
    "observationDate": "2026-12-12",
    "capturedAt": "2026-12-12T14:30:00.000Z",
    "sourceUpdatedAt": "2026-12-12T14:00:00Z",
    "sha256": "a1b2c3d4e5f678901234567890abcdef...",
    "rowCount": 17500,
    "marketCount": 1855,
    "commodityCount": 856
  },
  "updatedAt": "2026-12-12T14:35:00.000Z",
  "updatedBy": "manual-refresh",
  "previousSnapshotId": "2026-12-11-758eadea6852dc7de55dd0a9e136ed09"
}
```

### Snapshot Blob Schema (extends existing)
```json
{
  "schemaVersion": "1.0.0",
  "metadata": {
    "schemaVersion": "1.0.0",
    "capturedAt": "2026-12-12T14:30:00.000Z",
    "sourceUpdatedAt": "2026-12-12T14:00:49Z",
    "sha256": "abc123...",
    "rowCount": 17500,
    "marketCount": 1855,
    "commodityCount": 856
  },
  "markets": [...],
  "commodities": [...],
  "priceObservations": [...],
  "sources": [...]
}
```

## Snapshot Activation Protocol (Atomic)

### Write Path (Refresh Function)
```
1. Fetch latest official data
2. Validate & normalize
3. Create snapshot object
4. Compute SHA256
4. Write to Blob: snapshots/{date}-{sha}.json
5. Verify object exists (HEAD request)
6. Update active-manifest.json (atomic overwrite)
7. Verify manifest points to new snapshot
8. Return success + metadata
```

### Read Path (Market Repository)
```
1. App starts
2. Fetch active-manifest.json (cached, short TTL)
3. Parse activeSnapshot.id
3. Fetch snapshot blob (cached, short TTL)
4. Validate SHA256 matches manifest
5. Initialize repository with snapshot data
```

### Atomic Activation Guarantees
- ✅ **Never partial**: Manifest updated only after snapshot verified
- ✅ **Rollback trivial**: Update manifest to previous ID
- ✅ **No partial reads**: Repository loads complete snapshot
- ✅ **No stale reads**: Short cache TTL + cache busting on manifest change

## Refresh API Design

### Endpoint: `POST /api/market-data/refresh`

```typescript
// Request
{
  "force": false  // optional: force refresh even if no new data
}

// Response (success - updated)
{
  "status": "updated",
  "observationDate": "2026-12-12",
  "capturedAt": "2026-12-12T14:30:00.000Z",
  "snapshotId": "2026-12-12-a1b2c3d4e5f6...",
  "rowCount": 17500,
  "marketCount": 1855,
  "commodityCount": 856,
  "sha256": "abc123...",
  "previousSnapshotId": "2026-12-11-758eadea..."
}

// Response (success - unchanged)
{
  "status": "unchanged",
  "observationDate": "2026-12-11",
  "message": "No newer official market data available",
  "currentSnapshotId": "2026-12-11-758eadea...",
  "latestAvailableDate": "2026-12-11"
}

// Response (error)
{
  "status": "error",
  "code": "UPSTREAM_UNAVAILABLE",
  "message": "Official data source unavailable",
  "currentSnapshotId": "2026-12-11-758eadea..."
}
```

### Protection
- **Rate limiting**: Max 1 refresh per minute per IP
- **Concurrency lock**: Single-flight via in-memory mutex
- **Authentication**: Optional - can add auth header check later

## Market Repository Refactor

### Current Problem
```typescript
// Current: module-level static initialization
import marketSnapshotJson from "../../data/market-snapshot.json" with { type: "json" };
export const marketRepository = createMarketRepository(marketSnapshotJson);
```

### Solution: Lazy Async Repository with Active Snapshot
```typescript
// lib/market/repository.ts
let _repository: MarketRepository | null = null;
let _activeSnapshotId: string | null = null;

export async function getMarketRepository(): Promise<MarketRepository> {
  if (_repository && _activeSnapshotId === getActiveSnapshotId()) {
    return _repository;
  }
  
  const manifest = await fetchActiveManifest();
  const snapshot = await fetchSnapshotBlob(manifest.activeSnapshot.id);
  _repository = createMarketRepository(snapshot);
  _activeSnapshotId = manifest.activeSnapshot.id;
  return _repository;
}

export function getActiveSnapshotId(): string {
  // Read from active-manifest.json (cached, short TTL)
}

// Export async getters for API routes
export async function getSnapshotMetadata(): Promise<SnapshotMetadata> { ... }
export async function listMarkets(): Promise<Market[]> { ... }
export async function getPriceObservations(filter): Promise<...> { ... }
// etc.
```

### API Route Updates
```typescript
// app/api/markets/route.ts
export async function GET(request: Request) {
  const repo = await getMarketRepository();
  // ... rest unchanged
}
```

## UI Integration

### Refresh Button Location
- **Primary**: Sources page (next to snapshot badge)
- **Secondary**: Markets page (header)
- **Overlay**: Ask page (refresh before query)

### Button States
```tsx
const [refreshState, setRefreshState] = useState<'idle' | 'loading' | 'success' | 'error' | 'unchanged'>('idle');

<Button onClick={handleRefresh} disabled={state === 'loading'}>
  {state === 'loading' ? (
    <>Refreshing… <Loader2 className="h-4 w-4 animate-spin" /></>
  ) : (
    'Refresh latest market data'
  )}
</Button>

// Status messages
{state === 'success' && <Callout tone="success">Updated: {data.observationDate}</Callout>}
{state === 'unchanged' && <Callout tone="neutral">No newer data</Callout>}
{state === 'error' && <Callout tone="danger">Refresh failed</Callout>}
```

## Scheduled Job (Optional - Phase 11)

### Vercel Cron Job
```json
// vercel.json
{
  "crons": [
    {
      "path": "/api/market-data/refresh",
      "schedule": "0 6 * * *",  // 6 AM UTC daily
      "timezone": "UTC"
    }
  ]
}
```

### Scheduled Job Handler
```typescript
// app/api/market-data/refresh/cron.ts
export async function GET(request: Request) {
  // Verify cron secret
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  
  // Call refresh logic with force=false
  const result = await refreshMarketData({ force: false });
  
  // Log result
  await logRefreshResult(result);
  
  return Response.json({ status: 'ok', result });
}
```

## Migration Plan

### Step 1: Storage Setup (Day 1)
- [ ] Create Vercel Blob store
- [ ] Add BLOB_READ_WRITE_TOKEN to Vercel env
- [ ] Write initial snapshot to Blob
- [ ] Create active-manifest.json

### Step 2: Repository Refactor (Day 1-2)
- [ ] Create async `getMarketRepository()`
- [ ] Update all API routes to use async repository
- [ ] Add active manifest fetching/caching
- [ ] Test all existing API routes

### Step 3: Refresh API (Day 2)
- [ ] Create `/api/market-data/refresh` route
- [ ] Implement fetch → validate → normalize → persist
- [ ] Add concurrency protection
- [ ] Add rate limiting

### Step 3: UI Integration (Day 2-3)
- [ ] Add refresh button to Sources page
- [ ] Add refresh status to Market page header
- [ ] Add loading/error/unchanged states

### Step 3: Scheduled Job (Optional, Day 3)
- [ ] Add Vercel cron config
- [ ] Add CRON_SECRET to env
- [ ] Create cron endpoint
- [ ] Test scheduled run

### Step 4: Testing & Deployment (Day 3-4)
- [ ] Run full test suite
- [ ] Deploy to Vercel
- [ ] Verify production refresh works
- [ ] Golden journey test

---

**Decision**: Approved for implementation
**Estimated Effort**: 3-4 days
**Risk Level**: Low (fallback to current snapshot on any failure)