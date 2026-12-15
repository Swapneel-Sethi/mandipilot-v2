import assert from "node:assert/strict";
import test from "node:test";
import * as marketsRoute from "../app/api/markets/route.ts";
import * as sourcesRoute from "../app/api/sources/route.ts";
import * as compareRoute from "../app/api/compare/route.ts";
import * as scenarioRoute from "../app/api/scenario/route.ts";
import {
  ApiErrorSchema as MarketsApiErrorSchema,
  MarketsResponseSchema,
} from "../app/api/markets/route.ts";
import { SourcesResponseSchema } from "../app/api/sources/route.ts";
import { CompareResponseSchema } from "../app/api/compare/route.ts";
import {
  SCENARIO_VERIFICATION_CHECK_IDS,
  ScenarioResponseSchema,
} from "../app/api/scenario/route.ts";
import { verifyDecisionArtifact, ARTIFACT_VERIFICATION_CHECK_IDS } from "../lib/decision/artifact.ts";
import type { DecisionArtifact } from "../lib/decision/artifact.ts";
import { bundledMarketRepository } from "../lib/market/repository.ts";
import { maharashtraRepository } from "../lib/market/maharashtra.ts";
const marketRepository = maharashtraRepository(bundledMarketRepository);
import { calculateRouteEconomics } from "../lib/economics/route.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const YEOLA = "mkt-maharashtra-nashik-apmc-yeola-2aa55a40f2";
const NANDGAON = "mkt-maharashtra-nashik-apmc-nandgaon-fa1072c3a8";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
const DEVALA = "mkt-maharashtra-nashik-apmc-devala-4cc3f231de";
const ONION_RED = "cmd-onion-red-4d86651905";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";
const RICE = "cmd-rice-1009-kar-f910c2bae2";
const SOURCE_ID = "src-ogd-agmarknet-daily-mandi";
const SOURCE_PAYLOAD_SHA256 =
  "e658dd2eb6d34bc12a7f150ee2d62218dfd13b2d4e7aa17a86255a00527e8583";
const LASALGAON_OBSERVATION = "obs-88d5c279ce92d2d330e8";
const SNAPSHOT_DATE = "2026-12-11";

type ApiResult = { status: number; body: unknown; raw: string };

async function get(
  handler: (request: Request) => Promise<Response>,
  path: string,
): Promise<ApiResult> {
  const response = await handler(new Request(`http://localhost${path}`));
  const raw = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    body = raw;
  }
  return { status: response.status, body, raw };
}

async function post(
  handler: (request: Request) => Promise<Response>,
  path: string,
  body: unknown,
): Promise<ApiResult> {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  const response = await handler(
    new Request(`http://localhost${path}`, {
      method: "POST",
      body: payload,
      headers: { "content-type": "application/json" },
    }),
  );
  const raw = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = raw;
  }
  return { status: response.status, body: parsed, raw };
}

const getMarkets = (path: string) => get(marketsRoute.GET, `/api/markets${path}`);
const getSources = () => get(sourcesRoute.GET, "/api/sources");
const postCompare = (body: unknown) => post(compareRoute.POST, "/api/compare", body);
const postScenario = (body: unknown) => post(scenarioRoute.POST, "/api/scenario", body);

function asRecord(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

function errorOf(value: unknown): {
  code: string;
  message: string;
  details?: Record<string, unknown>;
} {
  const error = asRecord(asRecord(value).error) as {
    code?: unknown;
    message?: unknown;
    details?: Record<string, unknown>;
  };
  return {
    code: String(error.code ?? ""),
    message: String(error.message ?? ""),
    ...(error.details === undefined ? {} : { details: error.details }),
  };
}

function compareRequest(
  destinationMarketIds: string[],
  overrides: Record<string, unknown> | undefined = {},
) {
  return {
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    quantityUnit: "kg",
    destinationMarketIds,
    priceSelection: { field: "modal", grade: "Local" },
    ...overrides,
  };
}

async function verifiedComparison(): Promise<ApiResult> {
  const result = await postCompare(compareRequest([LASALGAON, SINNER]));
  assert.equal(result.status, 200, result.raw);
  return result;
}

async function scenarioArtifact(): Promise<DecisionArtifact> {
  const comparison = await verifiedComparison();
  return asRecord(comparison.body).decisionArtifact as DecisionArtifact;
}

function assertErrorShape(result: ApiResult, label: string): void {
  assert.equal(
    MarketsApiErrorSchema.safeParse(result.body).success,
    true,
    `${label}: body must match { error: { code, message, details? } } — ${result.raw.slice(0, 200)}`,
  );
  const error = errorOf(result.body);
  assert.ok(error.code.length > 0, `${label}: code`);
  assert.ok(error.message.length > 0, `${label}: message`);
}

// ---------------------------------------------------------------------------
// Cross endpoint contracts
// ---------------------------------------------------------------------------

test("every successful response conforms to its strict response schema", async () => {
  const markets = MarketsResponseSchema.safeParse(
    (await getMarkets(`?marketId=${LASALGAON}&commodityId=${ONION_RED}`)).body,
  );
  assert.equal(markets.success, true, markets.success ? "" : JSON.stringify(markets.error.issues));

  const sources = SourcesResponseSchema.safeParse(
    (await getSources()).body,
  );
  assert.equal(sources.success, true);

  const compare = CompareResponseSchema.safeParse(
    (await verifiedComparison()).body,
  );
  assert.equal(compare.success, true, compare.success ? "" : JSON.stringify(compare.error.issues));

  const artifact = await scenarioArtifact();
  const scenario = ScenarioResponseSchema.safeParse(
    (
      await postScenario({
        baseline: artifact,
        overrides: { destinationPricePaisePerQtl: 220_000 },
      })
    ).body,
  );
  assert.equal(scenario.success, true, scenario.success ? "" : JSON.stringify(scenario.error.issues));
});

test("every error response conforms to the shared error contract", async () => {
  const failures = [
    await getMarkets("?limit=0"),
    await getMarkets("?marketId=mkt-not-real"),
    await getMarkets("?commodityId=cmd-not-real"),
    await getMarkets(`?marketId=${JAMKHED}&commodityId=${RED_GRAM}`),
    await getMarkets("?bogus=1"),
    await postCompare("{ bad"),
    await postCompare({}),
    await postCompare(compareRequest([LASALGAON])),
    await postCompare(compareRequest(["mkt-a", "mkt-b"])),
    await postScenario("{ bad"),
    await postScenario({}),
    await postScenario({ baseline: await scenarioArtifact(), overrides: { nope: 1 } }),
    await postScenario({
      baseline: { ...(await scenarioArtifact()), decisionId: "mpd1_" + "a".repeat(43) },
      overrides: {},
    }),
  ];

  for (const failure of failures) {
    assert.ok(failure.status >= 400, `expected an error status for ${failure.raw.slice(0, 80)}`);
    assertErrorShape(failure, `status ${failure.status}`);
  }
});

test("unknown JSON fields and query parameters are rejected", async () => {
  const unknownQuery = await getMarkets("?unexpected=1");
  assert.equal(unknownQuery.status, 400);
  assertErrorShape(unknownQuery, "unknown query parameter");

  const unknownField = await postCompare({
    ...compareRequest([LASALGAON, SINNER]),
    injected: "value",
  });
  assert.equal(unknownField.status, 400);
  assertErrorShape(unknownField, "unknown compare field");

  const unknownOverride = await postScenario({
    baseline: await scenarioArtifact(),
    overrides: { injected: 1 },
  });
  assert.equal(unknownOverride.status, 400);
  assertErrorShape(unknownOverride, "unknown scenario override");
});

test("malformed JSON never reaches business logic", async () => {
  for (const payload of ["{ not json", "", "{\"originMarketId\":", "undefined", "NaN"]) {
    const compare = await postCompare(payload);
    assert.equal(compare.status, 400, `${payload.slice(0, 20)} -> ${compare.status}`);
    assertErrorShape(compare, "malformed compare json");
    assert.equal(errorOf(compare.body).code, "INVALID_JSON", payload);

    const scenario = await postScenario(payload);
    assert.equal(scenario.status, 400, `${payload.slice(0, 20)} -> ${scenario.status}`);
    assertErrorShape(scenario, "malformed scenario json");
    assert.equal(errorOf(scenario.body).code, "INVALID_JSON", payload);
  }
});

test("valid JSON of the wrong shape is rejected as an invalid request", async () => {
  for (const payload of ["null", "[]", "[1,2,3]", "\"a string\"", "42"]) {
    const compare = await postCompare(payload);
    assert.equal(compare.status, 400, payload);
    assert.equal(errorOf(compare.body).code, "INVALID_REQUEST", payload);
    assertErrorShape(compare, payload);

    const scenario = await postScenario(payload);
    assert.equal(scenario.status, 400, payload);
    assert.equal(errorOf(scenario.body).code, "INVALID_REQUEST", payload);
    assertErrorShape(scenario, payload);
  }
});

test("each route exports exactly one HTTP verb so the framework can reject the rest", () => {
  const verbs = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

  const exported = (module: Record<string, unknown>) =>
    verbs.filter((verb) => typeof module[verb] === "function");

  assert.deepEqual(exported(marketsRoute as unknown as Record<string, unknown>), ["GET"]);
  assert.deepEqual(exported(sourcesRoute as unknown as Record<string, unknown>), ["GET"]);
  assert.deepEqual(exported(compareRoute as unknown as Record<string, unknown>), ["POST"]);
  assert.deepEqual(exported(scenarioRoute as unknown as Record<string, unknown>), ["POST"]);
});

test("handlers do not branch on the request method", async () => {
  // The handler is method agnostic by design; Next.js enforces the verb set
  // from the exported symbols above. Calling a GET handler with another verb
  // must still produce a well formed response rather than crashing.
  const response = await marketsRoute.GET(
    new Request("http://localhost/api/markets?query=lasalgaon", { method: "DELETE" }),
  );
  assert.equal(response.status, 200);
  const parsed = MarketsResponseSchema.safeParse(await response.json());
  assert.equal(parsed.success, true);
});

test("repeated identical requests produce identical business output", async () => {
  const marketsFirst = await getMarkets(`?marketId=${LASALGAON}&commodityId=${ONION_RED}`);
  const marketsSecond = await getMarkets(`?marketId=${LASALGAON}&commodityId=${ONION_RED}`);
  assert.equal(marketsFirst.raw, marketsSecond.raw);

  const sourcesFirst = await getSources();
  const sourcesSecond = await getSources();
  assert.equal(sourcesFirst.raw, sourcesSecond.raw);

  const compareFirst = await verifiedComparison();
  const compareSecond = await verifiedComparison();
  assert.equal(compareFirst.raw, compareSecond.raw);
  assert.equal(
    asRecord(compareFirst.body).decisionId,
    asRecord(compareSecond.body).decisionId,
  );

  const artifact = await scenarioArtifact();
  const scenarioFirst = await postScenario({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 220_000, storageDays: 30 },
  });
  const scenarioSecond = await postScenario({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 220_000, storageDays: 30 },
  });
  assert.equal(scenarioFirst.raw, scenarioSecond.raw);
});

