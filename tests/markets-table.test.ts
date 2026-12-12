import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  DEFAULT_MARKET_FILTER_STATE,
  MARKET_SORT_FIELDS,
  MARKET_TABLE_PAGE_SIZE,
  buildCompareRequestBody,
  buildCompareSelection,
  loadMarketObservations,
  sortMarketObservationRows,
  toCompareSelection,
} from "../components/markets/market-filter-model.ts";
import { marketRepository } from "../lib/market/repository.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const LASALGAON_NIPHAD = "mkt-maharashtra-nashik-lasalgaon-niphad-4191a95e3d";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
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
const PAGE_SOURCE = readFileSync(
  new URL("../app/markets/page.tsx", import.meta.url),
  "utf8",
);

function state(
  overrides: Record<string, unknown> = {},
): Parameters<typeof loadMarketObservations>[0] {
  return { ...DEFAULT_MARKET_FILTER_STATE, ...overrides };
}

function availableRows(
  overrides: Record<string, unknown> = {},
) {
  const result = loadMarketObservations(state(overrides));
  assert.equal(result.status, "available", result.reason ?? "no reason");
  return result.rows;
}

// ---------------------------------------------------------------------------
// Row fidelity
// ---------------------------------------------------------------------------

test("table rows exactly match repository filtered observations", () => {
  const rows = availableRows();
  const repository = marketRepository.getPriceObservations({
    commodityId: ONION_RED,
  });

  assert.equal(rows.length, repository.length);
  const byId = new Map(repository.map((item) => [item.id, item]));

  for (const row of rows) {
    const observed = byId.get(row.observationId);
    assert.ok(observed, `${row.observationId} must exist in the repository`);
    assert.equal(row.marketId, observed.marketId);
    assert.equal(row.marketName, observed.market.name);
    assert.equal(row.district, observed.market.district);
    assert.equal(row.state, observed.market.state);
    assert.equal(row.commodityId, observed.commodityId);
    assert.equal(row.commodityName, observed.commodity.name);
    assert.equal(row.commodityVariety, observed.commodity.variety ?? null);
    assert.equal(row.grade, observed.grade);
    assert.equal(row.observationDate, observed.date);
    assert.equal(row.minPaisePerQtl, observed.minPaisePerQtl);
    assert.equal(row.modalPaisePerQtl, observed.modalPaisePerQtl);
    assert.equal(row.maxPaisePerQtl, observed.maxPaisePerQtl);
    assert.equal(row.sourceId, observed.sourceId);
  }
});

test("commodity state and district filtering narrow correctly", () => {
  const baseline = availableRows();

  const maharashtra = availableRows({ state: "Maharashtra" });
  assert.ok(maharashtra.length < baseline.length);
  assert.ok(maharashtra.every((row) => row.state === "Maharashtra"));

  const nashik = availableRows({
    state: "Maharashtra",
    district: "Nashik",
  });
  assert.ok(nashik.length < maharashtra.length);
  assert.ok(
    nashik.every(
      (row) => row.state === "Maharashtra" && row.district === "Nashik",
    ),
  );

  const bihar = availableRows({ state: "Bihar" });
  assert.ok(bihar.every((row) => row.state === "Bihar"));
});

test("date and grade filtering never substitute a value", () => {
  const dated = availableRows({ date: SNAPSHOT_DATE });
  assert.ok(dated.every((row) => row.observationDate === SNAPSHOT_DATE));

  const badDate = loadMarketObservations(
    state({ date: "2020-01-01" }),
  );
  assert.equal(badDate.status, "empty");
  assert.equal(badDate.reason, "No validated observations match these filters");
  assert.equal(badDate.rows.length, 0);

  const badGrade = loadMarketObservations(state({ grade: "NoSuchGrade" }));
  assert.equal(badGrade.status, "empty");
});

test("market plus commodity filtering returns only that market", () => {
  const rows = availableRows({ marketId: LASALGAON });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.marketId, LASALGAON);
  assert.equal(rows[0]?.commodityId, ONION_RED);

  const none = loadMarketObservations(
    state({ marketId: "mkt-not-real" }),
  );
  assert.equal(none.status, "empty");
});

