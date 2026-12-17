import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createMarketRepository } from "../lib/market/repository.ts";
import { computeSnapshotSha256 } from "../lib/market/snapshot-hash.ts";
import {
  MarketSnapshotSchema,
  type MarketSnapshot,
} from "../lib/market/snapshot-schema.ts";
import {
  ActiveManifestSchema,
  SnapshotRefSchema,
  buildSnapshotActivation,
} from "../lib/storage/snapshots.ts";
import {
  ensureRuntimeRepository,
  getRuntimeSnapshotState,
} from "../lib/market/runtime-repository.ts";
import {
  acquireDistributedLock,
  releaseDistributedLock,
  generateOwnerToken,
  REFRESH_LOCK_TTL_MS,
  type RefreshLockPayload,
} from "../lib/market/refresh-service.ts";
import { checkAndRecordCooldown } from "../app/api/market-data/check-refresh/route.ts";
import bundledSnapshot from "../data/market-snapshot.json" with {
  type: "json",
};

const CAPTURED_AT = "2026-12-13T06:00:00.000Z";
const SOURCE_UPDATED_AT = "2026-12-12T18:00:00Z";
const OBSERVATION_DATE = "2026-12-12";

/**
 * Builds a snapshot exactly the way the refresh route does: validate the shape,
 * fill the counts from the arrays, then set the identity with the one canonical
 * hash.
 */
function buildSnapshot(
  observationDate = OBSERVATION_DATE,
): MarketSnapshot {
  const markets = [
    {
      id: "mkt-test-alpha",
      name: "Alpha APMC",
      district: "Nashik",
      state: "Maharashtra",
    },
    {
      id: "mkt-test-beta",
      name: "Beta APMC",
      district: "Pune",
      state: "Maharashtra",
    },
  ];
  const commodities = [
    { id: "cmd-test-onion", name: "Onion", unit: "quintal" as const },
  ];
  const sources = [
    {
      id: "src-test-official",
      publisher: "Test Publisher",
      dataset: "Test Dataset",
      url: "https://example.gov.in/resource/test",
      capturedAt: CAPTURED_AT,
      publishedOrUpdatedAt: SOURCE_UPDATED_AT,
      method: "official_api" as const,
      hash: "a".repeat(64),
    },
  ];
  const priceObservations = [
    {
      id: "obs-test-alpha-onion",
      marketId: "mkt-test-alpha",
      commodityId: "cmd-test-onion",
      date: observationDate,
      grade: "Local",
      minPaisePerQtl: 100_000,
      modalPaisePerQtl: 120_000,
      maxPaisePerQtl: 140_000,
      sourceId: "src-test-official",
    },
    {
      id: "obs-test-beta-onion",
      marketId: "mkt-test-beta",
      commodityId: "cmd-test-onion",
      date: observationDate,
      grade: "Local",
      minPaisePerQtl: 110_000,
      modalPaisePerQtl: 130_000,
      maxPaisePerQtl: 150_000,
      sourceId: "src-test-official",
    },
  ];

  const snapshot = {
    schemaVersion: "1.0.0" as const,
    metadata: {
      schemaVersion: "1.0.0" as const,
      capturedAt: CAPTURED_AT,
      sourceUpdatedAt: SOURCE_UPDATED_AT,
      sha256: "",
      rowCount: priceObservations.length,
      marketCount: markets.length,
      commodityCount: commodities.length,
    },
    markets,
    commodities,
    priceObservations,
    sources,
  } as unknown as MarketSnapshot;

  snapshot.metadata.sha256 = computeSnapshotSha256(snapshot);
  return snapshot;
}

// ---------------------------------------------------------------------------
// One canonical hash
// ---------------------------------------------------------------------------

test("the canonical hash reproduces the bundled snapshot identity", () => {
  const bundled = MarketSnapshotSchema.parse(bundledSnapshot);
  assert.equal(
    computeSnapshotSha256(bundled),
    bundled.metadata.sha256,
    "the shared hash must reproduce the identity the project already ships",
  );
});

test("a newly built snapshot survives the complete hash verification path", () => {
  const snapshot = buildSnapshot();

  // The refresh path: schema validation, then the canonical identity.
  const parsed = MarketSnapshotSchema.safeParse(snapshot);
  assert.equal(parsed.success, true);
  assert.equal(
    computeSnapshotSha256(snapshot),
    snapshot.metadata.sha256,
    "the stored hash must equal the recomputed canonical hash",
  );

  // The runtime path: full validated repository load, which enforces the
  // canonical hash and every identity reference.
  const repository = createMarketRepository(snapshot);
  assert.equal(repository.getSnapshotMetadata().sha256, snapshot.metadata.sha256);
  assert.equal(repository.getSnapshotMetadata().rowCount, 2);
  assert.equal(repository.listMarkets().length, 2);
  assert.equal(
    repository.getLatestPriceObservation("mkt-test-alpha", "cmd-test-onion")
      .modalPaisePerQtl,
    120_000,
  );
});

