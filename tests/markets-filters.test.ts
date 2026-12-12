import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  DEFAULT_MARKET_FILTER_STATE,
  DECISION_FILTER_KEYS,
  EXPLORATION_FILTER_KEYS,
  MARKET_FILTER_PARAM_KEYS,
  MarketFilterStateSchema,
  buildMarketFilterSearchParams,
  loadMarketFilterOptions,
  parseMarketFilterSearchParams,
} from "../components/markets/market-filter-model.ts";
import {
  OVERVIEW_DEFAULT_COMMODITY_ID,
  OVERVIEW_DEFAULT_ORIGIN_ID,
} from "../components/overview/overview-data.ts";
import { marketRepository } from "../lib/market/repository.ts";
import {
  MAX_ROUTE_QUANTITY_KG,
  MAX_STORAGE_DAYS,
} from "../lib/economics/route.ts";

const ONION_RED = "cmd-onion-red-4d86651905";
const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";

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
const FILTERS_SOURCE = stripComments(
  readFileSync(
    new URL("../components/markets/market-filters.tsx", import.meta.url),
    "utf8",
  ),
);
const PAGE_SOURCE = readFileSync(
  new URL("../app/markets/page.tsx", import.meta.url),
  "utf8",
);

function resolveState(params: Record<string, string | string[] | undefined>) {
  const parsed = parseMarketFilterSearchParams(params);
  return { ...DEFAULT_MARKET_FILTER_STATE, ...parsed.state };
}

// ---------------------------------------------------------------------------
// Defaults and options
// ---------------------------------------------------------------------------

test("default page renders real repository options", () => {
  const state = resolveState({});
  const options = loadMarketFilterOptions(state);

  assert.equal(state.commodityId, OVERVIEW_DEFAULT_COMMODITY_ID);
  assert.equal(state.originMarketId, OVERVIEW_DEFAULT_ORIGIN_ID);
  assert.equal(state.quantityKg, 10_000);
  assert.equal(state.holdDays, 0);
  assert.equal(state.priceField, "modal");
  assert.equal(state.grade, undefined);

  assert.ok(options.commodities.length > 0);
  assert.ok(options.originMarkets.length > 0);
  assert.ok(options.states.length > 0);
  assert.ok(options.dates.length > 0);
  assert.equal(options.dates[0]?.value, "2026-12-11");
  assert.equal(options.originHasValidatedCoordinates, true);
});

test("commodity options come from the repository", () => {
  const state = resolveState({});
  const options = loadMarketFilterOptions(state);
  const registry = marketRepository.listCommodities();
  const byId = new Map(registry.map((item) => [item.id, item]));

  for (const option of options.commodities) {
    const commodity = byId.get(option.value);
    assert.ok(commodity, `${option.value} must be a repository commodity`);
    assert.equal(option.label, commodity.name);
    assert.equal(option.meta, commodity.variety ?? commodity.unit);
  }

  // The selected default is always reachable.
  assert.ok(
    options.commodities.some((option) => option.value === ONION_RED),
  );
});

test("origin market options come from the repository", () => {
  const state = resolveState({});
  const options = loadMarketFilterOptions(state);
  const registry = marketRepository.listMarkets();
  const byId = new Map(registry.map((item) => [item.id, item]));

  for (const option of options.originMarkets) {
    const market = byId.get(option.value);
    assert.ok(market, `${option.value} must be a repository market`);
    assert.equal(option.label, market.name);
    assert.equal(option.meta, `${market.district} · ${market.state}`);
  }

  assert.ok(
    options.originMarkets.some((option) => option.value === NASIK),
  );
});

test("state options come from the repository", () => {
  const options = loadMarketFilterOptions(resolveState({}));
  const expected = [
    ...new Set(marketRepository.listMarkets().map((market) => market.state)),
  ].sort();

  assert.equal(options.states.length, expected.length);
  assert.deepEqual(
    options.states.map((item) => item.value),
    expected,
  );
});