test("display timestamps never affect decision identity", async () => {
  const first = await verifiedComparison();
  const second = await verifiedComparison();

  const firstArtifact = asRecord(first.body).decisionArtifact as DecisionArtifact;
  const secondArtifact = asRecord(second.body).decisionArtifact as DecisionArtifact;

  assert.equal(firstArtifact.decisionId, secondArtifact.decisionId);
  assert.equal(
    firstArtifact.metadata.createdAt,
    secondArtifact.metadata.createdAt,
    "createdAt is derived from the snapshot, so it is display-only and stable",
  );

  // The identity deliberately excludes creation metadata, so rewriting
  // createdAt must leave the artifact valid and the id unchanged.
  const withDifferentMetadata = {
    ...firstArtifact,
    metadata: {
      ...firstArtifact.metadata,
      createdAt: "1999-01-01T00:00:00.000Z",
    },
  };
  const rewritten = verifyDecisionArtifact(
    withDifferentMetadata as DecisionArtifact,
  );
  assert.equal(rewritten.passed, true);
  assert.equal(
    withDifferentMetadata.decisionId,
    firstArtifact.decisionId,
    "creation metadata must not enter the decision identity",
  );

  // By contrast, altering decision evidence breaks the identity.
  const withAlteredEvidence = {
    ...firstArtifact,
    economicsSummary: {
      ...firstArtifact.economicsSummary,
      netRealizationPaise: firstArtifact.economicsSummary.netRealizationPaise + 1,
    },
  };
  assert.equal(
    verifyDecisionArtifact(withAlteredEvidence as DecisionArtifact).passed,
    false,
    "altering economics must break the id recomputation",
  );
});

// ---------------------------------------------------------------------------
// Markets API hardening
// ---------------------------------------------------------------------------

test("markets default request returns canonical pagination metadata", async () => {
  const result = await getMarkets("");
  assert.equal(result.status, 200);

  const parsed = MarketsResponseSchema.parse(result.body);
  assert.equal(parsed.selection.limit, 100);
  assert.equal(parsed.markets.length, 100);
  assert.equal(parsed.counts.markets, marketRepository.listMarkets().length);
  assert.equal(parsed.counts.marketsReturned, 100);
});

test("markets filters return exactly the requested scope", async () => {
  const marketOnly = MarketsResponseSchema.parse(
    (await getMarkets(`?marketId=${LASALGAON}`)).body,
  );
  assert.equal(marketOnly.markets.length, 1);
  assert.equal(marketOnly.markets[0]?.id, LASALGAON);

  const commodityOnly = MarketsResponseSchema.parse(
    (await getMarkets(`?commodityId=${ONION_RED}&limit=5`)).body,
  );
  assert.equal(commodityOnly.commodities.length, 1);
  assert.ok(commodityOnly.prices.length > 0);

  const pair = MarketsResponseSchema.parse(
    (await getMarkets(`?marketId=${LASALGAON}&commodityId=${ONION_RED}`)).body,
  );
  assert.equal(pair.prices.length, 1);
  assert.equal(pair.grades.length, 1);
});

test("markets grade and date filters resolve explicitly", async () => {
  const faq = MarketsResponseSchema.parse(
    (
      await getMarkets(
        `?marketId=${JAMKHED}&commodityId=${RED_GRAM}&grade=FAQ`,
      )
    ).body,
  );
  assert.equal(faq.prices.length, 1);
  assert.equal(faq.prices[0]?.grade, "FAQ");

  const dated = MarketsResponseSchema.parse(
    (
      await getMarkets(
        `?marketId=${LASALGAON}&commodityId=${ONION_RED}&date=${SNAPSHOT_DATE}`,
      )
    ).body,
  );
  assert.equal(dated.prices.length, 1);
  assert.equal(dated.prices[0]?.date, SNAPSHOT_DATE);
});