test("hashing ignores object key order but is content sensitive", () => {
  const snapshot = buildSnapshot();

  // Canonical JSON sorts object keys, so key insertion order must not matter.
  const reordered = {
    metadata: Object.fromEntries(
      Object.entries(snapshot.metadata).reverse(),
    ),
    sources: snapshot.sources,
    priceObservations: snapshot.priceObservations,
    commodities: snapshot.commodities,
    markets: snapshot.markets,
    schemaVersion: snapshot.schemaVersion,
  } as MarketSnapshot;
  assert.equal(
    computeSnapshotSha256(reordered),
    computeSnapshotSha256(snapshot),
    "object key order must not change identity",
  );

  const changed = {
    ...snapshot,
    priceObservations: snapshot.priceObservations.map((observation, index) =>
      index === 0
        ? { ...observation, modalPaisePerQtl: 120_001 }
        : observation,
    ),
  } as MarketSnapshot;
  assert.notEqual(
    computeSnapshotSha256(changed),
    computeSnapshotSha256(snapshot),
    "a changed price must change identity",
  );
});

// ---------------------------------------------------------------------------
// Manifest metadata is populated from the snapshot
// ---------------------------------------------------------------------------

test("activation populates every manifest field from the snapshot", () => {
  const snapshot = buildSnapshot();
  const { manifest, ref, snapshotId } = buildSnapshotActivation({
    snapshot,
    observationDate: OBSERVATION_DATE,
    capturedAt: CAPTURED_AT,
    sizeBytes: 4096,
    triggeredBy: "manual",
    previousSnapshotId: "2026-12-11-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  });

  assert.equal(manifest.activeSnapshot.rowCount, 2);
  assert.equal(manifest.activeSnapshot.marketCount, 2);
  assert.equal(manifest.activeSnapshot.commodityCount, 1);
  assert.equal(manifest.activeSnapshot.sourceUpdatedAt, SOURCE_UPDATED_AT);
  assert.equal(manifest.activeSnapshot.observationDate, OBSERVATION_DATE);
  assert.equal(manifest.updatedBy, "manual-refresh");
  assert.equal(
    manifest.previousSnapshotId,
    "2026-12-11-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  );

  assert.notEqual(manifest.activeSnapshot.rowCount, 0);
  assert.notEqual(manifest.activeSnapshot.marketCount, 0);
  assert.notEqual(manifest.activeSnapshot.commodityCount, 0);
  assert.notEqual(manifest.activeSnapshot.sourceUpdatedAt, undefined);

  assert.equal(ActiveManifestSchema.safeParse(manifest).success, true);
  assert.equal(SnapshotRefSchema.safeParse(ref).success, true);
  assert.equal(ref.sizeBytes, 4096);
  assert.equal(ref.id, snapshotId);
});

// ---------------------------------------------------------------------------
// Snapshot id, Blob path, manifest reference and SHA stay consistent
// ---------------------------------------------------------------------------

test("snapshot id, blob path and manifest reference agree", () => {
  const snapshot = buildSnapshot();
  const { manifest, ref, snapshotId } = buildSnapshotActivation({
    snapshot,
    observationDate: OBSERVATION_DATE,
    capturedAt: CAPTURED_AT,
    sizeBytes: 1024,
    triggeredBy: "scheduled",
  });

  assert.equal(snapshotId, `${OBSERVATION_DATE}-${snapshot.metadata.sha256.slice(0, 32)}`);
  assert.equal(ref.id, snapshotId);
  assert.equal(ref.blobPath, `snapshots/${snapshotId}.json`);
  assert.equal(ref.sha256, snapshot.metadata.sha256);
  assert.equal(manifest.activeSnapshot.id, snapshotId);
  assert.equal(manifest.activeSnapshot.sha256, snapshot.metadata.sha256);
  assert.equal(manifest.updatedBy, "scheduled-job");
});

test("a snapshot whose declared hash is wrong is refused", () => {
  const snapshot = buildSnapshot();
  const tampered = {
    ...snapshot,
    metadata: { ...snapshot.metadata, sha256: "b".repeat(64) },
  } as MarketSnapshot;

  assert.throws(
    () =>
      buildSnapshotActivation({
        snapshot: tampered,
        observationDate: OBSERVATION_DATE,
        capturedAt: CAPTURED_AT,
        sizeBytes: 1024,
        triggeredBy: "manual",
      }),
    /SHA256 mismatch/,
  );
});

test("two materially different snapshots do not share an identity", () => {
  const first = buildSnapshot("2026-12-12");
  const second = buildSnapshot("2026-12-13");

  assert.notEqual(first.metadata.sha256, second.metadata.sha256);
  assert.notEqual(
    buildSnapshotActivation({
      snapshot: first,
      observationDate: "2026-12-12",
      capturedAt: CAPTURED_AT,
      sizeBytes: 1,
      triggeredBy: "manual",
    }).snapshotId,
    buildSnapshotActivation({
      snapshot: second,
      observationDate: "2026-12-13",
      capturedAt: CAPTURED_AT,
      sizeBytes: 1,
      triggeredBy: "manual",
    }).snapshotId,
  );
});

// ---------------------------------------------------------------------------
// Runtime repository falls back to the bundled verified snapshot
// ---------------------------------------------------------------------------

test("without an active snapshot the runtime serves the bundled one", async () => {
  const repository = await ensureRuntimeRepository({ force: true });
  const state = getRuntimeSnapshotState();

  assert.equal(state.source, "bundled");
  assert.equal(state.snapshotId, null);
  assert.ok(repository.listMarkets().every(market => market.state === "Maharashtra"));
  assert.equal(repository.getSnapshotMetadata().marketCount, repository.listMarkets().length);
  assert.equal(repository.listMarkets().length > 0, true);
});

// ---------------------------------------------------------------------------
// Official refresh reads the dataset in offset pages
// ---------------------------------------------------------------------------

const REFRESH_ROUTE_SOURCE = readFileSync(
  new URL("../app/api/market-data/refresh/route.ts", import.meta.url),
  "utf8",
);

const REFRESH_SERVICE_SOURCE = readFileSync(
  new URL("../lib/market/refresh-service.ts", import.meta.url),
  "utf8",
);

test("the official refresh pages the dataset instead of requesting limit=all", () => {
  // The official endpoint resets the connection on limit=all, so a refresh that
  // asks for everything at once fails at the transport layer before validation.
  assert.equal(
    /set\("limit",\s*"all"\)/.test(REFRESH_ROUTE_SOURCE),
    false,
    "limit=all is reset by the upstream and must not be used",
  );
  assert.match(REFRESH_ROUTE_SOURCE, /export const maxDuration = 180;/);
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /requestUrl\.searchParams\.set\("limit", String\(OFFICIAL_PAGE_SIZE\)\)/,
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /requestUrl\.searchParams\.set\("offset", String\(offset\)\)/,
    "paging requires an explicit offset parameter",
  );
  assert.match(REFRESH_SERVICE_SOURCE, /const OFFICIAL_PAGE_SIZE = 1000;/);
});

test("every fetched page is validated by the same envelope schema", () => {
  const pageFunction = /async function fetchPage\(offset: number\)[\s\S]*?\n  }/.exec(
    REFRESH_SERVICE_SOURCE,
  );
  assert.ok(pageFunction, "fetchPage must exist");
  assert.match(
    pageFunction[0],
    /validateOfficialPage\(payload, offset, total\)/,
    "every page must pass the shared pagination validator",
  );
  assert.match(REFRESH_SERVICE_SOURCE, /ENVELOPE_SCHEMA\.safeParse\(payload\)/);
});

test("a missing key falls back to the live mirror", () => {
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /if \(apiKey\) \{/,
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /DATA_GOV_IN_API_KEY is missing; falling back to the live mirror/,
  );
  assert.match(REFRESH_SERVICE_SOURCE, /FALLBACK_SOURCE/);
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /Market data source could not be reached/,
  );
});