test("district options narrow to the selected state", () => {
  const withoutState = loadMarketFilterOptions(resolveState({}));
  assert.equal(withoutState.districts.length, 0);

  const withState = loadMarketFilterOptions(
    resolveState({ state: "Maharashtra" }),
  );
  const expected = [
    ...new Set(
      marketRepository
        .listMarkets()
        .filter((market) => market.state === "Maharashtra")
        .map((market) => market.district),
    ),
  ].sort();

  assert.deepEqual(
    withState.districts.map((item) => item.value),
    expected,
  );
  // District filtering never mutates the underlying market ids.
  for (const option of withState.districts) {
    assert.ok(option.value.length > 0);
    assert.equal(
      marketRepository
        .listMarkets()
        .some((market) => market.district === option.value),
      true,
      "a district option must be a real district",
    );
  }
});

test("date options come from the repository", () => {
  const options = loadMarketFilterOptions(resolveState({}));
  const expected = [
    ...new Set(
      marketRepository.getPriceObservations().map((item) => item.date),
    ),
  ]
    .sort()
    .reverse();

  assert.deepEqual(options.dates.map((item) => item.value), expected);
  assert.equal(options.dates.length, 1);
});

test("quantity defaults and validates", () => {
  assert.equal(DEFAULT_MARKET_FILTER_STATE.quantityKg, 10_000);

  const ok = MarketFilterStateSchema.safeParse({
    quantityKg: 1,
  });
  assert.equal(ok.success, true);
  assert.equal(
    MarketFilterStateSchema.safeParse({ quantityKg: 10_000 }).success,
    true,
  );
  assert.equal(
    MarketFilterStateSchema.safeParse({ quantityKg: MAX_ROUTE_QUANTITY_KG })
      .success,
    true,
  );

  for (const bad of ["0", "-1", "1.5", "abc", "1e3", ""]) {
    const parsed = parseMarketFilterSearchParams({ qty: bad });
    assert.equal(
      parsed.issues.some((issue) => issue.parameter === "qty"),
      true,
      `${bad} must be rejected`,
    );
  }
});

test("hold day validation uses the existing bounds", () => {
  assert.equal(DEFAULT_MARKET_FILTER_STATE.holdDays, 0);
  assert.equal(
    MarketFilterStateSchema.safeParse({ holdDays: 0 }).success,
    true,
  );
  assert.equal(
    MarketFilterStateSchema.safeParse({ holdDays: MAX_STORAGE_DAYS }).success,
    true,
  );

  for (const bad of ["-1", "1.5", "abc", ""]) {
    const parsed = parseMarketFilterSearchParams({ hold: bad });
    assert.equal(
      parsed.issues.some((issue) => issue.parameter === "hold"),
      true,
      `${bad} must be rejected`,
    );
  }
});

test("price selection options are observed snapshot values", () => {
  assert.match(FILTERS_SOURCE, /Observed modal price/);
  assert.match(FILTERS_SOURCE, /Observed minimum price/);
  assert.match(FILTERS_SOURCE, /Observed maximum price/);

  const haystack = FILTERS_SOURCE.toLowerCase();
  for (const word of [
    "predicted price",
    "expected price",
    "forecast price",
    "ai confidence",
  ]) {
    assert.equal(haystack.includes(word), false, `"${word}" must not appear`);
  }
});

test("grade is never silently selected for an ambiguous pair", () => {
  const jamkhed = loadMarketFilterOptions(
    resolveState({ commodity: RED_GRAM, origin: JAMKHED }),
  );

  assert.deepEqual(
    jamkhed.grades.map((option) => option.value),
    ["FAQ", "Non-FAQ"],
  );
  assert.equal(jamkhed.gradeSelectionRequired, true);
  // The default state must not inject a grade.
  const state = resolveState({ commodity: RED_GRAM, origin: JAMKHED });
  assert.equal(state.grade, undefined);
});

test("multi grade Jamkhed requires explicit selection before resolving", () => {
  const withoutGrade = resolveState({ commodity: RED_GRAM, origin: JAMKHED });
  assert.equal(withoutGrade.grade, undefined);

  // The repository refuses to collapse the pair.
  assert.throws(
    () =>
      marketRepository.getLatestPriceObservation(JAMKHED, RED_GRAM),
    (error: unknown) => {
      assert.equal(
        (error as { code?: string }).code,
        "PRICE_SELECTION_AMBIGUOUS",
      );
      return true;
    },
  );

  // With an explicit grade the pair resolves, and only to that grade.
  for (const grade of ["FAQ", "Non-FAQ"]) {
    const observation = marketRepository.getLatestPriceObservation(
      JAMKHED,
      RED_GRAM,
      grade,
    );
    assert.equal(observation.grade, grade);
  }

  const withGrade = resolveState({ commodity: RED_GRAM, origin: JAMKHED, grade: "FAQ" });
  assert.equal(withGrade.grade, "FAQ");
});

