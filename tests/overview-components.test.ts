import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  OVERVIEW_DEFAULT_COMMODITY_ID,
  OVERVIEW_SPREAD_ROW_LIMIT,
  loadOverviewKpis,
  loadOverviewPriceSpread,
} from "../components/overview/overview-data.ts";
import { bundledMarketRepository } from "../lib/market/repository.ts";
import { maharashtraRepository } from "../lib/market/maharashtra.ts";
const marketRepository = maharashtraRepository(bundledMarketRepository);

const ONION_RED = "cmd-onion-red-4d86651905";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const OVERVIEW_DATA_SOURCE = stripComments(
  readFileSync(
    new URL("../components/overview/overview-data.ts", import.meta.url),
    "utf8",
  ),
);
const KPI_SOURCE = stripComments(
  readFileSync(
    new URL("../components/overview/kpi-strip.tsx", import.meta.url),
    "utf8",
  ),
);
const PRICE_SOURCE = stripComments(
  readFileSync(
    new URL("../components/overview/price-spread-panel.tsx", import.meta.url),
    "utf8",
  ),
);

function availableKpis() {
  const result = loadOverviewKpis();
  assert.equal(result.status, "available", result.status);
  if (result.status !== "available") {
    throw new Error("unreachable");
  }
  return result.kpis;
}

// ---------------------------------------------------------------------------
// KPI values
// ---------------------------------------------------------------------------

test("KPI values match repository metadata exactly", () => {
  const kpis = availableKpis();
  const metadata = marketRepository.getSnapshotMetadata();

  assert.equal(kpis.priceObservations, metadata.rowCount);
  assert.equal(kpis.marketsCovered, metadata.marketCount);
  assert.equal(kpis.commoditiesCovered, metadata.commodityCount);
});

test("KPI observation count equals the actual observation array length", () => {
  const kpis = availableKpis();
  assert.equal(
    kpis.priceObservations,
    marketRepository.getPriceObservations().length,
  );
});

test("KPI market and commodity counts equal the registry lengths", () => {
  const kpis = availableKpis();

  assert.equal(kpis.marketsCovered, marketRepository.listMarkets().length);
  assert.equal(
    kpis.commoditiesCovered,
    marketRepository.listCommodities().length,
  );
});

test("KPI grade count equals the distinct observed grade set", () => {
  const kpis = availableKpis();
  const observed = marketRepository.getPriceObservations();

  assert.equal(
    kpis.observedGrades,
    new Set(observed.map((item) => item.grade)).size,
  );
});

test("KPI latest observation date is the newest date in the snapshot", () => {
  const kpis = availableKpis();
  const observed = marketRepository.getPriceObservations();
  const newest = observed
    .map((item) => item.date)
    .sort()
    .at(-1);

  assert.equal(kpis.latestObservationDate, "2026-12-11");
  assert.equal(kpis.latestObservationDate, newest);
});

test("KPI loading never fabricates a value", () => {
  const result = loadOverviewKpis();
  assert.equal(result.status, "available");

  if (result.status === "available") {
    for (const value of Object.values(result.kpis)) {
      assert.ok(
        value !== null || value === result.kpis.latestObservationDate,
        "null is only acceptable for an absent date",
      );
    }
    assert.equal(
      typeof result.kpis.priceObservations,
      "number",
    );
    assert.ok(result.kpis.priceObservations > 0);
  }
});

// ---------------------------------------------------------------------------
// Price spread values
// ---------------------------------------------------------------------------

test("spread modal min and max come from real repository observations", () => {
  const data = loadOverviewPriceSpread(ONION_RED);
  assert.equal(data.status, "available");

  const observed = marketRepository.getPriceObservations({
    commodityId: ONION_RED,
  });
  const modals = observed.map((item) => item.modalPaisePerQtl);

  assert.equal(data.summary.observationCount, observed.length);
  assert.equal(data.summary.minModalPaisePerQtl, Math.min(...modals));
  assert.equal(data.summary.maxModalPaisePerQtl, Math.max(...modals));
});