test("sourceUpdatedAt is scanned across the payload, not assumed on row zero", () => {
  assert.match(REFRESH_SERVICE_SOURCE, /for \(const record of records\) \{/);
  assert.match(REFRESH_SERVICE_SOURCE, /updated_date/);
  assert.equal(
    /const rawRecord0 = envelope\.data\.records\[0\]/.test(REFRESH_SERVICE_SOURCE),
    false,
    "the dataset no longer carries updated_date on the first record",
  );
});

// ---------------------------------------------------------------------------
// A repeat refresh of the same official data is idempotent
// ---------------------------------------------------------------------------

const STORAGE_SOURCE = readFileSync(
  new URL("../lib/storage/snapshots.ts", import.meta.url),
  "utf8",
);

test("content addressed snapshot writes allow an identical overwrite", () => {
  // The Blob path is derived from the canonical hash, so an existing path holds
  // identical bytes. Without allowOverwrite a repeat refresh fails with
  // "blob already exists" instead of staying idempotent.
  const putCalls = STORAGE_SOURCE.match(/await put\([\s\S]*?\}\);/g) ?? [];
  assert.ok(putCalls.length >= 3, "expected snapshot, ref and manifest writes");
  for (const call of putCalls) {
    assert.match(
      call,
      /allowOverwrite: true/,
      "every content addressed write must be overwritable",
    );
  }
});

test("a repeat refresh reports no newer data instead of claiming an update", () => {
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /if \(newSnapshotId === currentSnapshotId\) \{/,
    "the activated id must be compared with the previously active id",
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /"No newer official market data available"/,
  );
});

test("official refreshes keep the 90% baseline coverage guard", () => {
  assert.match(REFRESH_SERVICE_SOURCE, /const MIN_COVERAGE_RATIO = 0\.9;/);
  assert.match(REFRESH_SERVICE_SOURCE, /"COVERAGE_REGRESSION"/);
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /const shouldApplyBaselineCoverageGuard = source\.method === "official_api";/,
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /snapshot\.metadata\.marketCount <\s*baseline\.marketCount \* MIN_COVERAGE_RATIO/,
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /snapshot\.metadata\.rowCount < baseline\.rowCount \* MIN_COVERAGE_RATIO/,
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /The served snapshot was kept\./,
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /const baseline = marketRepository\.getSnapshotMetadata\(\)/,
  );
});

test("the fallback refresh path verifies complete source coverage before activation", () => {
  assert.match(REFRESH_SERVICE_SOURCE, /FALLBACK_SOURCE_ID/);
  assert.match(REFRESH_SERVICE_SOURCE, /method: "official_fallback"/);
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /Mirror partition coverage mismatch/,
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /Mirror deduplication changed the row count/,
  );
});

test("mutable snapshot metadata bypasses fetch caching", () => {
  const storageSource = readFileSync(
    new URL("../lib/storage/snapshots.ts", import.meta.url),
    "utf8",
  );
  const fetchCount =
    (storageSource.match(
      /fetch\(blob\.url, \{ cache: "no-store" \}\)/g,
    ) ?? []).length;
  assert.ok(fetchCount >= 3);
});

// ---------------------------------------------------------------------------
// Global refresh control and the absence of a public force bypass
// ---------------------------------------------------------------------------

const TOP_NAV_SOURCE = readFileSync(
  new URL("../components/shell/top-nav.tsx", import.meta.url),
  "utf8",
);
const REFRESH_UI_SOURCE = readFileSync(
  new URL("../components/sources/refresh-market-data.tsx", import.meta.url),
  "utf8",
);
const SOURCES_PAGE_SOURCE = readFileSync(
  new URL("../app/sources/page.tsx", import.meta.url),
  "utf8",
);