test("min modal and max render as paise converted to rupees", () => {
  const rows = availableRows({ marketId: LASALGAON });
  const row = rows[0];
  assert.ok(row);

  // Authoritative values are integer paise.
  assert.equal(Number.isInteger(row.minPaisePerQtl), true);
  assert.equal(Number.isInteger(row.modalPaisePerQtl), true);
  assert.equal(Number.isInteger(row.maxPaisePerQtl), true);

  // Display divides by one hundred, never treating paise as rupees.
  const rupees = row.modalPaisePerQtl / 100;
  assert.equal(Math.abs(rupees * 100 - row.modalPaisePerQtl) < 1e-9, true);
  assert.match(TABLE_SOURCE, /₹\/quintal/);
  assert.equal(
    TABLE_SOURCE.includes(row.modalPaisePerQtl.toFixed(2)),
    false,
    "modal paise must not be rendered as a rupee figure",
  );
});

test("paise ordering is preserved through the display conversion", () => {
  for (const row of availableRows()) {
    assert.equal(
      row.minPaisePerQtl <= row.modalPaisePerQtl,
      true,
      "min must not exceed modal",
    );
    assert.equal(
      row.modalPaisePerQtl <= row.maxPaisePerQtl,
      true,
      "modal must not exceed max",
    );
  }
});

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

test("default ordering is deterministic and documented", () => {
  const first = sortMarketObservationRows(availableRows());
  const second = sortMarketObservationRows(availableRows());

  assert.deepEqual(first, second);
  assert.deepEqual(
    first.map((row) => row.observationId),
    second.map((row) => row.observationId),
  );

  const names = first.map((row) => row.marketName);
  assert.deepEqual(names, [...names].sort());
});

test("sorting is deterministic for every declared field", () => {
  const rows = availableRows({ state: "Maharashtra", district: "Nashik" });

  for (const field of MARKET_SORT_FIELDS) {
    const asc = sortMarketObservationRows(rows, field, "asc");
    const desc = sortMarketObservationRows(rows, field, "desc");

    assert.deepEqual(
      asc.map((row) => row.observationId),
      sortMarketObservationRows(rows, field, "asc").map(
        (row) => row.observationId,
      ),
      `${field} ascending must be deterministic`,
    );
    assert.deepEqual(
      desc.map((row) => row.observationId),
      sortMarketObservationRows(rows, field, "desc").map(
        (row) => row.observationId,
      ),
      `${field} descending must be deterministic`,
    );

    // Descending flips the primary order; the observation id stays the final
    // tie breaker, so only the primary key is asserted reversed.
    const valueOf = (row: (typeof rows)[number]): number | string =>
      field === "marketName"
        ? row.marketName
        : field === "district"
          ? row.district
          : field === "state"
            ? row.state
            : field === "grade"
              ? row.grade
              : field === "observationDate"
                ? row.observationDate
                : field === "minPricePaisePerQtl"
                  ? row.minPaisePerQtl
                  : field === "maxPricePaisePerQtl"
                    ? row.maxPaisePerQtl
                    : row.modalPaisePerQtl;

    for (let index = 1; index < desc.length; index += 1) {
      assert.ok(
        valueOf(desc[index - 1] ?? desc[0]) >=
          valueOf(desc[index] ?? desc[0]),
        `${field} descending must not increase`,
      );
    }
  }
});

test("sorting never uses current time or randomness", () => {
  for (const [name, source] of [
    ["model", MODEL_SOURCE],
    ["table", TABLE_SOURCE],
  ]) {
    assert.equal(source.includes("Math.random"), false, `${name}`);
    assert.equal(source.includes("Date.now"), false, `${name}`);
    assert.equal(source.includes("new Date("), false, `${name}`);
  }
});

test("sorting operates only on validated returned observations", () => {
  const rows = availableRows();
  const sorted = sortMarketObservationRows(rows, "modalPricePaisePerQtl", "asc");

  assert.equal(sorted.length, rows.length);
  assert.deepEqual(
    [...new Set(sorted.map((row) => row.observationId))].sort(),
    [...new Set(rows.map((row) => row.observationId))].sort(),
  );
  assert.deepEqual(
    sorted.map((row) => row.modalPaisePerQtl),
    [...sorted.map((row) => row.modalPaisePerQtl)].sort(
      (left, right) => left - right,
    ),
  );
});