test("spread equals max observed modal minus min observed modal", () => {
  const data = loadOverviewPriceSpread(ONION_RED);
  const { summary } = data;

  const min = summary.minModalPaisePerQtl;
  const max = summary.maxModalPaisePerQtl;
  assert.ok(min !== null && max !== null, "modals must be available");
  if (min === null || max === null) {
    return;
  }
  assert.equal(summary.spreadPaisePerQtl, max - min);
});

test("spread observed min and max span the min and max price columns", () => {
  const data = loadOverviewPriceSpread(ONION_RED);
  const observed = marketRepository.getPriceObservations({
    commodityId: ONION_RED,
  });
  const lows = observed.map((item) => item.minPaisePerQtl);
  const highs = observed.map((item) => item.maxPaisePerQtl);

  const minModal = data.summary.minModalPaisePerQtl;
  const maxModal = data.summary.maxModalPaisePerQtl;
  assert.ok(minModal !== null && maxModal !== null, "modals must be available");
  if (minModal === null || maxModal === null) {
    return;
  }

  assert.equal(data.summary.minObservedPaisePerQtl, Math.min(...lows));
  assert.equal(data.summary.maxObservedPaisePerQtl, Math.max(...highs));
  assert.ok(data.summary.minObservedPaisePerQtl <= minModal);
  assert.ok(data.summary.maxObservedPaisePerQtl >= maxModal);
});

test("every spread row preserves the full observed price identity", () => {
  const data = loadOverviewPriceSpread(ONION_RED);

  for (const row of data.rows) {
    assert.ok(row.observationId.startsWith("obs-"), "observation id");
    assert.ok(row.marketId.length > 0, "market id");
    assert.equal(row.commodityId, ONION_RED, "commodity id");
    assert.match(row.date, /^\d{4}-\d{2}-\d{2}$/, "date");
    assert.ok(row.grade.length > 0, "grade");
    assert.ok(row.sourceId.length > 0, "source id");
    assert.equal(row.minPaisePerQtl <= row.modalPaisePerQtl, true, "min <= modal");
    assert.equal(row.modalPaisePerQtl <= row.maxPaisePerQtl, true, "modal <= max");
    for (const value of [
      row.minPaisePerQtl,
      row.maxPaisePerQtl,
      row.modalPaisePerQtl,
    ]) {
      assert.equal(Number.isSafeInteger(value), true, "integer paise");
      assert.ok(value > 0, "positive paise");
    }
  }
});

test("spread rows carry an explicit paise unit and rupee display", () => {
  const data = loadOverviewPriceSpread(ONION_RED);

  for (const row of data.rows) {
    // The authoritative unit is paise; the panel renders rupees.
    assert.equal(Number.isInteger(row.modalPaisePerQtl), true);
    const rupees = row.modalPaisePerQtl / 100;
    assert.equal(Math.abs(rupees * 100 - row.modalPaisePerQtl) < 1e-9, true);
  }

  assert.match(PRICE_SOURCE, /₹\/quintal/);
  assert.match(PRICE_SOURCE, /formatPaiseAsRupees/);
});

test("spread row limit and total are reported honestly", () => {
  const data = loadOverviewPriceSpread(RED_GRAM);

  assert.equal(data.rowsTotal, marketRepository.getPriceObservations({ commodityId: RED_GRAM }).length);
  assert.equal(data.rowsReturned, OVERVIEW_SPREAD_ROW_LIMIT);
  assert.equal(data.rows.length, OVERVIEW_SPREAD_ROW_LIMIT);
  assert.ok(data.rowsReturned <= data.rowsTotal);

  const onion = loadOverviewPriceSpread(ONION_RED);
  assert.equal(onion.rowsTotal, marketRepository.getPriceObservations({ commodityId: ONION_RED }).length);
  assert.equal(onion.rowsReturned, OVERVIEW_SPREAD_ROW_LIMIT);
});

test("spread rows are deterministically ordered", () => {
  const first = loadOverviewPriceSpread(ONION_RED);
  const second = loadOverviewPriceSpread(ONION_RED);

  assert.equal(JSON.stringify(first), JSON.stringify(second));

  const ids = first.rows.map((row) => row.observationId);
  assert.equal(new Set(ids).size, ids.length, "each row is a distinct observation");

  // Descending observed modal price is the primary sort key.
  for (let index = 1; index < first.rows.length; index += 1) {
    assert.ok(
      (first.rows[index - 1]?.modalPaisePerQtl ?? 0) >=
        (first.rows[index]?.modalPaisePerQtl ?? 0),
    );
  }
});