test("no public caller can bypass the refresh safety guards", () => {
  // The request schema accepts no fields at all, so `{ force: true }` is a
  // rejected body rather than a switch that disables the coverage guard.
  assert.match(REFRESH_ROUTE_SOURCE, /const RefreshRequestSchema = z\.strictObject\(\{\}\);/);
  assert.equal(
    /body\.force/.test(REFRESH_ROUTE_SOURCE),
    false,
    "the route must not read a force flag from the request",
  );
  assert.equal(
    /force:\s*z\.boolean/.test(REFRESH_ROUTE_SOURCE),
    false,
    "the request schema must not declare a force field",
  );
  // Official refreshes retain the baseline coverage guard; the fallback
  // path has an independent exact partition completeness check.
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /shouldApplyBaselineCoverageGuard = source\.method === "official_api"/,
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /Mirror partition coverage mismatch/,
  );
  // The browser client sends no options either.
  assert.equal(
    /force/.test(REFRESH_UI_SOURCE),
    false,
    "the refresh client must not send a force option",
  );
});

test("the refresh control is one implementation shown in the global shell", () => {
  // The shell renders the compact variant, so the action is reachable from
  // every page instead of only from Sources.
  assert.match(
    TOP_NAV_SOURCE,
    /<RefreshMarketData variant="compact" currentObservationDate=\{null\} \/>/,
  );
  assert.match(TOP_NAV_SOURCE, /import \{ RefreshMarketData \} from "@\/components\/sources\/refresh-market-data";/);

  // Sources describes the refresh policy; the public control is in the shell.
  assert.match(
    SOURCES_PAGE_SOURCE,
    /third-party AGMARKNET mirror/,
    "Sources page discloses the fallback source",
  );
  assert.equal(
    (SOURCES_PAGE_SOURCE.match(/<RefreshMarketData/g) ?? []).length,
    0,
    "Sources page does not show a public refresh button",
  );
  assert.equal(
    (SOURCES_PAGE_SOURCE.match(/variant="compact"/g) ?? []).length,
    0,
    "Sources page does not show a compact refresh variant",
  );

  // Exactly one component talks to the refresh endpoint.
  assert.equal(
    (REFRESH_UI_SOURCE.match(/fetch\("\/api\/market-data\/check-refresh"/g) ?? []).length,
    1,
  );
  assert.match(REFRESH_UI_SOURCE, /variant === "compact"/);
  assert.match(REFRESH_UI_SOURCE, /router\.refresh\(\)/);
  assert.doesNotMatch(REFRESH_UI_SOURCE, /Prices only; charges not refreshed/);
  assert.match(REFRESH_UI_SOURCE, /Charge estimates remain unchanged/);
  assert.match(REFRESH_UI_SOURCE, /Run a new comparison to use the new snapshot/);
});

test("the refresh control reports the server reason rather than a generic failure", () => {
  // Every branch surfaces the server's own message, and the success branch
  // prints the observation date the server returned, never the browser's date.
  assert.match(REFRESH_UI_SOURCE, /payload\.message \?\? "Refresh unavailable"/);
  assert.match(REFRESH_UI_SOURCE, /Updated · observation date/);
  assert.match(REFRESH_UI_SOURCE, /No newer market data available · observation date/);
  assert.equal(
    /new Date\(\)/.test(REFRESH_UI_SOURCE),
    false,
    "the UI must never substitute the browser's date for the observation date",
  );
});

// ---------------------------------------------------------------------------
// Public check-refresh route tests
// ---------------------------------------------------------------------------

const PUBLIC_ROUTE_SOURCE = readFileSync(
  new URL("../app/api/market-data/check-refresh/route.ts", import.meta.url),
  "utf8",
);

test("public route exists and accepts POST only", () => {
  assert.match(PUBLIC_ROUTE_SOURCE, /export async function POST/);
  assert.equal(/export async function GET/.test(PUBLIC_ROUTE_SOURCE), false);
  assert.equal(/export async function PUT/.test(PUBLIC_ROUTE_SOURCE), false);
  assert.equal(/export async function PATCH/.test(PUBLIC_ROUTE_SOURCE), false);
  assert.equal(/export async function DELETE/.test(PUBLIC_ROUTE_SOURCE), false);
});

test("public route rejects invalid request bodies", () => {
  assert.match(
    PUBLIC_ROUTE_SOURCE,
    /const CheckRefreshRequestSchema = z\.strictObject\(\{\}\);/,
  );
  assert.equal(
    /body\.force/.test(PUBLIC_ROUTE_SOURCE),
    false,
    "public route must not read a force flag",
  );
  assert.match(PUBLIC_ROUTE_SOURCE, /rawBody\.trim\(\) === \s*"" \? \{\} :/);
});

test("public route uses durable cooldown via Blob storage", () => {
  assert.match(PUBLIC_ROUTE_SOURCE, /refresh-cooldown\.json/);
  assert.match(PUBLIC_ROUTE_SOURCE, /COOLDOWN_MINUTES/);
  assert.match(PUBLIC_ROUTE_SOURCE, /allowOverwrite: true/);
  assert.match(
    PUBLIC_ROUTE_SOURCE,
    /remainingMs/,
    "cooldown response must report remaining time",
  );
});

test("public route uses distributed concurrency lock", () => {
  // The lock lives in the shared service, which all routes call.
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /refresh-lock\.json/,
    "shared service must use a durable lock",
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /allowOverwrite: false/,
    "lock acquisition must use create-only semantics",
  );
});