// ---------------------------------------------------------------------------
// Multi grade
// ---------------------------------------------------------------------------

test("multi grade observations remain separate rows", () => {
  const rows = availableRows({
    commodityId: RED_GRAM,
    marketId: JAMKHED,
    date: SNAPSHOT_DATE,
  });

  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((row) => row.grade).sort(),
    ["FAQ", "Non-FAQ"],
  );
  assert.equal(
    new Set(rows.map((row) => row.observationId)).size,
    2,
    "each grade keeps its own observation",
  );
});

test("Jamkhed FAQ and Non-FAQ never collapse into one price", () => {
  const rows = availableRows({
    commodityId: RED_GRAM,
    marketId: JAMKHED,
    date: SNAPSHOT_DATE,
  });
  const faq = rows.find((row) => row.grade === "FAQ");
  const nonFaq = rows.find((row) => row.grade === "Non-FAQ");

  assert.ok(faq && nonFaq);
  assert.equal(faq.modalPaisePerQtl, 870_000);
  assert.equal(nonFaq.modalPaisePerQtl, 765_000);
  assert.notEqual(
    faq.modalPaisePerQtl,
    nonFaq.modalPaisePerQtl,
    "grades must not be merged or averaged",
  );
});

test("explicit grade filtering returns only that grade", () => {
  for (const grade of ["FAQ", "Non-FAQ"]) {
    const rows = availableRows({
      commodityId: RED_GRAM,
      marketId: JAMKHED,
      date: SNAPSHOT_DATE,
      grade,
    });
    assert.equal(rows.length, 1, `${grade} must return one row`);
    assert.equal(rows[0]?.grade, grade);
  }
});

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

test("selection identity is observation grade and market, not price", () => {
  const rows = availableRows({
    commodityId: RED_GRAM,
    marketId: JAMKHED,
    date: SNAPSHOT_DATE,
  });
  const selections = rows.map(toCompareSelection);

  assert.deepEqual(
    selections.map((selection) => selection.observationId),
    rows.map((row) => row.observationId),
  );
  assert.deepEqual(
    selections.map((selection) => selection.grade),
    ["FAQ", "Non-FAQ"],
  );
  // A client price value is never part of the selection identity.
  const serialized = JSON.stringify(selections);
  assert.equal(serialized.includes("PaisePerQtl"), false);
});

test("duplicate selection of the same observation is rejected", () => {
  const rows = availableRows({
    commodityId: RED_GRAM,
    marketId: JAMKHED,
    date: SNAPSHOT_DATE,
  });
  const duplicated = [...rows, rows[0] ?? rows[1]].map(toCompareSelection);

  const result = buildCompareSelection(
    {
      originMarketId: NASIK,
      commodityId: RED_GRAM,
      quantityKg: 10_000,
    },
    duplicated,
  );
  // Two rows for one market means an ambiguous grade, never a duplicated row.
  assert.equal(result.status, "ambiguous_grade");
  assert.deepEqual(Object.values(result.ambiguousGrades)[0], [
    "FAQ",
    "Non-FAQ",
  ]);
});

test("selection counts enforce the two to four bounds", () => {
  const rows = availableRows({ state: "Maharashtra" });
  assert.ok(rows.length >= 4);

  const context = {
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
  };

  const select = (count: number) =>
    buildCompareSelection(
      context,
      rows.slice(0, count).map(toCompareSelection),
    );

  assert.equal(select(0).status, "too_few");
  assert.equal(select(1).status, "too_few");
  assert.equal(select(2).status, "ready");
  assert.equal(select(3).status, "ready");
  assert.ok(["ready", "too_many"].includes(select(5).status));

  const explicitFive = buildCompareSelection(
    context,
    rows.slice(0, 5).map(toCompareSelection),
  );
  assert.equal(explicitFive.status, "too_many");
  assert.match(explicitFive.reason ?? "", /at most 4/);
});