test("invalid market commodity date and scope combinations are reported", () => {
  const unknownMarket = parseMarketFilterSearchParams({ origin: "mkt-not-real" });
  // The URL parses; the id resolves to nothing, which the loader reports.
  assert.equal(unknownMarket.state.originMarketId, "mkt-not-real");
  assert.deepEqual(
    loadMarketFilterOptions({
      ...DEFAULT_MARKET_FILTER_STATE,
      ...unknownMarket.state,
    }).unresolvedIds.map((item) => item.field),
    ["originMarketId"],
  );

  const unknownCommodity = parseMarketFilterSearchParams({
    commodity: "cmd-not-real",
  });
  assert.equal(unknownCommodity.state.commodityId, "cmd-not-real");
  assert.deepEqual(
    loadMarketFilterOptions({
      ...DEFAULT_MARKET_FILTER_STATE,
      ...unknownCommodity.state,
    }).unresolvedIds.map((item) => item.field),
    ["commodityId"],
  );

  const unknownDate = parseMarketFilterSearchParams({ date: "2020-01-01" });
  // The date parses as ISO, so it is carried through for the option loader to
  // report rather than silently replaced.
  assert.equal(unknownDate.state.date, "2020-01-01");

  const malformedDate = parseMarketFilterSearchParams({ date: "01/01/2020" });
  assert.ok(
    malformedDate.issues.some((issue) => issue.parameter === "date"),
  );

  const impossibleDistrict = {
    state: "Maharashtra",
    district: "Nowhere District",
  };
  const districtState = resolveState(impossibleDistrict);
  // The district parses as a label, so it is carried through and reported by
  // the loader rather than silently rewritten or dropped.
  assert.equal(districtState.state, "Maharashtra");
  assert.equal(districtState.district, "Nowhere District");
  assert.deepEqual(
    loadMarketFilterOptions(districtState).unresolvedIds.map((item) => item.field),
    ["district"],
  );
});

test("unknown query parameters are reported, not ignored", () => {
  const parsed = parseMarketFilterSearchParams({
    commodity: ONION_RED,
    surprised: "value",
    other: "x",
  });

  assert.deepEqual(parsed.unknownParameters.sort(), ["other", "surprised"]);
  // The recognised parameters still applied.
  assert.equal(parsed.state.commodityId, ONION_RED);
  assert.deepEqual(parsed.issues, []);
});

test("duplicate parameters are rejected", () => {
  const parsed = parseMarketFilterSearchParams({ qty: ["10000", "20000"] });
  assert.ok(
    parsed.issues.some((issue) => issue.parameter === "qty"),
  );
  assert.deepEqual(parsed.state, {});
});

// ---------------------------------------------------------------------------
// URL state
// ---------------------------------------------------------------------------

test("URL state round trips", () => {
  const params = {
    commodity: ONION_RED,
    origin: NASIK,
    qty: "25000",
    hold: "15",
    price: "max",
    grade: "Local",
    state: "Maharashtra",
    district: "Nashik",
    date: "2026-12-11",
  };

  const state = resolveState(params);
  assert.equal(state.quantityKg, 25_000);
  assert.equal(state.holdDays, 15);
  assert.equal(state.priceField, "max");

  const query = buildMarketFilterSearchParams(state);
  const reparsed = parseMarketFilterSearchParams(
    Object.fromEntries(new URLSearchParams(query)),
  );
  assert.deepEqual(reparsed.state, state);
});