test("public route calls the shared performRefresh service", () => {
  assert.match(
    PUBLIC_ROUTE_SOURCE,
    /import \{ performRefresh, RefreshError \} from ".*lib\/market\/refresh-service\.ts";/,
  );
  assert.match(PUBLIC_ROUTE_SOURCE, /await performRefresh\("manual"\)/);
});

// ---------------------------------------------------------------------------
// Cron route tests
// ---------------------------------------------------------------------------

const CRON_ROUTE_SOURCE = readFileSync(
  new URL("../app/api/market-data/refresh-cron/route.ts", import.meta.url),
  "utf8",
);

test("cron route accepts GET only", () => {
  assert.match(CRON_ROUTE_SOURCE, /export async function GET/);
  assert.equal(/export async function POST/.test(CRON_ROUTE_SOURCE), false);
});

test("cron route rejects missing CRON_SECRET", () => {
  assert.match(
    CRON_ROUTE_SOURCE,
    /CRON_SECRET is not configured/,
    "missing secret must fail closed",
  );
  assert.match(
    CRON_ROUTE_SOURCE,
    /if \(!cronSecret\) \{/,
    "configuration check must run before auth",
  );
});

test("cron route rejects invalid CRON_SECRET", () => {
  assert.match(
    CRON_ROUTE_SOURCE,
    /providedToken !== cronSecret/,
    "invalid secret must be rejected",
  );
  assert.match(CRON_ROUTE_SOURCE, /"Invalid cron secret"/);
});

test("cron route accepts the correct secret", () => {
  assert.match(CRON_ROUTE_SOURCE, /Authorization: Bearer/);
  assert.match(
    CRON_ROUTE_SOURCE,
    /provided\.startsWith\("Bearer "\)/,
  );
});

test("cron route never exposes secrets", () => {
  // The secret is read from env and compared, never interpolated into messages.
  assert.match(CRON_ROUTE_SOURCE, /process\.env\.CRON_SECRET/);
  // cronSecret is only used in the comparison, never in error messages.
  const secretUsage = CRON_ROUTE_SOURCE.match(/cronSecret/g);
  assert.ok(secretUsage, "cronSecret must be used for comparison");
  // Verify no template literal interpolates cronSecret into a message.
  assert.equal(
    /`.*cronSecret.*`/.test(CRON_ROUTE_SOURCE),
    false,
    "secret must not be interpolated into template literals",
  );
});

test("cron route calls the shared performRefresh service", () => {
  assert.match(
    CRON_ROUTE_SOURCE,
    /await performRefresh\("scheduled"\)/,
  );
  assert.match(
    CRON_ROUTE_SOURCE,
    /import \{ performRefresh, RefreshError \} from ".*lib\/market\/refresh-service\.ts";/,
  );
});

// ---------------------------------------------------------------------------
// Operator route still protected
// ---------------------------------------------------------------------------

test("operator route still requires REFRESH_API_TOKEN", () => {
  assert.match(
    REFRESH_ROUTE_SOURCE,
    /REFRESH_API_TOKEN/,
    "operator route must check the operator token",
  );
  assert.match(
    REFRESH_ROUTE_SOURCE,
    /requireRefreshAuth\(request\.headers\)/,
    "auth must be enforced on every request",
  );
});

// ---------------------------------------------------------------------------
// All three routes use the same shared service
// ---------------------------------------------------------------------------

test("all three routes use the same performRefresh service", () => {
  assert.match(
    REFRESH_ROUTE_SOURCE,
    /import \{ performRefresh, RefreshError \} from ".*lib\/market\/refresh-service\.ts";/,
  );
  assert.match(
    PUBLIC_ROUTE_SOURCE,
    /import \{ performRefresh, RefreshError \} from ".*lib\/market\/refresh-service\.ts";/,
  );
  assert.match(
    CRON_ROUTE_SOURCE,
    /import \{ performRefresh, RefreshError \} from ".*lib\/market\/refresh-service\.ts";/,
  );
  assert.match(REFRESH_ROUTE_SOURCE, /await performRefresh\("manual"\)/);
  assert.match(PUBLIC_ROUTE_SOURCE, /await performRefresh\("manual"\)/);
  assert.match(CRON_ROUTE_SOURCE, /await performRefresh\("scheduled"\)/);
});

// ---------------------------------------------------------------------------
// Snapshot persistence verification
// ---------------------------------------------------------------------------

test("refresh service uses createAndActivateSnapshot for persistence", () => {
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /await createAndActivateSnapshot\(/,
    "service must persist via the durable writer",
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /force: true/,
    "runtime repository must be reloaded with force after activation",
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /verifyManifest\.activeSnapshot\.id !== newSnapshotId/,
    "manifest must be verified after activation",
  );
  assert.match(
    REFRESH_SERVICE_SOURCE,
    /runtimeSha !== activeManifest\.activeSnapshot\.sha256/,
    "runtime SHA must match activated SHA",
  );
});

// ---------------------------------------------------------------------------
// Watermelon regression test
// ---------------------------------------------------------------------------

test("watermelon remains unresolved for Lasalgaon commission", () => {
  const chargesSource = readFileSync(
    new URL("../lib/market/market-charges.ts", import.meta.url),
    "utf8",
  );
  // Watermelon must NOT be in the VEG_GRAPES_TOMATO commission group.
  // It was incorrectly added and must be removed unless an official source
  // establishes Lasalgaon schedule coverage for it.
  assert.equal(
    /cmd-water-melon-other-a0e3608681/.test(chargesSource),
    false,
    "watermelon must not be in LASALGAON_VEG_GRAPES_TOMATO_IDS",
  );
});

// ---------------------------------------------------------------------------
// Route provenance uses supplied snapshot metadata
// ---------------------------------------------------------------------------

test("buildRouteProvenance reports the supplied snapshot's SHA and timestamp", async () => {
  const { buildRouteProvenance } = await import("../lib/market/market-charge-resolution.ts");
  const { MarketSnapshotSchema } = await import("../lib/market/snapshot-schema.ts");

  const testSnapshot = {
    schemaVersion: "1.0.0",
    metadata: {
      schemaVersion: "1.0.0",
      capturedAt: "2026-12-11T10:00:00.000Z",
      sourceUpdatedAt: "2026-12-11T09:00:00Z",
      sha256: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      rowCount: 1,
      marketCount: 1,
      commodityCount: 1,
    },
    markets: [
      {
        id: "mkt-test-0001",
        name: "Test Market",
        district: "Test District",
        state: "Test State",
      },
    ],
    commodities: [
      {
        id: "cmd-test-0001",
        name: "Test Commodity",
        variety: "Test Variety",
        unit: "quintal",
      },
    ],
    priceObservations: [
      {
        id: "obs-test-0001",
        marketId: "mkt-test-0001",
        commodityId: "cmd-test-0001",
        date: "2026-12-11",
        grade: "FAQ",
        modalPaisePerQtl: 100000,
        minPaisePerQtl: 90000,
        maxPaisePerQtl: 110000,
        sourceId: "src-test",
      },
    ],
    sources: [
      {
        id: "src-test",
        publisher: "Test Publisher",
        dataset: "Test Dataset",
        url: "https://example.com/source",
        capturedAt: "2026-12-11T10:00:00.000Z",
        publishedOrUpdatedAt: "2026-12-11T09:00:00Z",
        method: "official_api",
        hash: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      },
    ],
  };

  const parsed = MarketSnapshotSchema.safeParse(testSnapshot);
  assert.ok(parsed.success, "test snapshot must validate: " + JSON.stringify(parsed.error?.issues));

  const source = {
    url: "https://example.com/source",
    id: "src-test",
    hash: "source-hash-value",
  };

  const provenance = buildRouteProvenance(
    testSnapshot,
    source as import("../lib/market/snapshot-schema.ts").SourceRef,
    "haversine",
    "src-id",
    "https://example.com/distance",
    1000,
    500,
  );

  assert.equal(
    provenance.snapshotSha256,
    testSnapshot.metadata.sha256,
    "provenance must report the supplied snapshot's SHA-256",
  );
  assert.equal(
    provenance.snapshotCapturedAt,
    testSnapshot.metadata.capturedAt,
    "provenance must report the supplied snapshot's captured timestamp",
  );
  assert.equal(
    provenance.observationDate,
    testSnapshot.metadata.capturedAt,
    "observation date must come from the supplied snapshot",
  );
});

// ---------------------------------------------------------------------------
// Distributed lock behavior tests
// ---------------------------------------------------------------------------

function createMockBlobStore() {
  const store = new Map<string, { data: string; etag: string }>();
  let etagCounter = 0;
  return {
    putFn: async (
      key: string,
      body: unknown,
      opts?: Record<string, unknown>,
    ): Promise<{ pathname: string; url: string }> => {
      const allowOverwrite = (opts as { allowOverwrite?: boolean } | undefined)?.allowOverwrite;
      if (!allowOverwrite && store.has(key)) {
        throw new Error("Blob already exists");
      }
      etagCounter += 1;
      store.set(key, { data: String(body), etag: String(etagCounter) });
      return { pathname: key, url: `https://blob.store/${key}` };
    },
    headFn: async (
      key: string,
      opts?: Record<string, unknown>,
    ): Promise<{ etag: string; data?: RefreshLockPayload; url?: string } | null> => {
      const entry = store.get(key);
      if (!entry) return null;
      return { etag: entry.etag, data: JSON.parse(entry.data) as RefreshLockPayload };
    },
    delFn: async (
      key: string,
      opts?: Record<string, unknown>,
    ): Promise<void> => {
      const entry = store.get(key);
      if (!entry) throw new Error("Not found");
      if (opts?.ifMatch && opts.ifMatch !== entry.etag) {
        throw new Error("Precondition failed");
      }
      store.delete(key);
    },
    store,
  };
}

test("lock: first acquisition succeeds", async () => {
  const { putFn, headFn, delFn } = createMockBlobStore();
  const result = await acquireDistributedLock({ putFn, headFn, delFn });
  assert.ok(result, "first acquisition should return an owner token");
  assert.ok(result.ownerToken, "owner token must be non-empty");
});

test("lock: second acquisition while active fails", async () => {
  const { putFn, headFn, delFn } = createMockBlobStore();
  const first = await acquireDistributedLock({ putFn, headFn, delFn });
  assert.ok(first);
  const second = await acquireDistributedLock({ putFn, headFn, delFn });
  assert.equal(second, null, "second acquisition while active should fail");
});

test("lock: expired lock can be reclaimed", async () => {
  const { putFn, headFn, delFn, store } = createMockBlobStore();
  // Write an expired lock directly into the mock store.
  const expiredPayload = JSON.stringify({
    ownerToken: "old-owner",
    acquiredAt: Date.now() - 2 * REFRESH_LOCK_TTL_MS,
    ttl: REFRESH_LOCK_TTL_MS,
  });
  store.set("refresh-lock.json", { data: expiredPayload, etag: "1" });
  const result = await acquireDistributedLock({ putFn, headFn, delFn });
  assert.ok(result, "expired lock should be reclaimable");
  assert.notEqual(result.ownerToken, "old-owner");
});

test("lock: release only removes the owner's lock", async () => {
  const { putFn, headFn, delFn, store } = createMockBlobStore();
  const first = await acquireDistributedLock({ putFn, headFn, delFn });
  assert.ok(first);
  // A different owner token trying to release should not remove the lock.
  await releaseDistributedLock("some-other-token", { headFn, delFn });
  const stillThere = await headFn("refresh-lock.json");
  assert.ok(stillThere, "lock should still exist after non-owner release attempt");
  // The actual owner can release it.
  await releaseDistributedLock(first.ownerToken, { headFn, delFn });
  const gone = await headFn("refresh-lock.json");
  assert.equal(gone, null, "lock should be gone after owner release");
});

test("lock: old owner cannot remove a newer owner's lock", async () => {
  const { putFn, headFn, delFn, store } = createMockBlobStore();
  // Owner A acquires.
  const first = await acquireDistributedLock({ putFn, headFn, delFn });
  assert.ok(first);
  // Expire the lock manually and have owner B acquire.
  store.set("refresh-lock.json", {
    data: JSON.stringify({
      ownerToken: "owner-b",
      acquiredAt: Date.now(),
      ttl: REFRESH_LOCK_TTL_MS,
    }),
    etag: "2",
  });
  // Owner A tries to release - should fail because ownerToken doesn't match.
  await releaseDistributedLock(first.ownerToken, { headFn, delFn });
  const stillThere = await headFn("refresh-lock.json");
  assert.ok(stillThere, "lock should still exist after stale owner release attempt");
  assert.equal(stillThere?.etag, "2", "lock etag should remain the newer owner's etag");
});

test("lock: crashed lock eventually becomes recoverable", async () => {
  const { putFn, headFn, delFn, store } = createMockBlobStore();
  // Write a crashed lock with old timestamp.
  const crashedPayload = JSON.stringify({
    ownerToken: "crashed-owner",
    acquiredAt: Date.now() - 20 * 60 * 1000, // 20 minutes ago
    ttl: REFRESH_LOCK_TTL_MS, // 10 minutes
  });
  store.set("refresh-lock.json", { data: crashedPayload, etag: "1" });
  const result = await acquireDistributedLock({ putFn, headFn, delFn });
  assert.ok(result, "crashed/expired lock should be recoverable");
  assert.notEqual(result.ownerToken, "crashed-owner");
});

test("lock: generateOwnerToken returns unique tokens", () => {
  const a = generateOwnerToken();
  const b = generateOwnerToken();
  assert.notEqual(a, b, "consecutive tokens must differ");
  assert.ok(/^[0-9a-f-]{36}$/.test(a), "token must be UUID-shaped");
});

// ---------------------------------------------------------------------------
// Public check-refresh route tests
// ---------------------------------------------------------------------------

function createMockRequest(body: string | null, headers: Record<string, string> = {}): Request {
  return new Request("https://example.com/api/market-data/check-refresh", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
}

test("public route: POST with empty body works through the handler", async () => {
  // No DATA_GOV_IN_API_KEY is set in tests, so performRefresh returns
  // CONFIG_ERROR. The handler should still process the request and return
  // a structured error response, not crash.
  const req = createMockRequest("");
  // Import the POST handler dynamically to avoid module load side effects.
  const mod = await import("../app/api/market-data/check-refresh/route.ts");
  const res = await mod.POST(req);
  assert.equal(res.status, 503, "no API key should yield 503 unavailable");
  const body = await res.json();
  assert.equal(body.code, "CONFIG_ERROR");
  assert.equal(body.status, "error");
  assert.ok(!body.message.includes("DATA_GOV_IN_API_KEY"), "secret must not leak");
});

test("public route: POST with invalid body returns 400", async () => {
  const mod = await import("../app/api/market-data/check-refresh/route.ts");
  const res = await mod.POST(createMockRequest("not json"));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.code, "INVALID_JSON");
});

test("public route: POST with non-JSON object body returns 400", async () => {
  const mod = await import("../app/api/market-data/check-refresh/route.ts");
  const res = await mod.POST(createMockRequest(JSON.stringify({ force: true })));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.code, "INVALID_REQUEST");
});