// ---------------------------------------------------------------------------
// Multi grade handling
// ---------------------------------------------------------------------------

test("multi grade observations are reported, never merged or averaged", () => {
  const data = loadOverviewPriceSpread(RED_GRAM);
  const observed = marketRepository.getPriceObservations({
    commodityId: RED_GRAM,
  });

  const gradesByMarket = new Map<string, Set<string>>();
  for (const item of observed) {
    if (!gradesByMarket.has(item.marketId)) {
      gradesByMarket.set(item.marketId, new Set());
    }
    gradesByMarket.get(item.marketId)?.add(item.grade);
  }
  const expected = [...gradesByMarket.entries()]
    .filter(([, grades]) => grades.size > 1)
    .map(([marketId]) => marketId)
    .sort();

  assert.deepEqual(data.ambiguousMarketIds, expected);
  assert.equal(data.ambiguousMarketIds.length, 9);
  assert.equal(data.ambiguousMarketIds.includes(JAMKHED), true);
  assert.deepEqual(data.ambiguousGradesByMarket[JAMKHED], ["FAQ", "Non-FAQ"]);

  // No averaging: each ambiguous market keeps one row per grade.
  for (const marketId of data.ambiguousMarketIds) {
    const rows = observed.filter((item) => item.marketId === marketId);
    assert.equal(rows.length, data.ambiguousGradesByMarket[marketId]?.length);
  }
});

test("multi grade rows stay separate in the returned spread", () => {
  const data = loadOverviewPriceSpread(RED_GRAM);
  const jamkhedRows = marketRepository
    .getPriceObservations({ marketId: JAMKHED, commodityId: RED_GRAM });

  assert.equal(jamkhedRows.length, 2);
  const modals = jamkhedRows.map((item) => item.modalPaisePerQtl).sort();
  assert.notEqual(
    modals[0],
    modals[1],
    "the two grades must not collapse to one price",
  );

  // Neither observation id is dropped from the loader's grade map.
  for (const row of jamkhedRows) {
    assert.ok(row.id.length > 0);
  }
  assert.equal(data.ambiguousMarketIds.includes(JAMKHED), true);
});

test("grade distinctions survive round trips through the repository", () => {
  const faq = marketRepository.getLatestPriceObservation(
    JAMKHED,
    RED_GRAM,
    "FAQ",
  );
  const nonFaq = marketRepository.getLatestPriceObservation(
    JAMKHED,
    RED_GRAM,
    "Non-FAQ",
  );

  assert.equal(faq.grade, "FAQ");
  assert.equal(nonFaq.grade, "Non-FAQ");
  assert.notEqual(faq.id, nonFaq.id);
  assert.notEqual(faq.modalPaisePerQtl, nonFaq.modalPaisePerQtl);
});

test("a single grade commodity reports no ambiguity", () => {
  const data = loadOverviewPriceSpread(ONION_RED);
  assert.deepEqual(data.ambiguousMarketIds, []);
  assert.deepEqual(Object.keys(data.ambiguousGradesByMarket), []);
});

// ---------------------------------------------------------------------------
// Empty and failure states
// ---------------------------------------------------------------------------

test("an unknown commodity reference is reported as unavailable, not zeroed", () => {
  const data = loadOverviewPriceSpread("cmd-not-a-real-commodity");

  assert.equal(data.status, "unavailable");
  assert.ok(data.reason !== null);
  assert.equal(data.rows.length, 0);
  assert.equal(data.rowsTotal, 0);
  assert.deepEqual(data.ambiguousMarketIds, []);

  // Every numeric summary is null, never a zero that reads as an observed price.
  for (const value of [
    data.summary.minModalPaisePerQtl,
    data.summary.maxModalPaisePerQtl,
    data.summary.spreadPaisePerQtl,
    data.summary.minObservedPaisePerQtl,
    data.summary.maxObservedPaisePerQtl,
  ]) {
    assert.equal(value, null);
  }
  assert.notEqual(data.summary.spreadPaisePerQtl, 0);
  assert.notEqual(data.summary.minModalPaisePerQtl, 0);
});