test("back and forward compatible URL state is deterministic", () => {
  const query = buildMarketFilterSearchParams({
    commodityId: ONION_RED,
    originMarketId: NASIK,
    quantityKg: 10_000,
    holdDays: 0,
    priceField: "modal",
    grade: "Local",
    state: "Maharashtra",
    district: "Nashik",
    date: "2026-12-11",
  });

  const first = parseMarketFilterSearchParams(
    Object.fromEntries(new URLSearchParams(query)),
  );
  const second = parseMarketFilterSearchParams(
    Object.fromEntries(new URLSearchParams(query)),
  );

  assert.deepEqual(first.state, second.state);
  assert.deepEqual(first.issues, second.issues);
  assert.deepEqual(first.unknownParameters, second.unknownParameters);
  assert.equal(buildMarketFilterSearchParams(first.state), query);
});

test("reset restores the deterministic defaults", () => {
  const dirty = resolveState({
    commodity: "cmd-not-real",
    qty: "999",
    state: "Atlantis",
  });

  const resetQuery = buildMarketFilterSearchParams({
    ...DEFAULT_MARKET_FILTER_STATE,
  });
  const resetState = parseMarketFilterSearchParams(
    Object.fromEntries(new URLSearchParams(resetQuery)),
  ).state;

  assert.deepEqual(resetState, DEFAULT_MARKET_FILTER_STATE);
  // Never a randomly generated state.
  assert.equal(resetQuery, buildMarketFilterSearchParams(DEFAULT_MARKET_FILTER_STATE));
  assert.notEqual(resetState, dirty.state);
});

test("reset never produces random identifiers", () => {
  const first = buildMarketFilterSearchParams(DEFAULT_MARKET_FILTER_STATE);
  const second = buildMarketFilterSearchParams(DEFAULT_MARKET_FILTER_STATE);
  assert.equal(first, second);
  assert.equal(first.includes("random"), false);
  assert.equal(first.includes("uuid"), false);
});

// ---------------------------------------------------------------------------
// Boundaries
// ---------------------------------------------------------------------------

test("no direct filesystem access and no duplicated data path", () => {
  for (const [name, source] of [
    ["model", MODEL_SOURCE],
    ["filters", FILTERS_SOURCE],
  ]) {
    assert.equal(
      source.includes("market-snapshot.json"),
      false,
      `${name} must not read the snapshot file`,
    );
    assert.equal(
      /readFileSync|node:fs/.test(source),
      false,
      `${name} must not touch the filesystem`,
    );
    assert.equal(/fetch\(/.test(source), false, `${name} must not fetch`);
  }

  // The model is the only data path; the component only receives options.
  assert.equal(FILTERS_SOURCE.includes("marketRepository"), false);
  assert.equal(FILTERS_SOURCE.includes("loadMarketFilterOptions"), false);
  assert.equal(
    (PAGE_SOURCE.match(/marketRepository/g) ?? []).length,
    3,
    "one import and two accessor calls",
  );
  assert.equal(
    (PAGE_SOURCE.match(/marketRepository\.get\w+\(/g) ?? []).length,
    2,
  );
  assert.equal(
    (PAGE_SOURCE.match(/loadMarketFilterOptions|loadMarketObservations/g) ?? [])
      .length,
    4,
    "one import and one call per loader",
  );
});

test("no external API calls", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    calls += 1;
    throw new Error(`Unexpected network call to ${String(args[0])}`);
  }) as typeof fetch;

  try {
    loadMarketFilterOptions(resolveState({}));
    loadMarketFilterOptions(resolveState({ commodity: RED_GRAM, origin: JAMKHED }));
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(
    FILTERS_SOURCE.includes("/api/markets"),
    false,
    "the component must not call the API for options",
  );
  assert.equal(calls, 0);
});

test("no hardcoded commodity market or date values", () => {
  for (const [name, source] of [
    ["model", MODEL_SOURCE],
    ["filters", FILTERS_SOURCE],
    ["page", PAGE_SOURCE],
  ]) {
    assert.equal(
      source.includes("2026-12-11"),
      false,
      `${name} must not hardcode a snapshot date`,
    );
    assert.equal(
      /"Onion"|Onion · Red/.test(source),
      false,
      `${name} must not hardcode a commodity`,
    );
    assert.equal(
      /APMC (Nasik|Sinner|Lasalgaon|Jamkhed)\b/.test(source),
      false,
      `${name} must not hardcode a market name`,
    );
    assert.equal(
      /cmd-[a-z0-9-]{10,}/.test(source),
      false,
      `${name} must not hardcode a commodity id`,
    );
  }

  // The model imports its defaults from the validated Overview context.
  assert.match(MODEL_SOURCE, /OVERVIEW_DEFAULT_COMMODITY_ID/);
  assert.match(MODEL_SOURCE, /OVERVIEW_DEFAULT_ORIGIN_ID/);
  assert.match(MODEL_SOURCE, /OVERVIEW_DEFAULT_QUANTITY_KG/);
});