test("cooldown: checkAndRecordCooldown enforces 30-minute window", async () => {
  const now = Date.now();
  let lastAttempt: number | undefined;
  const store = new Map<string, string>();
  const ops = {
    getFn: async (
      key: string,
      opts: Record<string, unknown>,
    ): Promise<{ stream: ReadableStream<Uint8Array> } | null> => {
      const data = store.get(key);
      if (!data) return null;
      return {
        stream: new Blob([data], { type: "application/json" }).stream(),
      };
    },
    putFn: async (
      key: string,
      value: string,
      opts: Record<string, unknown>,
    ): Promise<void> => {
      lastAttempt = JSON.parse(value).lastAttemptAt;
      store.set(key, value);
    },
  };

  // First attempt: allowed.
  const first = await checkAndRecordCooldown(ops);
  assert.equal(first.allowed, true);

  // Simulate a recent attempt (1 minute ago).
  store.set(
    "refresh-cooldown.json",
    JSON.stringify({ lastAttemptAt: now - 60 * 1000 })
  );
  const second = await checkAndRecordCooldown(ops);
  assert.equal(second.allowed, false);
  assert.ok(!("error" in second), "should be cooldown, not error");
  assert.ok("remainingMs" in second, "remainingMs must be reported");
  assert.ok(second.remainingMs > 0, "remainingMs must be positive");
  assert.ok(second.remainingMs <= 30 * 60 * 1000, "remainingMs must be within cooldown window");
});