test("markets state district and text filters narrow deterministically", async () => {
  const state = MarketsResponseSchema.parse(
    (await getMarkets("?state=Maharashtra&district=Nashik&limit=8")).body,
  );
  assert.equal(state.markets.length, 8);
  assert.ok(state.markets.every((market) => market.state === "Maharashtra"));

  const query = MarketsResponseSchema.parse(
    (await getMarkets("?query=lasalgaon")).body,
  );
  assert.deepEqual(
    query.markets.map((market) => market.name),
    ["APMC Lasalgaon", "Lasalgaon(Niphad)", "Lasalgaon(Vinchur)"],
  );

  // Repeated requests must be byte identical, not merely equivalent.
  assert.equal(
    (await getMarkets("?state=Maharashtra&district=Nashik&limit=8")).raw,
    (await getMarkets("?state=Maharashtra&district=Nashik&limit=8")).raw,
  );
});

test("markets limit bounds are enforced exactly", async () => {
  assert.equal(MarketsResponseSchema.parse((await getMarkets("")).body).markets.length, 100);
  assert.equal(MarketsResponseSchema.parse((await getMarkets("?limit=500")).body).markets.length, Math.min(500, marketRepository.listMarkets().length));

  for (const value of ["501", "0", "-1", "abc", "1.5"]) {
    const result = await getMarkets(`?limit=${value}`);
    assert.equal(result.status, 400, `limit=${value}`);
    assertErrorShape(result, `limit=${value}`);
  }
});

test("markets duplicate and unknown query parameters are rejected", async () => {
  const duplicate = await getMarkets("?limit=5&limit=6");
  assert.equal(duplicate.status, 400);
  assertErrorShape(duplicate, "duplicate query parameter");

  const unknown = await getMarkets("?sort=name");
  assert.equal(unknown.status, 400);
  assertErrorShape(unknown, "unknown query parameter");
});

test("markets contradictory filter combinations are rejected", async () => {
  for (const extra of ["query=onion", "state=Maharashtra", "district=Nashik"]) {
    const withMarket = await getMarkets(`?marketId=${LASALGAON}&${extra}`);
    assert.equal(withMarket.status, 400, `marketId + ${extra}`);
    assertErrorShape(withMarket, `marketId + ${extra}`);

    const withCommodity = await getMarkets(`?commodityId=${ONION_RED}&${extra}`);
    assert.equal(withCommodity.status, 400, `commodityId + ${extra}`);
    assertErrorShape(withCommodity, `commodityId + ${extra}`);
  }
});

test("markets returns 404 for unknown market commodity grade and date", async () => {
  const cases: Array<[string, string]> = [
    ["?marketId=mkt-not-real", "MARKET_NOT_FOUND"],
    ["?commodityId=cmd-not-real", "COMMODITY_NOT_FOUND"],
    [`?marketId=${JAMKHED}&commodityId=${RED_GRAM}&grade=Nope`, "PRICE_NOT_FOUND"],
    [`?marketId=${LASALGAON}&commodityId=${ONION_RED}&date=2020-01-01`, "PRICE_NOT_FOUND"],
    [`?marketId=${LASALGAON}&commodityId=${RICE}`, "PRICE_NOT_FOUND"],
  ];

  for (const [path, code] of cases) {
    const result = await getMarkets(path);
    assert.equal(result.status, 404, path);
    assert.equal(errorOf(result.body).code, code, path);
    assertErrorShape(result, path);
  }
});

test("markets multi grade ambiguity is surfaced with the available grades", async () => {
  const result = await getMarkets(`?marketId=${JAMKHED}&commodityId=${RED_GRAM}`);
  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "PRICE_SELECTION_AMBIGUOUS");
  assert.deepEqual(errorOf(result.body).details?.grades, ["FAQ", "Non-FAQ"]);
});

test("markets prices preserve every official observation field as integer paise", async () => {
  const parsed = MarketsResponseSchema.parse(
    (await getMarkets(`?commodityId=${ONION_RED}&limit=8`)).body,
  );

  for (const price of parsed.prices) {
    assert.ok(price.id.startsWith("obs-"), "observation id");
    assert.ok(price.marketId.length > 0, "market id");
    assert.ok(price.commodityId.length > 0, "commodity id");
    assert.match(price.date, /^\d{4}-\d{2}-\d{2}$/, "date");
    assert.ok(price.grade.length > 0, "grade");
    assert.equal(price.sourceId, SOURCE_ID, "source id");
    for (const value of [
      price.minPaisePerQtl,
      price.maxPaisePerQtl,
      price.modalPaisePerQtl,
    ]) {
      assert.equal(Number.isSafeInteger(value), true, "integer paise");
      assert.ok(value > 0);
    }
    assert.ok(
      price.minPaisePerQtl <= price.modalPaisePerQtl &&
        price.modalPaisePerQtl <= price.maxPaisePerQtl,
      "price ordering",
    );
  }
});

test("markets never merges multiple grade observations", async () => {
  const parsed = MarketsResponseSchema.parse(
    (await getMarkets(`?marketId=${JAMKHED}&commodityId=${RED_GRAM}&date=${SNAPSHOT_DATE}`)).body,
  );

  assert.equal(parsed.prices.length, 2);
  assert.deepEqual(
    parsed.prices.map((price) => price.grade).sort(),
    ["FAQ", "Non-FAQ"],
  );
  assert.equal(new Set(parsed.prices.map((price) => price.id)).size, 2);
  assert.notEqual(
    parsed.prices[0]?.modalPaisePerQtl,
    parsed.prices[1]?.modalPaisePerQtl,
  );

  // A single-grade filter must still isolate exactly one record.
  const faq = MarketsResponseSchema.parse(
    (
      await getMarkets(
        `?marketId=${JAMKHED}&commodityId=${RED_GRAM}&grade=FAQ`,
      )
    ).body,
  );
  assert.equal(faq.prices.length, 1);
});

// ---------------------------------------------------------------------------
// Sources API hardening
// ---------------------------------------------------------------------------

test("sources response reconciles counts with the repository metadata", async () => {
  const result = await getSources();
  assert.equal(result.status, 200);

  const parsed = SourcesResponseSchema.parse(result.body);
  const metadata = marketRepository.getSnapshotMetadata();

  assert.equal(parsed.snapshot.sha256, metadata.sha256);
  assert.equal(parsed.counts.priceObservations, metadata.rowCount);
  assert.equal(parsed.counts.priceObservations, marketRepository.getPriceObservations().length);
  assert.equal(parsed.counts.markets, metadata.marketCount);
  assert.equal(parsed.counts.markets, marketRepository.listMarkets().length);
  assert.equal(parsed.counts.commodities, metadata.commodityCount);
  assert.equal(parsed.counts.commodities, marketRepository.listCommodities().length);
  assert.equal(parsed.counts.grades, new Set(marketRepository.getPriceObservations().map(o => o.grade)).size);
});

test("sources grade list reconciles with the distinct snapshot grades", async () => {
  const parsed = SourcesResponseSchema.parse((await getSources()).body);
  assert.deepEqual(
    [...parsed.coverage.observedGrades].sort(),
    [...new Set(marketRepository.getPriceObservations().map(o => o.grade))].sort(),
  );
  assert.equal(parsed.coverage.observedGrades.length, parsed.counts.grades);
});