test("no economics or ranking logic is duplicated", () => {
  for (const [name, source] of [
    ["model", MODEL_SOURCE],
    ["filters", FILTERS_SOURCE],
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
      `${name} must not rank or compare`,
    );
    assert.equal(
      source.includes("calculateScenario"),
      false,
      `${name} must not run the scenario engine`,
    );
    assert.equal(
      /netRealization|sellerBorne|seller-borne/i.test(source),
      false,
      `${name} must not compute net realization`,
    );
    assert.equal(
      source.includes("createDecisionArtifact"),
      false,
      `${name} must not touch decision artifacts`,
    );
  }
});

test("filter keys are grouped as exploration and decision context", () => {
  assert.deepEqual([...EXPLORATION_FILTER_KEYS], [
    "commodity",
    "market",
    "state",
    "district",
    "date",
    "grade",
  ]);
  assert.deepEqual([...DECISION_FILTER_KEYS], [
    "origin",
    "qty",
    "hold",
    "price",
  ]);
  assert.equal(
    MARKET_FILTER_PARAM_KEYS.length,
    EXPLORATION_FILTER_KEYS.length + DECISION_FILTER_KEYS.length + 1,
  );
});

test("accessible labels and units are present", () => {
  assert.match(FILTERS_SOURCE, /<label[\s\S]*htmlFor=\{id\}/);
  assert.match(FILTERS_SOURCE, /role="combobox"/);
  assert.match(FILTERS_SOURCE, /aria-expanded/);
  assert.match(FILTERS_SOURCE, /aria-activedescendant/);
  assert.match(FILTERS_SOURCE, /role="listbox"/);
  assert.match(FILTERS_SOURCE, /role="option"/);
  assert.match(FILTERS_SOURCE, /aria-selected/);
  assert.match(FILTERS_SOURCE, /Quantity \(kg\)/);
  assert.match(FILTERS_SOURCE, /Hold \/ storage days/);
  assert.match(FILTERS_SOURCE, /Unit: kg/);
  assert.match(FILTERS_SOURCE, /0 days means storage is not requested/);
  assert.match(FILTERS_SOURCE, /type="number"/);
  assert.match(FILTERS_SOURCE, /inputMode="numeric"/);

  const globals = readFileSync(
    new URL("../app/globals.css", import.meta.url),
    "utf8",
  );
  assert.match(globals, /focus-visible/);
});

test("mobile layout has no page level overflow", () => {
  assert.match(FILTERS_SOURCE, /grid-cols-1/);
  assert.match(FILTERS_SOURCE, /sm:grid-cols-2/);
  assert.match(FILTERS_SOURCE, /min-w-0/);
  assert.match(PAGE_SOURCE, /grid-cols-1/);
  assert.match(PAGE_SOURCE, /sm:grid-cols-2/);
});

test("page level overflow and breakpoints come from the design system", () => {
  const globals = readFileSync(
    new URL("../app/globals.css", import.meta.url),
    "utf8",
  );
  assert.match(globals, /max-width:\s*1440px/);
  assert.match(globals, /padding-inline:\s*16px/);
  assert.match(globals, /padding-inline:\s*24px/);
});

// ---------------------------------------------------------------------------
// Integration
// ---------------------------------------------------------------------------