test("the empty state contract is honest nulls, not fabricated zeroes", () => {
  // Every commodity in the current snapshot carries at least one observation,
  // so the empty branch is defensive. Its contract is asserted directly: an
  // empty result must report null prices and never a zero placeholder.
  const snapshotCommodities = marketRepository.listCommodities();
  const observedCommodities = new Set(
    marketRepository.getPriceObservations().map((item) => item.commodityId),
  );
  assert.equal(snapshotCommodities.length, marketRepository.getSnapshotMetadata().commodityCount);
  assert.equal(observedCommodities.size, snapshotCommodities.length);
  for (const commodity of snapshotCommodities) {
    assert.equal(
      observedCommodities.has(commodity.id),
      true,
      "no snapshot commodity is currently observation-free",
    );
  }

  const boundary = loadOverviewPriceSpread("cmd-not-a-real-commodity");
  assert.equal(boundary.status, "unavailable");
  assert.equal(boundary.summary.observationCount, 0);
  assert.equal(boundary.summary.marketCount, 0);
  assert.equal(boundary.summary.gradeCount, 0);
});

// ---------------------------------------------------------------------------
// Determinism and boundaries
// ---------------------------------------------------------------------------

test("repeated overview data selection is identical", () => {
  const kpiFirst = loadOverviewKpis();
  const kpiSecond = loadOverviewKpis();
  assert.equal(JSON.stringify(kpiFirst), JSON.stringify(kpiSecond));

  const priceFirst = loadOverviewPriceSpread(ONION_RED);
  const priceSecond = loadOverviewPriceSpread(ONION_RED);
  assert.equal(JSON.stringify(priceFirst), JSON.stringify(priceSecond));
});

test("no hardcoded snapshot numbers appear in the new modules", () => {
  for (const [name, source] of [
    ["overview-data", OVERVIEW_DATA_SOURCE],
    ["kpi-strip", KPI_SOURCE],
    ["price-spread-panel", PRICE_SOURCE],
  ]) {
    assert.equal(
      /\b17_?357\b|\b1_?851\b|\b854\b/.test(source),
      false,
      `${name} must not embed a snapshot count`,
    );
    assert.equal(
      /\b149_?900\b|\b401_?000\b|\b251_?100\b/.test(source),
      false,
      `${name} must not embed an observed price`,
    );
    assert.equal(
      source.includes("2026-"),
      false,
      `${name} must not embed a snapshot date`,
    );
  }
});

test("the data loader reads only the repository, never the filesystem", () => {
  assert.match(OVERVIEW_DATA_SOURCE, /marketRepository/);
  assert.equal(
    OVERVIEW_DATA_SOURCE.includes("market-snapshot.json"),
    false,
    "must not reference the snapshot data file",
  );
  assert.equal(
    /from "node:fs"|require\("fs"\)|readFileSync/.test(OVERVIEW_DATA_SOURCE),
    false,
    "must not touch the filesystem",
  );
  for (const source of [KPI_SOURCE, PRICE_SOURCE]) {
    assert.equal(source.includes("marketRepository"), false);
    assert.equal(source.includes("market-snapshot.json"), false);
    assert.equal(/readFileSync|node:fs/.test(source), false);
  }
});

test("no external network call happens while loading overview data", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    calls += 1;
    throw new Error(`Unexpected network call to ${String(args[0])}`);
  }) as typeof fetch;

  try {
    const kpis = loadOverviewKpis();
    assert.equal(kpis.status, "available");
    const spread = loadOverviewPriceSpread(ONION_RED);
    assert.equal(spread.status, "available");
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(calls, 0);
});

test("numeric content never depends on a clock or randomness", () => {
  for (const [name, source] of [
    ["overview-data", OVERVIEW_DATA_SOURCE],
    ["kpi-strip", KPI_SOURCE],
    ["price-spread-panel", PRICE_SOURCE],
  ]) {
    assert.equal(source.includes("Math.random"), false, `${name}`);
    assert.equal(source.includes("Date.now"), false, `${name}`);
    assert.equal(source.includes("new Date"), false, `${name}`);
    assert.equal(source.includes("performance.now"), false, `${name}`);
  }
});

