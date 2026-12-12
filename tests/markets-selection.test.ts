import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  buildCompareRequestBody,
  buildCompareSelection,
  loadMarketObservations,
  toCompareSelection,
} from "../components/markets/market-filter-model.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
const KHAMGAON = "mkt-maharashtra-buldhana-apmc-khamgaon-a9f205c1c3";
const ONION_RED = "cmd-onion-red-4d86651905";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";
const SNAPSHOT_DATE = "2026-12-11";

function stripComments(source: string): string {
  return source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const MODEL_SOURCE = stripComments(
  readFileSync(
    new URL("../components/markets/market-filter-model.ts", import.meta.url),
    "utf8",
  ),
);
const TABLE_SOURCE = stripComments(
  readFileSync(
    new URL("../components/markets/market-table.tsx", import.meta.url),
    "utf8",
  ),
);
const BAR_SOURCE = stripComments(
  readFileSync(
    new URL("../components/markets/compare-bar.tsx", import.meta.url),
    "utf8",
  ),
);

const ONION_CONTEXT = {
  originMarketId: NASIK,
  commodityId: ONION_RED,
  quantityKg: 10_000,
  priceField: "modal" as const,
};

const RED_GRAM_CONTEXT = {
  originMarketId: NASIK,
  commodityId: RED_GRAM,
  quantityKg: 10_000,
  priceField: "modal" as const,
};

function onionRows() {
  const result = loadMarketObservations({ commodityId: ONION_RED });
  assert.equal(result.status, "available", result.reason ?? "no reason");
  return result.rows;
}

function redGramRows() {
  const result = loadMarketObservations({
    commodityId: RED_GRAM,
    date: SNAPSHOT_DATE,
  });
  assert.equal(result.status, "available", result.reason ?? "no reason");
  return result.rows;
}

/** Picks one row per market id for the given grade. */
function redGramByMarket(grade: string) {
  const rows = redGramRows().filter((row) => row.grade === grade);
  const byMarket = new Map<string, ReturnType<typeof redGramRows>[number]>();
  for (const row of rows) {
    if (!byMarket.has(row.marketId)) {
      byMarket.set(row.marketId, row);
    }
  }
  return byMarket;
}

/** Picks the given grade for two named markets, in order. */
function pickGrades(grade: string, marketIds: readonly string[]) {
  const byMarket = redGramByMarket(grade);
  return marketIds
    .map((marketId) => byMarket.get(marketId))
    .filter((row) => row !== undefined);
}

// ---------------------------------------------------------------------------
// Coordinate-based selection eligibility
// ---------------------------------------------------------------------------

test("real coordinate-missing rows remain visible for exploration", () => {
  const rows = onionRows();
  const missing = rows.filter((row) => !row.hasValidatedCoordinates);

  assert.ok(missing.length > 0, "the snapshot must contain such rows");
  for (const row of missing) {
    assert.equal(row.observationId.startsWith("obs-"), true);
    assert.equal(
      Number.isInteger(row.modalPaisePerQtl),
      true,
      "an observed price is still shown",
    );
    assert.ok(row.modalPaisePerQtl > 0);
  }

  // Every row is still returned, none removed.
  assert.equal(
    rows.length,
    new Set(rows.map((row) => row.observationId)).size,
  );
});

test("coordinate-missing rows are disabled and labelled in the table", () => {
  assert.match(TABLE_SOURCE, /disabled=\{\!row\.hasValidatedCoordinates\}/);
  assert.match(TABLE_SOURCE, /No validated coordinates/);
  assert.match(TABLE_SOURCE, /aria-describedby=\{/);
  assert.match(
    TABLE_SOURCE,
    /has no validated coordinates and cannot be selected as a comparison destination/,
  );
  // Not colour alone: an sr-only text reason plus a named badge.
  assert.match(TABLE_SOURCE, /sr-only/);
});

test("programmatic selection of a coordinate-missing row is rejected", () => {
  const rows = onionRows();
  const missing = rows.filter((row) => !row.hasValidatedCoordinates);
  assert.ok(missing.length >= 2);

  const result = buildCompareSelection(
    ONION_CONTEXT,
    missing.slice(0, 2).map(toCompareSelection),
  );
  assert.equal(result.status, "ineligible_market");
  assert.deepEqual(
    result.ineligibleMarketIds,
    [...new Set(missing.slice(0, 2).map((row) => row.marketId))],
  );
  assert.match(result.reason ?? "", /lack validated coordinates/);
});

test("coordinate-missing rows never appear in a compare request", () => {
  const rows = onionRows();
  const missing = rows.filter((row) => !row.hasValidatedCoordinates);
  const eligible = rows.filter((row) => row.hasValidatedCoordinates);
  assert.ok(eligible.length >= 2);

  const mixed = [...missing.slice(0, 2), ...eligible.slice(0, 2)].map(
    toCompareSelection,
  );
  const result = buildCompareSelection(ONION_CONTEXT, mixed);
  assert.equal(result.status, "ineligible_market");

  // Even a hand built request must not carry an ineligible destination.
  const body = buildCompareRequestBody(
    { ...ONION_CONTEXT, grade: "Local" },
    eligible.slice(0, 2).map(toCompareSelection),
  );
  for (const row of missing.slice(0, 2)) {
    assert.equal(
      body.destinationMarketIds.includes(row.marketId),
      false,
      `${row.marketId} must never be a destination`,
    );
  }
});

test("a coordinate-valid row remains selectable", () => {
  const rows = onionRows();
  const eligible = rows.filter((row) => row.hasValidatedCoordinates);
  assert.ok(eligible.length >= 2);

  const result = buildCompareSelection(
    { ...ONION_CONTEXT, filterGrade: "Local" },
    eligible.slice(0, 2).map(toCompareSelection),
  );
  assert.equal(result.status, "ready");
  assert.equal(result.resolvedGrade, "Local");
  assert.deepEqual(result.ineligibleMarketIds, []);
});

// ---------------------------------------------------------------------------
// One canonical grade per compare request
// ---------------------------------------------------------------------------

test("FAQ plus FAQ selection can compare and resolves grade FAQ", () => {
  const faq = pickGrades("FAQ", [JAMKHED, KHAMGAON]);

  assert.equal(faq.length, 2);
  const result = buildCompareSelection(
    RED_GRAM_CONTEXT,
    faq.map(toCompareSelection),
  );
  assert.equal(result.status, "ready");
  assert.equal(result.resolvedGrade, "FAQ");
  assert.equal(result.reason, null);

  const body = buildCompareRequestBody(
    { ...RED_GRAM_CONTEXT, holdDays: 0, grade: result.resolvedGrade },
    faq.map(toCompareSelection),
  );
  assert.equal(body.priceSelection?.grade, "FAQ");
});

test("Non-FAQ plus Non-FAQ selection can compare and resolves Non-FAQ", () => {
  const nonFaq = pickGrades("Non-FAQ", [JAMKHED, KHAMGAON]);

  assert.equal(nonFaq.length, 2);
  const result = buildCompareSelection(
    RED_GRAM_CONTEXT,
    nonFaq.map(toCompareSelection),
  );
  assert.equal(result.status, "ready");
  assert.equal(result.resolvedGrade, "Non-FAQ");

  const body = buildCompareRequestBody(
    { ...RED_GRAM_CONTEXT, grade: "Non-FAQ" },
    nonFaq.map(toCompareSelection),
  );
  assert.equal(body.priceSelection?.grade, "Non-FAQ");
});

test("FAQ plus Non-FAQ selection across markets is rejected", () => {
  const mixed = [
    ...pickGrades("FAQ", [JAMKHED]),
    ...pickGrades("Non-FAQ", [KHAMGAON]),
  ];

  assert.equal(mixed.length, 2);
  const result = buildCompareSelection(
    RED_GRAM_CONTEXT,
    mixed.map(toCompareSelection),
  );
  assert.equal(result.status, "ambiguous_grade");
  assert.equal(result.reason, "Select one grade before comparing routes.");
  assert.equal(result.resolvedGrade, null);
});

test("no grade filter with mixed-grade selected rows cannot submit", () => {
  const mixed = [
    ...pickGrades("FAQ", [JAMKHED]),
    ...pickGrades("Non-FAQ", [KHAMGAON]),
  ].map(toCompareSelection);

  // The client cannot construct a body that sends grade undefined.
  const result = buildCompareSelection(RED_GRAM_CONTEXT, mixed);
  assert.equal(result.status, "ambiguous_grade");

  const body = buildCompareRequestBody(
    { ...RED_GRAM_CONTEXT },
    mixed,
  );
  // A blocked selection has no resolved grade, so no grade is invented.
  assert.equal(result.resolvedGrade, null);
  assert.equal(
    body.priceSelection?.grade === undefined,
    true,
    "mixed-grade selection must not send a grade",
  );
});

test("explicit grade filter with matching rows submits", () => {
  const faq = pickGrades("FAQ", [JAMKHED, KHAMGAON]).map(
    toCompareSelection,
  );

  const result = buildCompareSelection(
    { ...RED_GRAM_CONTEXT, filterGrade: "FAQ" },
    faq,
  );
  assert.equal(result.status, "ready");
  assert.equal(result.resolvedGrade, "FAQ");
  assert.equal(result.reason, null);
});

test("explicit grade filter with mismatching rows is rejected", () => {
  const mixed = [
    ...pickGrades("FAQ", [JAMKHED]),
    ...pickGrades("Non-FAQ", [KHAMGAON]),
  ].map(toCompareSelection);

  const result = buildCompareSelection(
    { ...RED_GRAM_CONTEXT, filterGrade: "FAQ" },
    mixed,
  );
  assert.equal(result.status, "ambiguous_grade");
  assert.match(
    result.reason ?? "",
    /do not match the requested grade/,
  );
});

test("selected observation grades reconcile exactly with the request grade", () => {
  const faq = pickGrades("FAQ", [JAMKHED, KHAMGAON]).map(
    toCompareSelection,
  );

  const result = buildCompareSelection(RED_GRAM_CONTEXT, faq);
  assert.equal(result.status, "ready");
  assert.ok(result.resolvedGrade);

  const body = buildCompareRequestBody(
    { ...RED_GRAM_CONTEXT, grade: result.resolvedGrade },
    faq,
  );

  // The global grade must equal every selected observation grade.
  const observationGrades = faq.map((row) => row.grade);
  for (const grade of observationGrades) {
    assert.equal(body.priceSelection?.grade, grade);
  }
  assert.equal(
    new Set(observationGrades).size,
    1,
    "no mixed-grade request is constructible",
  );
});

test("the same market with two grades never submits", () => {
  const jamkhed = redGramRows().filter((row) => row.marketId === JAMKHED);
  assert.equal(jamkhed.length, 2);

  const result = buildCompareSelection(
    RED_GRAM_CONTEXT,
    jamkhed.map(toCompareSelection),
  );
  assert.equal(result.status, "ambiguous_grade");
  assert.deepEqual(result.ambiguousGrades[JAMKHED], [
    "FAQ",
    "Non-FAQ",
  ]);
});

test("no grade is invented for a selection that requires one", () => {
  const faq = pickGrades("FAQ", [JAMKHED, KHAMGAON]).map(
    toCompareSelection,
  );

  // Without a filter grade the model must derive one, never fall back to a
  // hardcoded grade such as FAQ or Local.
  const result = buildCompareSelection(RED_GRAM_CONTEXT, faq);
  assert.equal(result.resolvedGrade, "FAQ");

  const nonFaq = pickGrades("Non-FAQ", [JAMKHED, KHAMGAON]).map(
    toCompareSelection,
  );

  const other = buildCompareSelection(RED_GRAM_CONTEXT, nonFaq);
  assert.equal(other.resolvedGrade, "Non-FAQ");
});

// ---------------------------------------------------------------------------
// Cross-layer invariants
// ---------------------------------------------------------------------------

test("cross layer: filtered observations through selection to compare request", () => {
  // 1. Filtered observations.
  const rows = onionRows();
  assert.ok(rows.length > 0);

  // 2. Selected rows: validated coordinates only.
  const selected = rows
    .filter(
      (row) =>
        row.hasValidatedCoordinates &&
        row.observationDate === SNAPSHOT_DATE &&
        row.commodityId === ONION_RED,
    )
    .slice(0, 2)
    .map(toCompareSelection);
  assert.equal(selected.length, 2);

  // 3. Selection eligibility.
  const selection = buildCompareSelection(
    { ...ONION_CONTEXT, filterGrade: "Local" },
    selected,
  );
  assert.equal(selection.status, "ready");

  // 4. Resolved common grade.
  assert.equal(selection.resolvedGrade, "Local");

  // 5. Compare request, representable by the existing API contract.
  const body = buildCompareRequestBody(
    {
      originMarketId: ONION_CONTEXT.originMarketId,
      commodityId: ONION_CONTEXT.commodityId,
      quantityKg: ONION_CONTEXT.quantityKg,
      holdDays: 0,
      priceField: "modal",
      grade: selection.resolvedGrade ?? undefined,
      observationDate: SNAPSHOT_DATE,
    },
    selected,
  );

  assert.equal(body.quantityUnit, "kg");
  assert.equal(body.priceSelection?.grade, "Local");
  assert.ok(
    body.destinationMarketIds.length >= 2 &&
      body.destinationMarketIds.length <= 4,
  );

  // Every selected destination has validated coordinates.
  for (const marketId of body.destinationMarketIds) {
    const row = rows.find((item) => item.marketId === marketId);
    assert.ok(row);
    assert.equal(row.hasValidatedCoordinates, true, marketId);
  }

  // Every selected observation shares commodity, date and grade.
  const commodities = new Set(selected.map((row) => row.commodityId));
  const dates = new Set(selected.map((row) => row.observationDate));
  const grades = new Set(selected.map((row) => row.grade));
  assert.deepEqual([...commodities], [ONION_RED]);
  assert.deepEqual([...dates], [SNAPSHOT_DATE]);
  assert.deepEqual([...grades], ["Local"]);

  // Every selected market id is unique.
  const marketIds = body.destinationMarketIds;
  assert.equal(
    new Set(marketIds).size,
    marketIds.length,
    "destination market ids must be unique",
  );
});

test("the request never spans multiple observation dates", () => {
  const faq = pickGrades("FAQ", [JAMKHED, KHAMGAON]).map(
    toCompareSelection,
  );

  // Rewrite one row to a different date; the model must refuse.
  const mixed = faq.map((row, index) =>
    index === 0
      ? {
          ...row,
          observationDate: "2026-12-10",
        }
      : row,
  );

  const result = buildCompareSelection(RED_GRAM_CONTEXT, mixed);
  assert.equal(result.status, "too_few");
  assert.match(result.reason ?? "", /multiple dates/);
});

test("no economics logic was added to the selection model", () => {
  for (const [name, source] of [
    ["model", MODEL_SOURCE],
    ["table", TABLE_SOURCE],
    ["bar", BAR_SOURCE],
  ]) {
    assert.equal(
      source.includes("calculateRouteEconomics"),
      false,
      `${name} must not compute route economics`,
    );
    assert.equal(
      source.includes("compareRouteDestinations"),
      false,
      `${name} must not rank candidates`,
    );
    assert.equal(
      /netRealization|sellerBorne|seller-borne/i.test(source),
      false,
      `${name} must not reference seller economics`,
    );
  }

  // The whitelist still governs what the compare bar sends.
  assert.match(BAR_SOURCE, /COMPARE_ALLOWED_KEYS/);
  assert.match(BAR_SOURCE, /destinationMarketIds/);
});

test("coordinate eligibility uses the validated location registry", () => {
  assert.match(MODEL_SOURCE, /parseMarketLocationRegistry/);
  assert.match(MODEL_SOURCE, /marketLocationsJson/);
  // Availability is never fabricated.
  assert.equal(MODEL_SOURCE.includes("hasValidatedCoordinates: true"), false);
});

test("deterministic selection results", () => {
  const rows = onionRows();
  const selected = rows
    .filter((row) => row.hasValidatedCoordinates)
    .slice(0, 2)
    .map(toCompareSelection);

  const first = buildCompareSelection(
    { ...ONION_CONTEXT, filterGrade: "Local" },
    selected,
  );
  const second = buildCompareSelection(
    { ...ONION_CONTEXT, filterGrade: "Local" },
    selected,
  );
  assert.equal(JSON.stringify(first), JSON.stringify(second));
});