test("sources preserves source identity publisher url and timestamps", async () => {
  const parsed = SourcesResponseSchema.parse((await getSources()).body);

  assert.equal(parsed.source.id, SOURCE_ID);
  assert.match(parsed.source.publisher, /Ministry of Agriculture/);
  assert.match(parsed.source.dataset, /Current Daily Price/);
  assert.match(parsed.source.url, /^https:\/\/api\.data\.gov\.in\//);
  assert.equal(
    Number.isNaN(Date.parse(parsed.source.capturedAt)),
    false,
  );
  assert.equal(
    Number.isNaN(Date.parse(parsed.source.publishedOrUpdatedAt ?? "")),
    false,
  );
  assert.equal(parsed.snapshot.capturedAt, parsed.source.capturedAt);
});

test("sources reports runtime geocoding false and no fabricated metadata", async () => {
  const parsed = SourcesResponseSchema.parse((await getSources()).body);

  assert.equal(parsed.provenance.runtimeGeocoding, false);
  assert.equal(parsed.provenance.snapshotHashVerifiedAtLoad, true);
  assert.equal(parsed.methodology.hashAlgorithm, "sha256");
  assert.equal(parsed.methodology.ingestionMethod, "official_api");

  // Only keys the response schema declares may appear.
  assert.deepEqual(Object.keys(parsed).sort(), [
    "counts",
    "coverage",
    "methodology",
    "provenance",
    "snapshot",
    "source",
  ]);
  assert.deepEqual(Object.keys(parsed.counts).sort(), [
    "commodities",
    "commoditiesWithObservations",
    "grades",
    "markets",
    "marketsWithObservations",
    "priceObservations",
  ]);
});

// ---------------------------------------------------------------------------
// Compare API hardening
// ---------------------------------------------------------------------------

test("compare accepts two and four destination comparisons", async () => {
  const two = CompareResponseSchema.parse(
    (await postCompare(compareRequest([LASALGAON, SINNER]))).body,
  );
  assert.equal(two.rankedCandidates.length, 2);
  assert.equal(two.verification.passed, true);
  assert.equal(two.artifactVerification.passed, true);

  const four = CompareResponseSchema.parse(
    (
      await postCompare(
        compareRequest([LASALGAON, SINNER, YEOLA, NANDGAON]),
      )
    ).body,
  );
  assert.equal(four.rankedCandidates.length, 4);
  assert.deepEqual(
    four.rankedCandidates.map((candidate) => candidate.rank),
    [1, 2, 3, 4],
  );
  assert.equal(four.artifactVerification.passed, true);
});

test("compare rejects destination set violations", async () => {
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ["fewer than two", { destinationMarketIds: [LASALGAON] }, "INVALID_REQUEST"],
    ["more than four", {
      destinationMarketIds: [LASALGAON, SINNER, YEOLA, NANDGAON, "mkt-extra"],
    }, "INVALID_REQUEST"],
    ["duplicate", { destinationMarketIds: [LASALGAON, LASALGAON] }, "INVALID_REQUEST"],
    ["empty", { destinationMarketIds: [] }, "INVALID_REQUEST"],
  ];

  for (const [label, override, code] of cases) {
    const result = await postCompare(compareRequest([], override));
    assert.equal(result.status, 400, label);
    assert.equal(errorOf(result.body).code, code, label);
    assertErrorShape(result, label);
  }
});

test("compare rejects unknown references with typed 404 codes", async () => {
  const cases: Array<[string, Record<string, unknown>, number, string]> = [
    ["unknown origin", { originMarketId: "mkt-not-real" }, 404, "UNKNOWN_MARKET"],
    ["unknown destination", { destinationMarketIds: ["mkt-a", "mkt-b"] }, 404, "UNKNOWN_MARKET"],
    ["unknown commodity", { commodityId: "cmd-not-real" }, 404, "UNKNOWN_COMMODITY"],
  ];

  for (const [label, override, status, code] of cases) {
    const result = await postCompare(compareRequest([LASALGAON, SINNER], override));
    assert.equal(result.status, status, label);
    assert.equal(errorOf(result.body).code, code, label);
    assertErrorShape(result, label);
  }
});

test("compare rejects unresolved destinations and ambiguous grades", async () => {
  const unresolved = await postCompare(compareRequest([DEVALA, SINNER]));
  assert.equal(unresolved.status, 400);
  assert.equal(errorOf(unresolved.body).code, "UNRESOLVED_MARKET");

  const ambiguous = await postCompare({
    originMarketId: NASIK,
    commodityId: RED_GRAM,
    quantityKg: 5_000,
    quantityUnit: "kg",
    destinationMarketIds: [JAMKHED, "mkt-maharashtra-solapur-apmc-solapur-8d4dd1e726"],
  });
  assert.equal(ambiguous.status, 400);
  assert.equal(errorOf(ambiguous.body).code, "PRICE_SELECTION_AMBIGUOUS");
});

test("compare rejects invalid quantities units and fields", async () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["zero quantity", { quantityKg: 0 }],
    ["negative quantity", { quantityKg: -100 }],
    ["fractional quantity", { quantityKg: 100.5 }],
    ["text quantity", { quantityKg: "lots" }],
    ["wrong unit", { quantityUnit: "quintal" }],
    ["missing unit", { quantityUnit: undefined }],
    ["oversized quantity", { quantityKg: 100_000_001 }],
    ["missing origin", { originMarketId: undefined }],
    ["missing commodity", { commodityId: undefined }],
  ];

  for (const [label, override] of cases) {
    const body = Object.fromEntries(
      Object.entries({ ...compareRequest([LASALGAON, SINNER]), ...override }).filter(
        ([, value]) => value !== undefined,
      ),
    );
    const result = await postCompare(body);
    assert.equal(result.status, 400, `${label}: ${result.raw}`);
    assert.equal(errorOf(result.body).code, "INVALID_REQUEST", label);
    assertErrorShape(result, label);
  }
});

test("compare never returns a recommendation on any failure path", async () => {
  const failures = [
    await postCompare("{ bad"),
    await postCompare({}),
    await postCompare(compareRequest([LASALGAON])),
    await postCompare(compareRequest([LASALGAON, LASALGAON])),
    await postCompare(compareRequest(["mkt-a", "mkt-b"])),
    await postCompare(compareRequest([LASALGAON, SINNER], { originMarketId: "mkt-x" })),
    await postCompare(compareRequest([DEVALA, SINNER])),
    await postCompare({
      originMarketId: NASIK,
      commodityId: RED_GRAM,
      quantityKg: 5_000,
      quantityUnit: "kg",
      destinationMarketIds: [JAMKHED, "mkt-maharashtra-solapur-apmc-solapur-8d4dd1e726"],
    }),
  ];

  for (const failure of failures) {
    const body = asRecord(failure.body);
    assert.equal(body.decisionId, undefined, failure.raw.slice(0, 120));
    assert.equal(body.recommendation, undefined, failure.raw.slice(0, 120));
    assert.equal(body.rankedCandidates, undefined, failure.raw.slice(0, 120));
    assert.equal(body.decisionArtifact, undefined, failure.raw.slice(0, 120));
  }
});

test("compare stable decision id reproduces for the same logical inputs", async () => {
  const first = await verifiedComparison();
  const second = await verifiedComparison();
  const third = await postCompare(
    compareRequest([SINNER, LASALGAON]),
  );

  assert.equal(asRecord(first.body).decisionId, asRecord(second.body).decisionId);
  // Destination order is a set, so reversing it must not change identity.
  assert.equal(
    asRecord(first.body).decisionId,
    asRecord(third.body).decisionId,
    "destination order must not affect the decision identity",
  );
});

test("compare artifacts pass verification before a 200 is returned", async () => {
  const result = await verifiedComparison();
  const parsed = CompareResponseSchema.parse(result.body);

  assert.equal(parsed.artifactVerification.passed, true);
  assert.deepEqual(parsed.artifactVerification.failedCheckIds, []);
  assert.equal(parsed.verification.passed, true);
  assert.deepEqual(parsed.verification.failedCheckIds, []);
  assert.equal(
    parsed.artifactVerification.checks.length,
    ARTIFACT_VERIFICATION_CHECK_IDS.length,
  );
  assert.equal(ARTIFACT_VERIFICATION_CHECK_IDS.length, 19);

  const recomputed = verifyDecisionArtifact(parsed.decisionArtifact);
  assert.equal(recomputed.passed, true);
});