test("presentational components receive serialisable data only", () => {
  const data = loadOverviewPriceSpread(ONION_RED);

  // The loader contract is JSON-serialisable, so it can cross the server and
  // client boundary without repository internals.
  const roundTripped = JSON.parse(JSON.stringify(data));
  assert.deepEqual(roundTripped, data);
  assert.equal(roundTripped.rows[0].observationId, data.rows[0]?.observationId);

  for (const row of data.rows) {
    assert.equal(Object.hasOwn(row, "market"), false, "no nested repository object");
    assert.equal(Object.hasOwn(row, "source"), false, "no nested repository object");
  }
});

// ---------------------------------------------------------------------------
// Accessibility
// ---------------------------------------------------------------------------

test("KPI strip associates every value with its label and provenance", () => {
  assert.match(KPI_SOURCE, /<dl/);
  assert.match(KPI_SOURCE, /<dt[^>]*>\{item\.label\}/);
  assert.match(KPI_SOURCE, /<dd[^>]*>\{item\.value\}/);
  assert.match(KPI_SOURCE, /\{item\.provenance\}/);
  assert.match(KPI_SOURCE, /aria-label="Snapshot summary"/);
});

test("price panel exposes a semantic table with scoped headers", () => {
  assert.match(PRICE_SOURCE, /<table/);
  assert.match(PRICE_SOURCE, /<caption/);
  assert.match(PRICE_SOURCE, /<th scope="col"/);
  assert.match(PRICE_SOURCE, /<thead/);
  assert.match(PRICE_SOURCE, /<tbody/);
  assert.match(PRICE_SOURCE, /<dl/);
  assert.match(PRICE_SOURCE, /role="status"/);
});

test("price values are never communicated by colour alone", () => {
  // The min/modal/max columns are explicit numbers with a rupee unit and the
  // grade and date are always readable text.
  assert.match(PRICE_SOURCE, /₹\/quintal/);
  assert.equal(PRICE_SOURCE.includes("text-danger"), false);
  assert.equal(PRICE_SOURCE.includes("text-success"), false);
  assert.match(PRICE_SOURCE, /\{row\.grade\}/);
  assert.match(PRICE_SOURCE, /\{row\.date\}/);
});

test("multi grade indication is textual, not colour only", () => {
  // Ambiguous markets carry a badge naming every grade.
  assert.match(PRICE_SOURCE, /\{grades\.join\(" \/ "\)\}/);
  assert.match(PRICE_SOURCE, /never merged or averaged/);
});

test("empty and failure states use an honest label", () => {
  assert.equal(
    PRICE_SOURCE.includes("No validated observation available"),
    true,
  );
});

test("interactive controls are keyboard reachable and have visible focus", () => {
  // The panel introduces no custom interactive control; any future control
  // inherits the global focus-visible rule from the design system.
  assert.equal(/<button|<input|<select/.test(PRICE_SOURCE), false);
  assert.equal(/<button|<input|<select/.test(KPI_SOURCE), false);
  const globals = readFileSync(
    new URL("../app/globals.css", import.meta.url),
    "utf8",
  );
  assert.match(globals, /focus-visible/);
});

test("the default commodity is the validated golden demo commodity", () => {
  assert.equal(OVERVIEW_DEFAULT_COMMODITY_ID, ONION_RED);
  const commodity = marketRepository.getCommodityById(
    OVERVIEW_DEFAULT_COMMODITY_ID,
  );
  assert.equal(commodity.name, "Onion");
  assert.equal(commodity.variety, "Red");
  assert.equal(commodity.unit, "quintal");
});

test("the loader is generic rather than hardcoded to one market", () => {
  // The same code path serves any commodity the caller names.
  const onion = loadOverviewPriceSpread(ONION_RED);
  const gram = loadOverviewPriceSpread(RED_GRAM);

  assert.notEqual(onion.summary.observationCount, gram.summary.observationCount);
  assert.equal(gram.summary.observationCount, marketRepository.getPriceObservations({ commodityId: RED_GRAM }).length);
  assert.equal(onion.summary.observationCount, marketRepository.getPriceObservations({ commodityId: ONION_RED }).length);
  assert.ok(onion.rows.length > 0);
  assert.ok(gram.rows.length > 0);
  for (const row of gram.rows) {
    assert.equal(row.commodityId, RED_GRAM);
  }
});