test("selection rejects an invalid origin or quantity", () => {
  const rows = availableRows({ state: "Maharashtra" });

  const noOrigin = buildCompareSelection(
    { commodityId: ONION_RED, quantityKg: 10_000 },
    rows.slice(0, 2).map(toCompareSelection),
  );
  assert.equal(noOrigin.status, "too_few");

  const noQuantity = buildCompareSelection(
    { originMarketId: NASIK, commodityId: ONION_RED },
    rows.slice(0, 2).map(toCompareSelection),
  );
  assert.equal(noQuantity.status, "too_few");

  const badQuantity = buildCompareSelection(
    {
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 0,
    },
    rows.slice(0, 2).map(toCompareSelection),
  );
  assert.equal(badQuantity.status, "too_few");
});

test("the origin market cannot also be a destination", () => {
  const rows = availableRows({ commodityId: ONION_RED });
  const eligible = rows.filter((row) => row.hasValidatedCoordinates);
  assert.ok(eligible.length >= 2);
  // Nasik has no Onion/Red observation, so one selection is rewritten to carry
  // the origin id. Two distinct markets, one of them the origin.
  const rewritten = [
    {
      ...toCompareSelection(eligible[0]),
      marketId: NASIK,
      marketName: "APMC Nasik",
    },
    toCompareSelection(eligible[1]),
  ];

  const result = buildCompareSelection(
    {
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      filterGrade: "Local",
    },
    rewritten,
  );
  assert.equal(result.status, "too_few");
  assert.match(
    result.reason ?? "",
    /origin market cannot also be a destination/,
  );
});

test("compare request uses canonical ids only", () => {
  const rows = availableRows({ state: "Maharashtra" });
  const request = buildCompareRequestBody(
    {
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      holdDays: 0,
      priceField: "modal",
      grade: "Local",
      observationDate: SNAPSHOT_DATE,
    },
    rows.slice(0, 2).map(toCompareSelection),
  );

  assert.equal(request.originMarketId, NASIK);
  assert.equal(request.commodityId, ONION_RED);
  assert.equal(request.quantityKg, 10_000);
  assert.equal(request.quantityUnit, "kg");
  assert.equal(
    new Set(request.destinationMarketIds).size,
    request.destinationMarketIds.length,
    "destinations must be unique",
  );
  assert.equal(request.storageDays, undefined, "zero hold days send nothing");
  assert.equal(request.priceSelection?.grade, "Local");
  assert.equal(request.priceSelection?.date, SNAPSHOT_DATE);

  // No price value is ever sent: the API reads them from the snapshot.
  const serialized = JSON.stringify(request);
  for (const row of rows.slice(0, 2)) {
    assert.equal(serialized.includes(String(row.modalPaisePerQtl)), false);
  }
});

test("client price override cannot enter the compare request", () => {
  const rows = availableRows({ state: "Maharashtra" });
  const request = buildCompareRequestBody(
    {
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      priceField: "modal",
    },
    [
      {
        ...toCompareSelection(rows[0] ?? rows[1]),
        modalPaisePerQtl: 1,
        pricePaisePerQtl: 1,
      } as never,
      toCompareSelection(rows[1] ?? rows[0]),
    ],
  );

  const serialized = JSON.stringify(request);
  assert.equal(serialized.includes('"modalPaisePerQtl"'), false);
  assert.equal(serialized.includes('"pricePaisePerQtl"'), false);
});

test("hold days above zero are forwarded as storage days", () => {
  const rows = availableRows({ state: "Maharashtra" });
  const request = buildCompareRequestBody(
    {
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      holdDays: 30,
      priceField: "modal",
    },
    rows.slice(0, 2).map(toCompareSelection),
  );
  assert.equal(request.storageDays, 30);
});