test("compare rejects a client supplied price override", async () => {
  const result = await postCompare({
    ...compareRequest([LASALGAON, SINNER]),
    pricePaisePerQtlOverride: 1,
    destinationPricePaisePerQtl: 999_999,
    pricePaisePerQtl: 1,
  });
  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "INVALID_REQUEST");
});

// ---------------------------------------------------------------------------
// Scenario API hardening
// ---------------------------------------------------------------------------

test("scenario rejects every tampered or malformed baseline", async () => {
  const artifact = await scenarioArtifact();

  const cases: Array<[string, Record<string, unknown>, number, string]> = [
    // The tamper must stay schema valid so it reaches verification: altering
    // economics in place keeps two candidates and every declared field.
    ["tampered artifact", {
      baseline: {
        ...artifact,
        rankedCandidates: artifact.rankedCandidates.map((candidate, index) =>
          index === 0
            ? {
                ...candidate,
                route: {
                  ...candidate.route,
                  netRealizationPaise: candidate.route.netRealizationPaise + 1,
                },
              }
            : candidate,
        ),
      },
    }, 422, "BASELINE_VERIFICATION_FAILED"],
    ["incorrect decision id", {
      baseline: { ...artifact, decisionId: "mpd1_" + "z".repeat(43) },
    }, 422, "BASELINE_VERIFICATION_FAILED"],
    ["altered economics", {
      baseline: {
        ...artifact,
        economicsSummary: { ...artifact.economicsSummary, netRealizationPaise: 1 },
      },
    }, 422, "BASELINE_VERIFICATION_FAILED"],
    ["altered provenance", {
      baseline: {
        ...artifact,
        provenance: { ...artifact.provenance, snapshot: { ...artifact.provenance.snapshot, sha256: "0".repeat(64) } },
      },
    }, 422, "BASELINE_VERIFICATION_FAILED"],
    ["missing artifact", { baseline: undefined }, 400, "INVALID_REQUEST"],
    ["malformed artifact", { baseline: { decisionId: "not-an-id" } }, 400, "INVALID_REQUEST"],
    ["artifact is a list", { baseline: [] }, 400, "INVALID_REQUEST"],
  ];

  for (const [label, override, status, code] of cases) {
    const body = Object.fromEntries(
      Object.entries({ baseline: artifact, overrides: {}, ...override }).filter(
        ([, value]) => value !== undefined,
      ),
    );
    const result = await postScenario(body);
    assert.equal(result.status, status, `${label}: ${result.raw.slice(0, 160)}`);
    assert.equal(errorOf(result.body).code, code, label);
    assertErrorShape(result, label);
  }
});

test("scenario rejects unsupported and negative overrides", async () => {
  const artifact = await scenarioArtifact();

  const cases: Array<[string, Record<string, unknown>]> = [
    ["negative price", { destinationPricePaisePerQtl: -1 }],
    ["zero price", { destinationPricePaisePerQtl: 0 }],
    ["negative freight", { freightPaisePerTonneKm: -1 }],
    ["negative days", { storageDays: -1 }],
    ["fractional price", { destinationPricePaisePerQtl: 220_000.5 }],
    ["excessive days", { storageDays: 3_651 }],
    ["excessive freight", { freightPaisePerTonneKm: 1_000_001 }],
    ["rupee key", { destinationPriceRupeesPerQtl: 2_200 }],
    ["unknown key", { anythingElse: 1 }],
    ["shrinkage key", { applyStorageShrinkage: true }],
    ["quantity key", { quantityKg: 12_000 }],
  ];

  for (const [label, overrides] of cases) {
    const result = await postScenario({ baseline: artifact, overrides });
    assert.equal(result.status, 400, `${label}: ${result.raw.slice(0, 160)}`);
    assert.equal(errorOf(result.body).code, "INVALID_REQUEST", label);
    assertErrorShape(result, label);
  }
});

test("scenario verification count exactly matches the declared check ids", async () => {
  const artifact = await scenarioArtifact();
  const result = await postScenario({
    baseline: artifact,
    overrides: {
      destinationPricePaisePerQtl: 220_000,
      freightPaisePerTonneKm: 400,
      storageDays: 30,
    },
  });

  assert.equal(result.status, 200, result.raw);
  const parsed = ScenarioResponseSchema.parse(result.body);

  assert.equal(
    parsed.verification.checks.length,
    SCENARIO_VERIFICATION_CHECK_IDS.length,
  );
  assert.equal(parsed.verification.passed, true);
  assert.deepEqual(parsed.verification.failedCheckIds, []);

  const ids = parsed.verification.checks.map((check) => check.id);
  assert.deepEqual(
    [...ids].sort(),
    [...SCENARIO_VERIFICATION_CHECK_IDS].sort(),
  );
  assert.equal(new Set(ids).size, ids.length);
});

test("scenario baseline artifact bytes are never altered", async () => {
  const artifact = await scenarioArtifact();
  const before = JSON.stringify(artifact);

  const result = await postScenario({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 260_000, storageDays: 45 },
  });

  assert.equal(result.status, 200, result.raw);
  assert.equal(JSON.stringify(artifact), before);
  assert.equal(verifyDecisionArtifact(artifact).passed, true);

  // The response echoes the same baseline id and unchanged baseline economics.
  const parsed = ScenarioResponseSchema.parse(result.body);
  assert.equal(parsed.baseline.decisionId, artifact.decisionId);
  assert.equal(
    parsed.baseline.route.netRealizationPaise,
    artifact.economicsSummary.netRealizationPaise,
  );
});

test("scenario cannot overwrite or impersonate the baseline recommendation", async () => {
  const artifact = await scenarioArtifact();
  const result = await postScenario({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 240_000 },
  });

  const parsed = ScenarioResponseSchema.parse(result.body);
  const body = asRecord(result.body);

  // No recommendation field may appear from the scenario layer.
  assert.equal(body.recommendation, undefined);
  assert.equal(body.recommendedDestinationMarketId, undefined);
  assert.equal(body.decisionId, undefined);

  // The baseline destination and observation identity survive untouched.
  assert.equal(
    parsed.baseline.destinationMarketId,
    artifact.recommendation.destinationMarketId,
  );
  assert.equal(
    parsed.baseline.route.price.observationId,
    artifact.recommendation.priceObservationId,
  );
  assert.notEqual(
    parsed.scenario.netRealizationPaise,
    parsed.baseline.route.netRealizationPaise,
  );
});

test("scenario outputs preserve explicit units", async () => {
  const artifact = await scenarioArtifact();
  const parsed = ScenarioResponseSchema.parse(
    (
      await postScenario({
        baseline: artifact,
        overrides: {
          destinationPricePaisePerQtl: 220_000,
          freightPaisePerTonneKm: 400,
          storageDays: 30,
        },
      })
    ).body,
  );

  assert.equal(parsed.inputs.overrides.destinationPrice?.unit, "paise_per_quintal");
  assert.equal(parsed.inputs.overrides.freight?.unit, "paise_per_tonne_km");
  assert.equal(parsed.inputs.overrides.storageDays?.unit, "days");
  assert.equal(parsed.inputs.baseline.quantityUnit, "kg");
  assert.equal(parsed.scenario.netPerKg.unit, "paise_per_kg");
  assert.equal(parsed.scenario.netPerQuintal.unit, "paise_per_quintal");
  assert.equal(parsed.scenario.netPerTonne.unit, "paise_per_tonne");
  assert.equal(parsed.scenario.moneyUnit, "paise");
  assert.equal(parsed.assumptions.freight?.unit, "paise_per_tonne_km");
  assert.equal(parsed.assumptions.storage?.unit, "paise_per_quintal_per_month");
});