test("cooldown: failure still records the cooldown attempt", async () => {
  let writeCount = 0;
  const store = new Map<string, string>();
  const ops = {
    getFn: async () => null,
    putFn: async () => {
      writeCount += 1;
      if (writeCount === 1) throw new Error("write failed");
      store.set("refresh-cooldown.json", "written");
    },
  };

  // First attempt: write fails → error result, no upstream call.
  const first = await checkAndRecordCooldown(ops);
  assert.equal(first.allowed, false);
  assert.ok("error" in first && first.error);
  assert.equal(writeCount, 1, "cooldown write was attempted despite failure");
});

test("cooldown: does not fail open when cooldown storage unavailable", async () => {
  const ops = {
    getFn: async () => null,
    putFn: async () => {
      throw new Error("storage down");
    },
  };
  const result = await checkAndRecordCooldown(ops);
  assert.equal(result.allowed, false);
  assert.ok("error" in result && result.error);
  assert.ok(result.message.includes("unavailable"));
});

// ---------------------------------------------------------------------------
// Cron auth tests
// ---------------------------------------------------------------------------

test("cron route: missing CRON_SECRET returns 500 CONFIG_ERROR", async () => {
  const originalSecret = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  try {
    const mod = await import("../app/api/market-data/refresh-cron/route.ts");
    const req = new Request("https://example.com/api/market-data/refresh-cron", {
      method: "GET",
      headers: { authorization: "Bearer whatever" },
    });
    const res = await mod.GET(req);
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.equal(body.code, "CONFIG_ERROR");
  } finally {
    if (originalSecret !== undefined) {
      process.env.CRON_SECRET = originalSecret;
    } else {
      delete process.env.CRON_SECRET;
    }
  }
});