test("integration: URL filters resolve to validated server state", () => {
  // 1. URL parameters.
  const params = {
    commodity: ONION_RED,
    origin: NASIK,
    qty: "10000",
    hold: "0",
    price: "modal",
    grade: "Local",
  };

  // 2. Validated server state.
  const parsed = parseMarketFilterSearchParams(params);
  const state = { ...DEFAULT_MARKET_FILTER_STATE, ...parsed.state };
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.unknownParameters, []);

  // 3. Repository selection.
  const options = loadMarketFilterOptions(state);
  const repositoryMarket = marketRepository.getMarketById(
    state.originMarketId ?? "",
  );
  const repositoryCommodity = marketRepository.getCommodityById(
    state.commodityId ?? "",
  );

  // 4. Serializable props, with no silent substitution.
  const marketOption = options.originMarkets.find(
    (option) => option.value === state.originMarketId,
  );
  const commodityOption = options.commodities.find(
    (option) => option.value === state.commodityId,
  );
  assert.ok(marketOption);
  assert.ok(commodityOption);
  assert.equal(marketOption.label, repositoryMarket.name);
  assert.equal(commodityOption.label, repositoryCommodity.name);
  assert.equal(commodityOption.meta, repositoryCommodity.variety ?? repositoryCommodity.unit);

  const serialized = JSON.parse(JSON.stringify({ state, options }));
  assert.equal(serialized.state.commodityId, ONION_RED);
  assert.equal(serialized.options.originHasValidatedCoordinates, true);

  // A grade-scoped pair resolves without collapsing anything.
  assert.equal(serialized.state.grade, "Local");
});

test("integration: Jamkhed red gram stays ambiguous until a grade is chosen", () => {
  const params = { commodity: RED_GRAM, origin: JAMKHED, qty: "10000" };
  const state = resolveState(params);
  const options = loadMarketFilterOptions(state);

  assert.equal(state.grade, undefined);
  assert.equal(options.gradeSelectionRequired, true);
  assert.deepEqual(
    options.grades.map((option) => option.value),
    ["FAQ", "Non-FAQ"],
  );

  const resolved = resolveState({ ...params, grade: "FAQ" });
  assert.equal(resolved.grade, "FAQ");
  assert.equal(
    marketRepository.getLatestPriceObservation(JAMKHED, RED_GRAM, "FAQ")
      .grade,
    "FAQ",
  );
});

test("deterministic repeated rendering and data loading", () => {
  const first = loadMarketFilterOptions(resolveState({}));
  const second = loadMarketFilterOptions(resolveState({}));
  assert.equal(JSON.stringify(first), JSON.stringify(second));

  const query = buildMarketFilterSearchParams(
    resolveState({ commodity: ONION_RED }),
  );
  assert.equal(
    query,
    buildMarketFilterSearchParams(resolveState({ commodity: ONION_RED })),
  );
});

test("explicit state scope replaces the origin district narrowing", () => {
  const base = {
    commodityId: ONION_RED,
    originMarketId: NASIK,
    quantityKg: 10_000,
    holdDays: 0,
    priceField: "modal" as const,
  };

  // With no state, the origin's own district narrows the view.
  const scoped = loadMarketFilterOptions(base);
  assert.equal(scoped.originMarketsTotal, 17);
  assert.equal(scoped.originDistrictHint, "Nashik · Maharashtra");

  // Selecting a state must widen to that whole state, not stay capped by the
  // origin district, or the scope notice would misreport what is available.
  const maharashtra = loadMarketFilterOptions({
    ...base,
    state: "Maharashtra",
  });
  assert.equal(maharashtra.originMarketsTotal, 183);
  assert.equal(maharashtra.originDistrictHint, "Maharashtra");
  assert.equal(maharashtra.commoditiesTotal, 137);

  // Adding a district narrows back down.
  const nashik = loadMarketFilterOptions({
    ...base,
    state: "Maharashtra",
    district: "Nashik",
  });
  assert.equal(nashik.originMarketsTotal, 17);

  // Clearing the origin falls back to the full registry.
  const noOrigin = loadMarketFilterOptions({
    commodityId: ONION_RED,
    quantityKg: 10_000,
    holdDays: 0,
    priceField: "modal",
  });
  assert.equal(noOrigin.originMarketsTotal, 1_851);
  assert.equal(noOrigin.originDistrictHint, null);
});

test("options load without mutating repository data", () => {
  const before = JSON.stringify(marketRepository.listMarkets());
  loadMarketFilterOptions(resolveState({ state: "Maharashtra" }));
  assert.equal(JSON.stringify(marketRepository.listMarkets()), before);
});