test("scenario break even units and unavailable reasons are preserved", async () => {
  const artifact = await scenarioArtifact();

  const computed = ScenarioResponseSchema.parse(
    (
      await postScenario({
        baseline: artifact,
        overrides: {},
        targetNetRealizationPaise: artifact.economicsSummary.netRealizationPaise,
      })
    ).body,
  );
  assert.equal(computed.breakEven.destinationPrice.status, "computed");
  assert.equal(computed.breakEven.destinationPrice.unit, "paise_per_quintal");
  assert.equal(computed.breakEven.destinationPrice.perKg.unit, "paise_per_kg");
  assert.equal(computed.breakEven.destinationPrice.perTonne.unit, "paise_per_tonne");
  assert.equal(computed.breakEven.freightRate.unit, "paise_per_tonne_km");

  const unavailable = ScenarioResponseSchema.parse(
    (
      await postScenario({
        baseline: artifact,
        overrides: {},
        targetNetRealizationPaise: 999_999_999,
      })
    ).body,
  );
  assert.equal(unavailable.breakEven.freightRate.status, "unavailable");
  assert.equal(
    unavailable.breakEven.freightRate.reason,
    "target_exceeds_zero_freight_net",
  );
  assert.equal(unavailable.breakEven.freightRate.unit, "paise_per_tonne_km");
});

test("scenario warnings are preserved verbatim", async () => {
  const artifact = await scenarioArtifact();
  const parsed = ScenarioResponseSchema.parse(
    (
      await postScenario({
        baseline: artifact,
        overrides: { storageDays: 30 },
      })
    ).body,
  );

  assert.ok(Array.isArray(parsed.warnings.baseline), "baseline warnings is array");
  assert.ok(parsed.warnings.scenario.length >= 1, "scenario has warnings");
  assert.ok(
    parsed.warnings.scenario.some((w) => /benchmark.*estimate/i.test(w)),
    "estimated storage warning present",
  );

  const sentinel = parsed.warnings.structured.find(
    (warning) => warning.code === "estimated_storage",
  );
  assert.ok(sentinel);
  assert.match(sentinel.message, /benchmark.*estimate/i);
});

// ---------------------------------------------------------------------------
// Cross endpoint reconciliation
// ---------------------------------------------------------------------------

test("cross endpoint: markets sources and compare reconcile on Lasalgaon Onion/Red", async () => {
  // 1. Current Lasalgaon Onion/Red evidence.
  const markets = MarketsResponseSchema.parse(
    (
      await getMarkets(`?marketId=${LASALGAON}&commodityId=${ONION_RED}`)
    ).body,
  );
  assert.equal(markets.prices.length, 1);
  const observed = markets.prices[0];
  assert.ok(observed);
  assert.equal(observed.id, LASALGAON_OBSERVATION);
  assert.equal(observed.grade, "Local");
  assert.equal(observed.marketId, LASALGAON);
  assert.equal(observed.commodityId, ONION_RED);
  assert.equal(observed.sourceId, SOURCE_ID);

  // 2. Snapshot provenance.
  const sources = SourcesResponseSchema.parse((await getSources()).body);

  // 3. Comparison.
  const compare = CompareResponseSchema.parse(
    (
      await postCompare(
        compareRequest([LASALGAON, SINNER]),
      )
    ).body,
  );

  // 4. Reconciliation across all three responses.
  const lasalgaon = compare.rankedCandidates.find(
    (candidate) => candidate.route.destination.id === LASALGAON,
  );
  assert.ok(lasalgaon);
  assert.equal(
    lasalgaon.route.price.observationId,
    observed.id,
    "compare observation id must equal the markets observation id",
  );
  assert.equal(
    compare.verification.passed,
    true,
  );
  assert.equal(
    compare.provenance.snapshot.sha256,
    sources.provenance.snapshotSha256,
    "compare snapshot hash must equal the sources snapshot hash",
  );
  assert.equal(
    compare.provenance.snapshot.sourceId,
    sources.source.id,
  );
  assert.equal(
    compare.provenance.snapshot.sourceUrl,
    sources.source.url,
  );
  assert.equal(
    compare.recommendation.priceObservationId,
    compare.rankedCandidates[0]?.route.price.observationId,
  );

  // Every observation id returned by compare must be resolvable.
  for (const candidate of compare.rankedCandidates) {
    const resolved = marketRepository.getPriceObservations({
      marketId: candidate.route.destination.id,
      commodityId: candidate.route.commodity.id,
      date: candidate.route.price.date,
      grade: candidate.route.price.grade,
    });
    assert.ok(
      resolved.some((item) => item.id === candidate.route.price.observationId),
      `${candidate.route.price.observationId} must exist in the repository`,
    );
  }
});

test("cross endpoint: compare artifact feeds a scenario that preserves provenance", async () => {
  // 1. Verified compare result.
  const compare = CompareResponseSchema.parse(
    (await verifiedComparison()).body,
  );
  const artifact = compare.decisionArtifact as DecisionArtifact;
  const before = JSON.stringify(artifact);

  // 2. Feed its artifact to the scenario endpoint.
  const scenario = ScenarioResponseSchema.parse(
    (
      await postScenario({
        baseline: artifact,
        overrides: {
          destinationPricePaisePerQtl: 220_000,
          freightPaisePerTonneKm: 400,
          storageDays: 30,
        },
      })
    ).body,
  );

  // 3. Baseline economics equal the compare result exactly.
  assert.equal(
    scenario.baseline.route.netRealizationPaise,
    compare.recommendation.netRealizationPaise,
  );
  assert.equal(
    scenario.baseline.route.grossSaleValuePaise,
    compare.rankedCandidates[0]?.route.grossSaleValuePaise,
  );
  assert.equal(
    scenario.baseline.route.price.observationId,
    compare.recommendation.priceObservationId,
  );

  // 4. The original artifact is not mutated.
  assert.equal(JSON.stringify(artifact), before);
  assert.equal(verifyDecisionArtifact(artifact).passed, true);

  // 5. Provenance still points at the same snapshot.
  const sources = SourcesResponseSchema.parse((await getSources()).body);
  assert.equal(
    scenario.provenance.snapshot.sha256,
    sources.provenance.snapshotSha256,
  );
  assert.equal(
    scenario.provenance.snapshot.sha256,
    compare.provenance.snapshot.sha256,
  );
  assert.equal(sources.provenance.snapshotSha256, compare.provenance.snapshot.sha256);
});

test("cross endpoint: decision id reproduces from the same logical comparison", async () => {
  const first = CompareResponseSchema.parse((await verifiedComparison()).body);
  const second = CompareResponseSchema.parse((await verifiedComparison()).body);

  assert.equal(first.decisionId, second.decisionId);

  // The direct engine path must produce the identical id for the same request.
  const direct = await calculateRouteEconomics({
    originMarketId: NASIK,
    destinationMarketId: first.recommendation.destinationMarketId,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    priceSelection: { field: "modal", grade: "Local" },
  });
  assert.equal(direct.netRealizationPaise, first.recommendation.netRealizationPaise);
});

// ---------------------------------------------------------------------------
// Determinism and provenance invariants
// ---------------------------------------------------------------------------