test("cron route: missing Authorization returns 401", async () => {
  const originalSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret-123";
  try {
    const mod = await import("../app/api/market-data/refresh-cron/route.ts");
    const req = new Request("https://example.com/api/market-data/refresh-cron", {
      method: "GET",
    });
    const res = await mod.GET(req);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, "UNAUTHORIZED");
    assert.ok(!body.message.includes("test-secret-123"), "secret must not leak");
  } finally {
    if (originalSecret !== undefined) {
      process.env.CRON_SECRET = originalSecret;
    } else {
      delete process.env.CRON_SECRET;
    }
  }
});

test("cron route: wrong Authorization returns 401", async () => {
  const originalSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "correct-secret";
  try {
    const mod = await import("../app/api/market-data/refresh-cron/route.ts");
    const req = new Request("https://example.com/api/market-data/refresh-cron", {
      method: "GET",
      headers: { authorization: "Bearer wrong-secret" },
    });
    const res = await mod.GET(req);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, "UNAUTHORIZED");
  } finally {
    if (originalSecret !== undefined) {
      process.env.CRON_SECRET = originalSecret;
    } else {
      delete process.env.CRON_SECRET;
    }
  }
});

test("cron route: correct Authorization reaches refresh logic without leaking the secret", async () => {
  const originalSecret = process.env.CRON_SECRET;
  const originalFallback = process.env.MARKET_DATA_FALLBACK_URL;
  process.env.CRON_SECRET = "correct-secret";
  process.env.MARKET_DATA_FALLBACK_URL = "http://127.0.0.1:9/v1/mandi";
  try {
    const mod = await import("../app/api/market-data/refresh-cron/route.ts");
    const req = new Request("https://example.com/api/market-data/refresh-cron", {
      method: "GET",
      headers: { authorization: "Bearer correct-secret" },
    });
    const res = await mod.GET(req);
    assert.notEqual(res.status, 401, "correct secret must not return 401");
    const body = await res.json();
    assert.notEqual(body.code, "UNAUTHORIZED", "correct secret must pass auth");
    assert.ok(!body.message.includes("correct-secret"), "secret must not leak");
  } finally {
    if (originalSecret !== undefined) {
      process.env.CRON_SECRET = originalSecret;
    } else {
      delete process.env.CRON_SECRET;
    }
    if (originalFallback !== undefined) {
      process.env.MARKET_DATA_FALLBACK_URL = originalFallback;
    } else {
      delete process.env.MARKET_DATA_FALLBACK_URL;
    }
  }
});

test("cooldown fails closed when the origin blob read fails", async () => {
  let wrote = false;
  const outcome = await checkAndRecordCooldown({
    getFn: async () => { throw new Error("storage offline"); },
    putFn: async () => { wrote = true; },
  });
  assert.equal(outcome.allowed, false);
  assert.ok("error" in outcome);
  assert.equal(wrote, false);
});

test("active manifest reads bypass the Blob CDN cache", () => {
  const source = readFileSync(new URL("../lib/storage/snapshots.ts", import.meta.url), "utf8");
  assert.match(source, /get\(ACTIVE_MANIFEST_KEY, \{ access: "public", useCache: false \}\)/);
});