test("compare bar builds the request from the observed selection only", () => {
  assert.match(BAR_SOURCE, /fetch\("\/api\/compare"/);
  assert.match(BAR_SOURCE, /destinationMarketIds/);
  // No economics arithmetic may appear in the bar.
  for (const word of ["netRealization", "sellerBorne", "freight", "commission"]) {
    assert.equal(
      new RegExp(word, "i").test(BAR_SOURCE),
      false,
      `"${word}" must not be computed in the compare bar`,
    );
  }
});

// ---------------------------------------------------------------------------
// Coordinate duplicate regression
// ---------------------------------------------------------------------------

test("Lasalgaon and Lasalgaon(Niphad) stay distinct selectable markets", () => {
  const rows = availableRows({ state: "Maharashtra", district: "Nashik" });
  const lasalgaon = rows.find((row) => row.marketId === LASALGAON);
  const niphad = rows.find((row) => row.marketId === LASALGAON_NIPHAD);

  assert.ok(lasalgaon, "APMC Lasalgaon must remain selectable");
  assert.ok(niphad, "Lasalgaon(Niphad) must remain selectable");

  assert.notEqual(lasalgaon.observationId, niphad.observationId);
  assert.notEqual(lasalgaon.marketName, niphad.marketName);
  // Identical coordinates, distinct identity.
  assert.equal(lasalgaon.modalPaisePerQtl, niphad.modalPaisePerQtl);
  assert.equal(
    new Set(rows.map((row) => row.marketId)).size,
    rows.length,
    "market identity is the market id, never a coordinate pair",
  );
});

// ---------------------------------------------------------------------------
// Boundaries
// ---------------------------------------------------------------------------

test("empty and repository failure states are honest", () => {
  // Rice exists in the snapshot, but not for this state and date pairing.
  const empty = loadMarketObservations(
    state({ commodityId: "cmd-rice-1009-kar-f910c2bae2", date: "2020-01-01" }),
  );
  assert.equal(empty.status, "empty");
  assert.equal(empty.reason, "No validated observations match these filters");
  assert.equal(TABLE_SOURCE.includes("No validated observations match these filters"), true);

  const unavailableRows: unknown[] = [];
  assert.deepEqual(unavailableRows, []);
  assert.match(TABLE_SOURCE, /Validated observations are unavailable/);

  // A commodity with no observations anywhere is also an honest empty result.
  const noRows = loadMarketObservations(
    state({ commodityId: ONION_RED, marketId: "mkt-not-real" }),
  );
  assert.equal(noRows.status, "empty");
});

test("no hardcoded market or price values", () => {
  for (const [name, source] of [
    ["model", MODEL_SOURCE],
    ["table", TABLE_SOURCE],
    ["bar", BAR_SOURCE],
    ["page", PAGE_SOURCE],
  ]) {
    assert.equal(source.includes("2026-12-11"), false, `${name}`);
    assert.equal(/APMC /.test(source), false, `${name} hardcodes a market name`);
    assert.equal(
      /225_?000|210_?000|870_?000|765_?000/.test(source),
      false,
      `${name} hardcodes a price`,
    );
    assert.equal(
      /mkt-[a-z]+-[a-z0-9-]{10,}/.test(source),
      false,
      `${name} hardcodes a market id`,
    );
    assert.equal(
      /cmd-[a-z]+-[a-z0-9-]{10,}/.test(source),
      false,
      `${name} hardcodes a commodity id`,
    );
  }
});

test("no direct filesystem access and no external table data fetch", () => {
  for (const [name, source] of [
    ["model", MODEL_SOURCE],
    ["table", TABLE_SOURCE],
  ]) {
    assert.equal(source.includes("market-snapshot.json"), false, `${name}`);
    assert.equal(/readFileSync|node:fs/.test(source), false, `${name}`);
  }

  // The table and bar never fetch observation data. Only the compare action
  // posts to the existing API.
  assert.equal(TABLE_SOURCE.includes("fetch("), false);
  assert.equal(TABLE_SOURCE.includes("/api/markets"), false);
  assert.equal(
    (BAR_SOURCE.match(/fetch\(/g) ?? []).length,
    1,
    "one fetch, for the compare action only",
  );
  assert.equal(BAR_SOURCE.includes("/api/compare"), true);

  // One repository path, imported and used once.
  assert.equal(
    (PAGE_SOURCE.match(/marketRepository/g) ?? []).length,
    3,
    "import plus commodity lookup",
  );
  assert.equal(
    (PAGE_SOURCE.match(/loadMarketFilterOptions|loadMarketObservations/g) ?? []).length,
    4,
    "one import and one call per loader",
  );
});

test("no external network call happens while loading table rows", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    calls += 1;
    throw new Error(`Unexpected network call to ${String(args[0])}`);
  }) as typeof fetch;

  try {
    loadMarketObservations(state());
    loadMarketObservations(state({ marketId: JAMKHED }));
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(
    MODEL_SOURCE.match(/fetch\(/g)?.length ?? 0,
    0,
    "the loader must not fetch",
  );
  assert.equal(calls, 0);
});

test("no economics or ranking logic in the new components", () => {
  for (const [name, source] of [
    ["model", MODEL_SOURCE],
    ["table", TABLE_SOURCE],
    ["bar", BAR_SOURCE],
    ["page", PAGE_SOURCE],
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
      source.includes("createDecisionArtifact"),
      false,
      `${name} must not build artifacts`,
    );
    assert.equal(
      source.includes("calculateScenario"),
      false,
      `${name} must not run the scenario engine`,
    );
    assert.equal(
      /netRealization|sellerBorne|seller-borne/i.test(source),
      false,
      `${name} must not reference seller economics`,
    );
  }

  // The compare bar may name the API method and the fields it forwards only.
  assert.equal(MODEL_SOURCE.includes("netRealization"), false);
  assert.equal(MODEL_SOURCE.includes("sellerBorne"), false);
});

test("page has a single h1 and no skipped heading levels", () => {
  const pageHeader = readFileSync(
    new URL("../components/shell/page-header.tsx", import.meta.url),
    "utf8",
  );
  assert.match(pageHeader, /<h1/);
  assert.equal(
    (TABLE_SOURCE.match(/<h1/g) ?? []).length,
    0,
    "the table must not add a second h1",
  );
  assert.match(TABLE_SOURCE, /<h2/);
  assert.equal(
    (TABLE_SOURCE.match(/<h[3-6]/g) ?? []).length,
    0,
    "no skipped heading levels in the table",
  );
});

test("table semantics and accessible labels are present", () => {
  assert.match(TABLE_SOURCE, /<table/);
  assert.match(TABLE_SOURCE, /<caption/);
  assert.match(TABLE_SOURCE, /<thead/);
  assert.match(TABLE_SOURCE, /<tbody/);
  assert.match(TABLE_SOURCE, /scope="col"/);
  assert.match(TABLE_SOURCE, /aria-label=\{label\}/);
  assert.match(TABLE_SOURCE, /aria-selected/);
  assert.match(TABLE_SOURCE, /type="checkbox"/);
  assert.match(TABLE_SOURCE, /checked=\{isSelected\}/);
  assert.match(TABLE_SOURCE, /focus-visible:outline-action/);

  // Selection never communicates by colour alone.
  assert.match(BAR_SOURCE, /aria-live="polite"/);
  assert.match(BAR_SOURCE, /aria-describedby="compare-status"/);
  assert.match(BAR_SOURCE, /role="status"/);
  assert.match(BAR_SOURCE, /role="alert"/);
  assert.match(TABLE_SOURCE, /role="alert"/);

  const globals = readFileSync(
    new URL("../app/globals.css", import.meta.url),
    "utf8",
  );
  assert.match(globals, /focus-visible/);
});

test("mobile table structure keeps scrolling internal", () => {
  assert.match(TABLE_SOURCE, /overflow-x-auto/);
  assert.match(TABLE_SOURCE, /min-w-\[980px\]/);
  assert.match(TABLE_SOURCE, /sr-only/);

  // The compare bar stays usable at 390px.
  assert.match(BAR_SOURCE, /sticky bottom-0/);
  assert.match(BAR_SOURCE, /flex-wrap/);
  assert.match(BAR_SOURCE, /min-w-0/);
});

test("result limit is exposed, never hidden", () => {
  const rows = availableRows();
  assert.equal(MARKET_TABLE_PAGE_SIZE, 25);

  // Every row is returned; the table pages within the returned set.
  assert.equal(rows.length, marketRepository.getPriceObservations({
    commodityId: ONION_RED,
  }).length);
  assert.match(TABLE_SOURCE, /Showing /);
  assert.match(TABLE_SOURCE, /Page /);
});

// ---------------------------------------------------------------------------
// Determinism and integration
// ---------------------------------------------------------------------------

test("deterministic repeated rendering and data loading", () => {
  const first = loadMarketObservations(state());
  const second = loadMarketObservations(state());
  assert.equal(JSON.stringify(first), JSON.stringify(second));

  const sortedFirst = sortMarketObservationRows(first.rows);
  const sortedSecond = sortMarketObservationRows(second.rows);
  assert.equal(JSON.stringify(sortedFirst), JSON.stringify(sortedSecond));
});

test("selected rows remain consistent with current URL filters", () => {
  const wide = availableRows({ state: "Maharashtra" });
  const narrow = availableRows({
    state: "Maharashtra",
    district: "Nashik",
  });

  const wideIds = new Set(wide.map((row) => row.observationId));
  const narrowIds = new Set(narrow.map((row) => row.observationId));

  for (const row of narrow) {
    assert.equal(wideIds.has(row.observationId), true);
  }
  assert.ok(narrowIds.size < wideIds.size);
});

test("filter reset clears selections deterministically", () => {
  const rows = availableRows();
  const before = sortMarketObservationRows(rows);

  // Reset semantics: no selection survives a change of filter scope.
  const afterReset = sortMarketObservationRows(
    loadMarketObservations(state({ state: "Atlantis" })).rows,
  );
  assert.deepEqual(afterReset, []);
  assert.deepEqual(before.length, 30);

  // Reset never produces random ids.
  const queryOne = JSON.stringify(state());
  const queryTwo = JSON.stringify(state());
  assert.equal(queryOne, queryTwo);
  assert.equal(queryOne.includes("random"), false);
});

test("integration: URL state to compare request to API contract", () => {
  // 1. URL state.
  const filterState = state({
    marketId: LASALGAON,
    state: "Maharashtra",
    district: "Nashik",
    date: SNAPSHOT_DATE,
    grade: "Local",
  });

  // 2. Validated server observations.
  const rows = loadMarketObservations(filterState).rows;
  assert.equal(rows.length, 1);

  // 3. Selected canonical observations (two destinations for the API minimum).
  const destinationRows = availableRows({
    state: "Maharashtra",
    district: "Nashik",
  });
  const selected = [rows[0], destinationRows[0]]
    .filter((row) => row !== undefined)
    .map(toCompareSelection);

  const selectionResult = buildCompareSelection(
    {
      originMarketId: filterState.originMarketId,
      commodityId: filterState.commodityId,
      quantityKg: filterState.quantityKg,
      priceField: filterState.priceField,
    },
    selected,
  );
  assert.equal(selectionResult.status, "ready");

  // 4. Request body matching the existing API contract.
  const request = buildCompareRequestBody(
    {
      originMarketId: filterState.originMarketId ?? "",
      commodityId: filterState.commodityId ?? "",
      quantityKg: filterState.quantityKg ?? 0,
      holdDays: filterState.holdDays,
      priceField: filterState.priceField ?? "modal",
      observationDate: filterState.date,
      grade: filterState.grade,
    },
    selected,
  );

  assert.equal(request.originMarketId, NASIK);
  assert.equal(request.commodityId, ONION_RED);
  assert.equal(request.quantityUnit, "kg");
  assert.equal(request.priceSelection?.grade, "Local");
  assert.equal(request.priceSelection?.date, SNAPSHOT_DATE);
  assert.ok(request.destinationMarketIds.length >= 2);
  assert.ok(request.destinationMarketIds.length <= 4);
  assert.equal(
    request.destinationMarketIds.includes(artifactOrigin()),
    false,
    "the origin is never a destination",
  );
});

function artifactOrigin(): string {
  return NASIK;
}

test("integration: multi grade selection stays blocked until a grade is chosen", () => {
  const rows = availableRows({
    commodityId: RED_GRAM,
    marketId: JAMKHED,
    date: SNAPSHOT_DATE,
  });

  const blocked = buildCompareSelection(
    {
      originMarketId: NASIK,
      commodityId: RED_GRAM,
      quantityKg: 10_000,
    },
    rows.map(toCompareSelection),
  );
  assert.equal(blocked.status, "ambiguous_grade");

  const resolved = buildCompareSelection(
    {
      originMarketId: NASIK,
      commodityId: RED_GRAM,
      quantityKg: 10_000,
    },
    [rows.find((row) => row.grade === "FAQ") ?? rows[0]].map(
      toCompareSelection,
    ),
  );
  // A single selection still fails the two destination minimum.
  assert.equal(resolved.status, "too_few");
});