test("every successful comparison resolves all referenced evidence", async () => {
  const parsed = CompareResponseSchema.parse((await verifiedComparison()).body);
  const metadata = marketRepository.getSnapshotMetadata();

  for (const candidate of parsed.rankedCandidates) {
    const route = candidate.route;

    if (!("originKind" in route.origin)) {
      marketRepository.getMarketById(route.origin.id);
    }
    marketRepository.getMarketById(route.destination.id);
    marketRepository.getCommodityById(route.commodity.id);

    const observations = marketRepository.getPriceObservations({
      marketId: route.destination.id,
      commodityId: route.commodity.id,
      date: route.price.date,
      grade: route.price.grade,
    });
    assert.ok(
      observations.some((item) => item.id === route.price.observationId),
    );
    assert.equal(route.price.sourceId, SOURCE_ID);
  }

  assert.equal(parsed.provenance.snapshot.sha256, metadata.sha256);
  assert.equal(parsed.decisionId.startsWith("mpd1_"), true);
});

test("every successful scenario keeps provenance and evidence identical", async () => {
  const artifact = await scenarioArtifact();
  const before = JSON.stringify(artifact);

  for (const overrides of [
    { destinationPricePaisePerQtl: 230_000 },
    { freightPaisePerTonneKm: 500 },
    { storageDays: 25 },
  ]) {
    const parsed = ScenarioResponseSchema.parse(
      (await postScenario({ baseline: artifact, overrides })).body,
    );

    assert.equal(parsed.baseline.decisionId, artifact.decisionId);
    assert.equal(
      parsed.provenance.snapshot.sha256,
      artifact.provenance.snapshot.sha256,
    );
    assert.equal(
      parsed.baseline.route.price.observationId,
      artifact.recommendation.priceObservationId,
    );
    assert.equal(verifyDecisionArtifact(artifact).passed, true);
  }

  assert.equal(JSON.stringify(artifact), before);
});

// ---------------------------------------------------------------------------
// Security and boundary
// ---------------------------------------------------------------------------

test("filesystem paths supplied through API input are never read", async () => {
  const payloads = [
    "../../../etc/passwd",
    "..\\..\\..\\windows\\system32\\config\\sam",
    "/etc/passwd",
    "C:\\Windows\\System32\\drivers\\etc\\hosts",
    "file:///etc/passwd",
    "data/market-snapshot.json",
  ];

  for (const payload of payloads) {
    const encoded = encodeURIComponent(payload);
    const market = await getMarkets(`?marketId=${encoded}`);
    assert.equal(market.status, 404, `marketId=${payload}`);
    assertErrorShape(market, `marketId=${payload}`);

    const query = await getMarkets(`?query=${encoded}`);
    assert.equal(query.status, 200, `query=${payload}`);
    assert.equal(
      MarketsResponseSchema.parse(query.body).markets.length,
      0,
      `query=${payload} must not match a file path`,
    );

    const state = await getMarkets(`?state=${encoded}`);
    assert.equal(state.status, 200, `state=${payload}`);

    // A path must never be resolved: the response may echo the rejected
    // identifier, but it must never contain anything that could only exist
    // if a file had actually been read.
    for (const result of [market, query, state]) {
      assert.equal(
        /root:|daemon:|\[boot loader\]|# Copyright/i.test(result.raw),
        false,
        `response leaked file contents for ${payload}`,
      );
    }

    // Pointing at a real repository file must not return its contents.
    const snapshotAsId = await getMarkets(
      `?marketId=${encodeURIComponent("data/market-snapshot.json")}`,
    );
    assert.equal(snapshotAsId.status, 404);
    assert.equal(
      snapshotAsId.raw.includes("priceObservations"),
      false,
      "a data file must never be read through API input",
    );
    assert.equal(
      snapshotAsId.raw.includes("sha256"),
      false,
      "a data file must never be read through API input",
    );
    const assumptionsAsId = await getMarkets(
      `?commodityId=${encodeURIComponent("data/assumptions.json")}`,
    );
    assert.equal(assumptionsAsId.status, 404);
    assert.equal(
      assumptionsAsId.raw.includes("basis_points"),
      false,
      "a data file must never be read through API input",
    );
  }
});

test("repository implementation details are not exposed", async () => {
  const markets = MarketsResponseSchema.parse(
    (await getMarkets(`?commodityId=${ONION_RED}&limit=3`)).body,
  );
  for (const price of markets.prices) {
    // Only the flattened display fields may appear, never the nested
    // repository market/commodity/source objects.
    assert.equal(Object.hasOwn(price, "market"), false);
    assert.equal(Object.hasOwn(price, "commodity"), false);
    assert.equal(Object.hasOwn(price, "source"), false);
  }

  const parsedKeys = Object.keys(markets).sort();
  assert.deepEqual(parsedKeys, [
    "commodities",
    "counts",
    "grades",
    "latestPriceDate",
    "markets",
    "prices",
    "selection",
    "snapshot",
    "source",
  ]);
});

test("source payload contents are not exposed", async () => {
  const parsed = SourcesResponseSchema.parse((await getSources()).body);
  const serialized = JSON.stringify(parsed);

  // The recorded provenance digest is intentionally exposed, but the raw
  // payload body must never be.
  assert.equal(serialized.includes("records"), false);
  assert.equal(serialized.includes("Arrival"), false);
  assert.equal(serialized.includes("Modal"), false);
  assert.equal(serialized.includes("min_price"), false);
  assert.equal(serialized.includes("max_price"), false);
  assert.equal(
    serialized.includes(SOURCE_PAYLOAD_SHA256.slice(0, 12)),
    true,
    "the recorded payload digest is legitimate provenance",
  );
  assert.match(parsed.source.hash, /^[a-f0-9]{64}$/);
});

test("internal stack traces are never returned in error responses", async () => {
  const failures = [
    await getMarkets("?limit=0"),
    await getMarkets("?bogus=1"),
    await getMarkets("?marketId=mkt-not-real"),
    await postCompare("{ bad"),
    await postCompare({}),
    await postCompare(compareRequest(["mkt-a", "mkt-b"])),
    await postScenario("{ bad"),
    await postScenario({}),
    await postScenario({ baseline: await scenarioArtifact(), overrides: { nope: 1 } }),
    await postScenario({
      baseline: { ...(await scenarioArtifact()), decisionId: "mpd1_" + "z".repeat(43) },
      overrides: {},
    }),
  ];

  for (const failure of failures) {
    const { raw } = failure;
    assert.equal(/\bat\s+\w+\s+\(/.test(raw), false, `stack frame in ${raw.slice(0, 120)}`);
    assert.equal(raw.includes("node:internal"), false, raw.slice(0, 160));
    assert.equal(/\.ts:\d+/.test(raw), false, `source location in ${raw.slice(0, 120)}`);
    assert.equal(raw.includes("file:///"), false);
    // A malformed-body detail may carry the JSON parser message, but it must
    // never carry a stack frame, a source location, or an absolute path.
    const details = errorOf(failure.body).details?.reason;
    if (typeof details === "string") {
      assert.equal(/\bat\s+\w+\s+\(/.test(details), false, details);
      assert.equal(/\.ts:\d+/.test(details), false, details);
      assert.equal(details.includes("file:///"), false, details);
      assert.equal(details.includes("node:internal"), false, details);
    }
  }
});

test("no API keys or environment values leak into responses", async () => {
  const envEntries = Object.entries(process.env)
    .filter(([, value]) => typeof value === "string" && value.length >= 8)
    .map(([key, value]) => [key, value as string] as [string, string]);
  // Fail loudly if the environment exposes nothing to check against.
  assert.ok(envEntries.length > 0, "environment must expose values to test against");

  // The artifact generator is this project's public package name, surfaced
  // deliberately as display metadata. It is not a credential, so it is the
  // single documented exposure.
  const documentedExposures = new Set(["mandipilot-v2"]);

  const responses = [
    await getMarkets(`?marketId=${LASALGAON}&commodityId=${ONION_RED}`),
    await getMarkets("?query=lasalgaon"),
    await getSources(),
    await verifiedComparison(),
    await postScenario({
      baseline: await scenarioArtifact(),
      overrides: { destinationPricePaisePerQtl: 220_000 },
    }),
    await getMarkets("?limit=0"),
    await postCompare("{ bad"),
  ];

  for (const [key, value] of envEntries) {
    if (documentedExposures.has(value)) {
      continue;
    }
    for (const response of responses) {
      assert.equal(
        response.raw.includes(value),
        false,
        `environment variable ${key} appeared in an API response`,
      );
    }
  }

  // Credential-shaped variables must never be exposed anywhere, including in
  // the documented generator slot.
  const credentialNames = envEntries
    .filter(([key]) =>
      /KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|AUTH|PRIVATE/i.test(key),
    )
    .map(([key, value]) => [key, value] as [string, string]);
  assert.ok(
    credentialNames.length > 0,
    "environment must expose credentials to test against",
  );
  for (const [key, value] of credentialNames) {
    assert.equal(
      documentedExposures.has(value),
      false,
      `${key} must not be the documented exposure`,
    );
    for (const response of responses) {
      assert.equal(
        response.raw.includes(value),
        false,
        `credential ${key} appeared in an API response`,
      );
    }
  }
});

test("client supplied numeric values cannot bypass schema bounds", async () => {
  const artifact = await scenarioArtifact();

  const cases: Array<[string, unknown]> = [
    ["quantity beyond the maximum", compareRequest([LASALGAON, SINNER], { quantityKg: 100_000_001 })],
    ["quantity is a string", compareRequest([LASALGAON, SINNER], { quantityKg: "10000" })],
    ["quantity is fractional", compareRequest([LASALGAON, SINNER], { quantityKg: 10_000.5 })],
    ["storage days beyond the maximum", compareRequest([LASALGAON, SINNER], { storageDays: 3_651 })],
    ["limit beyond the maximum", null],
  ];

  for (const [label, body] of cases) {
    if (body === null) {
      const result = await getMarkets("?limit=999999");
      assert.equal(result.status, 400, label);
      assertErrorShape(result, label);
      continue;
    }
    const result = await postCompare(body);
    assert.equal(result.status, 400, label);
    assertErrorShape(result, label);
  }

  const scenarioCases: Array<[string, unknown]> = [
    ["negative price", { destinationPricePaisePerQtl: -1 }],
    ["zero price", { destinationPricePaisePerQtl: 0 }],
    ["price beyond the maximum", { destinationPricePaisePerQtl: 100_000_001 }],
    ["negative freight", { freightPaisePerTonneKm: -1 }],
    ["freight beyond the maximum", { freightPaisePerTonneKm: 2_000_000 }],
    ["negative days", { storageDays: -1 }],
    ["days beyond the maximum", { storageDays: 99_999 }],
    ["negative target", null],
  ];

  for (const [label, overrides] of scenarioCases) {
    let result: ApiResult;
    if (overrides === null) {
      result = await postScenario({
        baseline: artifact,
        overrides: {},
        targetNetRealizationPaise: -1,
      });
    } else {
      result = await postScenario({ baseline: artifact, overrides });
    }
    assert.equal(result.status, 400, label);
    assertErrorShape(result, label);
  }
});

test("client supplied market names cannot override canonical market ids", async () => {
  const result = await postCompare({
    ...compareRequest([LASALGAON, SINNER]),
    originMarketName: "APMC Nasik",
    destinationMarketNames: ["APMC Lasalgaon"],
  });
  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "INVALID_REQUEST");

  // A name is also not a valid market identifier anywhere else.
  const namedMarket = await getMarkets(
    `?marketId=${encodeURIComponent("APMC Lasalgaon")}`,
  );
  assert.equal(namedMarket.status, 404);
  assert.equal(errorOf(namedMarket.body).code, "MARKET_NOT_FOUND");
});

test("client supplied observation values cannot become authoritative prices", async () => {
  const result = await postCompare({
    ...compareRequest([LASALGAON, SINNER]),
    priceSelection: {
      field: "modal",
      grade: "Local",
      paisePerQtl: 1,
      observationId: "obs-fabricated",
    },
  });
  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "INVALID_REQUEST");

  // A successful comparison reports only the engine's observed price.
  const parsed = CompareResponseSchema.parse((await verifiedComparison()).body);
  assert.equal(
    parsed.recommendation.pricePaisePerQtl,
    parsed.rankedCandidates[0]?.route.price.paisePerQtl,
  );
  assert.ok(parsed.recommendation.pricePaisePerQtl > 0);
});

test("client supplied recommendation values cannot bypass deterministic verification", async () => {
  const result = await postCompare({
    ...compareRequest([LASALGAON, SINNER]),
    recommendation: {
      destinationMarketId: LASALGAON,
      netRealizationPaise: 999_999_999,
      rank: 1,
    },
    recommendedDestinationMarketId: LASALGAON,
  });
  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "INVALID_REQUEST");

  // The recommendation is always the engine's rank-one candidate.
  const parsed = CompareResponseSchema.parse((await verifiedComparison()).body);
  assert.equal(
    parsed.recommendation.destinationMarketId,
    parsed.rankedCandidates[0]?.route.destination.id,
  );
  assert.equal(parsed.recommendation.rank, 1);
  assert.equal(
    parsed.recommendation.netRealizationPaise,
    parsed.rankedCandidates[0]?.route.netRealizationPaise,
  );
});

test("no API endpoint performs runtime network calls", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    calls += 1;
    throw new Error(`Unexpected network call to ${String(args[0])}`);
  }) as typeof fetch;

  try {
    const markets = await getMarkets(`?marketId=${LASALGAON}&commodityId=${ONION_RED}`);
    assert.equal(markets.status, 200);

    const sources = await getSources();
    assert.equal(sources.status, 200);

    const compare = await postCompare(compareRequest([LASALGAON, SINNER]));
    assert.equal(compare.status, 200);

    const artifact = asRecord(compare.body).decisionArtifact as DecisionArtifact;
    const scenario = await postScenario({
      baseline: artifact,
      overrides: { destinationPricePaisePerQtl: 220_000 },
    });
    assert.equal(scenario.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(calls, 0, "no endpoint may perform runtime network calls");
});

test("error bodies expose only the declared keys", async () => {
  const failures = [
    await getMarkets("?limit=0"),
    await getMarkets("?marketId=mkt-not-real"),
    await postCompare("{ bad"),
    await postCompare(compareRequest(["mkt-a", "mkt-b"])),
    await postScenario("{ bad"),
    await postScenario({ baseline: await scenarioArtifact(), overrides: { nope: 1 } }),
  ];

  for (const failure of failures) {
    const keys = Object.keys(asRecord(failure.body));
    assert.deepEqual(keys, ["error"], failure.raw.slice(0, 120));
    const errorKeys = Object.keys(asRecord(asRecord(failure.body).error));
    assert.ok(errorKeys.includes("code"));
    assert.ok(errorKeys.includes("message"));
    for (const key of errorKeys) {
      assert.ok(
        ["code", "message", "details"].includes(key),
        `${key} is not part of the error contract`,
      );
    }
  }
});