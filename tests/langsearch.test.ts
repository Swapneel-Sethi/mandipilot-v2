import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { POST as postMarketCharges } from "../app/api/market-charges/route.ts";
import {
  LANGSEARCH_ENDPOINT,
  LANGSEARCH_MAX_RESULTS,
  buildMarketChargeQuery,
  isLikelyMarketChargeSource,
  parseLangSearchPayload,
  searchMarketChargeSources,
} from "../lib/search/langsearch.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";

const CLIENT_SOURCE = readFileSync(
  new URL("../lib/search/langsearch.ts", import.meta.url),
  "utf8",
);
const ROUTE_SOURCE = readFileSync(
  new URL("../app/api/market-charges/route.ts", import.meta.url),
  "utf8",
);

function page(title: string, url: string, snippet = "") {
  return { name: title, url, snippet };
}

// ---------------------------------------------------------------------------
// Response parsing
// ---------------------------------------------------------------------------

test("a provider payload becomes source links", () => {
  const result = parseLangSearchPayload(
    {
      code: 200,
      data: {
        webPages: {
          value: [
            page("APMC Lasalgaon: Market charges", "https://apmclasalgaon.com/eng/market-size.php", "Commission 4 percent"),
          ],
        },
      },
    },
    "query",
  );

  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].url, "https://apmclasalgaon.com/eng/market-size.php");
  assert.equal(result.sources[0].title, "APMC Lasalgaon: Market charges");
});

test("a non success provider code is unavailable, not empty", () => {
  assert.deepEqual(
    parseLangSearchPayload({ code: 429, data: {} }, "q"),
    { status: "unavailable" },
  );
  assert.deepEqual(parseLangSearchPayload(null, "q"), { status: "unavailable" });
});

test("entries without a title or a real http url are dropped", () => {
  const result = parseLangSearchPayload(
    {
      code: 200,
      data: {
        webPages: {
          value: [
            page("", "https://example.com/a"),
            page("No url", ""),
            page("Bad scheme", "javascript:alert(1)"),
            page("Good", "https://example.com/b"),
          ],
        },
      },
    },
    "q",
  );

  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].url, "https://example.com/b");
});

test("duplicate urls collapse and the result count is capped", () => {
  const values = [
    page("A", "https://example.com/same"),
    page("A again", "https://example.com/same"),
  ];
  for (let index = 0; index < 20; index += 1) {
    values.push(page(`S${index}`, `https://example.com/${index}`));
  }

  const result = parseLangSearchPayload(
    { code: 200, data: { webPages: { value: values } } },
    "q",
  );

  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.sources.length, LANGSEARCH_MAX_RESULTS);
  assert.equal(
    new Set(result.sources.map((source) => source.url)).size,
    result.sources.length,
  );
});

test("an empty provider result is reported as empty, not as a failure", () => {
  assert.deepEqual(
    parseLangSearchPayload({ code: 200, data: { webPages: { value: [] } } }, "q"),
    { status: "empty", query: "q" },
  );
});

// ---------------------------------------------------------------------------
// Provider configuration
// ---------------------------------------------------------------------------

test("a missing key is unconfigured and never calls the provider", async () => {
  let called = false;
  const result = await searchMarketChargeSources(
    { marketName: "APMC Nasik", district: "Nashik" },
    {
      env: {},
      fetchImpl: (async () => {
        called = true;
        return new Response("{}");
      }) as unknown as typeof fetch,
    },
  );

  assert.deepEqual(result, { status: "unconfigured" });
  assert.equal(called, false, "no provider call without a key");
});

test("a provider failure degrades to unavailable without throwing", async () => {
  const failing = (async () => {
    throw new Error("network down");
  }) as unknown as typeof fetch;
  const rejected = (async () =>
    new Response("nope", { status: 500 })) as unknown as typeof fetch;

  assert.deepEqual(
    await searchMarketChargeSources(
      { marketName: "APMC Nasik", district: "Nashik" },
      { env: { LANGSEARCH_API_KEY: "test-key" }, fetchImpl: failing },
    ),
    { status: "unavailable" },
  );
  assert.deepEqual(
    await searchMarketChargeSources(
      { marketName: "APMC Nasik", district: "Nashik" },
      { env: { LANGSEARCH_API_KEY: "test-key" }, fetchImpl: rejected },
    ),
    { status: "unavailable" },
  );
});

test("the provider request carries the key in a header and a market query", async () => {
  let seenUrl = "";
  let seenAuth = "";
  let seenBody: unknown;
  const fake = (async (url: string, init: RequestInit) => {
    seenUrl = String(url);
    seenAuth = String((init.headers as Record<string, string>).Authorization);
    seenBody = JSON.parse(String(init.body));
    return new Response(
      JSON.stringify({
        code: 200,
        data: {
          webPages: {
            value: [
              page(
                "APMC Lasalgaon: Market charges",
                "https://apmclasalgaon.com/eng/market-size.php",
              ),
            ],
          },
        },
      }),
      { headers: { "content-type": "application/json" } },
    );
  }) as unknown as typeof fetch;

  const result = await searchMarketChargeSources(
    { marketName: "APMC Nasik", district: "Nashik" },
    { env: { LANGSEARCH_API_KEY: "test-key" }, fetchImpl: fake },
  );
  assert.equal(seenUrl, LANGSEARCH_ENDPOINT);
  assert.equal(seenAuth, "Bearer test-key");
  assert.equal((seenBody as { count: number }).count, LANGSEARCH_MAX_RESULTS);
  assert.match(
    (seenBody as { query: string }).query,
    /APMC Nasik Nashik market charges commission adat hamali tolai/,
  );
  assert.equal(result.status, "ok");
});

test("the market query names the market and its district", () => {
  assert.equal(
    buildMarketChargeQuery({ marketName: "APMC Lasalgaon", district: "Nashik" }),
    "APMC APMC Lasalgaon Nashik market charges commission adat hamali tolai official",
  );
});

test("only plausible market committee pages survive the credibility filter", () => {
  assert.equal(
    isLikelyMarketChargeSource({
      title: "APMC Lasalgaon: Market charges",
      url: "https://apmclasalgaon.com/eng/market-size.php",
      snippet: "",
    }),
    true,
  );
  assert.equal(
    isLikelyMarketChargeSource({
      title: "Market committee notification",
      url: "https://krishi.maharashtra.gov.in/gr.pdf",
      snippet: "",
    }),
    true,
    "a government domain is credible",
  );
  assert.equal(
    isLikelyMarketChargeSource({
      title: "Mangalorean Recipes",
      url: "https://www.mangaloreanrecipes.com/x",
      snippet: "",
    }),
    false,
    "a recipe site is not evidence",
  );
  assert.equal(
    isLikelyMarketChargeSource({
      title: "Onion prices surge in Nashik",
      url: "https://timesofindia.indiatimes.com/x",
      snippet: "",
    }),
    false,
  );
});

test("a snippet echoing query keywords does not qualify a source", () => {
  assert.equal(
    isLikelyMarketChargeSource({
      title: "Saturday, 16 July 2016",
      url: "https://ap-andhrapradesh-jobs.blogspot.com/2016/07/onion.html",
      snippet:
        "Onion traders said the adat, hamali and tolai charges at the market charges were unchanged.",
    }),
    false,
    "only the page title counts as evidence of a charges table",
  );
});

test("a search returning only aggregators reports empty, not junk", async () => {
  const fake = (async () =>
    new Response(
      JSON.stringify({
        code: 200,
        data: {
          webPages: {
            value: [
              page("Mangalorean Recipes", "https://www.mangaloreanrecipes.com/x"),
              page("Onion prices surge", "https://timesofindia.indiatimes.com/y"),
            ],
          },
        },
      }),
      { headers: { "content-type": "application/json" } },
    )) as unknown as typeof fetch;

  const result = await searchMarketChargeSources(
    { marketName: "APMC Lasalgaon", district: "Nashik" },
    { env: { LANGSEARCH_API_KEY: "test-key" }, fetchImpl: fake },
  );

  assert.deepEqual(result, {
    status: "empty",
    query: "APMC APMC Lasalgaon Nashik market charges commission adat hamali tolai official",
  });
});

// ---------------------------------------------------------------------------
// Searched text can never become an authoritative cost
// ---------------------------------------------------------------------------

test("the module exposes no rate extraction and no numeric cost output", () => {
  assert.equal(/parseRate|extractRate|parseCommission|commissionBps/.test(CLIENT_SOURCE), false);
  assert.equal(/LANGSEARCH_API_KEY\]?\s*[,}]/.test(ROUTE_SOURCE), false);
  assert.equal(/Bearer/.test(ROUTE_SOURCE), false, "the key never leaves the client module");
});

test("the response body carries sources and no monetary field", async () => {
  const original = process.env.LANGSEARCH_API_KEY;
  delete process.env.LANGSEARCH_API_KEY;
  try {
    const response = await postMarketCharges(
      new Request("http://localhost/api/market-charges", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ marketId: NASIK }),
      }),
    );
    const body = (await response.json()) as Record<string, unknown>;

    assert.equal(response.status, 200);
    assert.equal(body.status, "unconfigured");
    assert.equal(body.code, "LANGSEARCH_API_KEY_MISSING");
    assert.deepEqual(body.sources, undefined);
    for (const key of Object.keys(body)) {
      assert.equal(/paise|bps|rate|amount/i.test(key), false, `unexpected field ${key}`);
    }
  } finally {
    if (original !== undefined) process.env.LANGSEARCH_API_KEY = original;
  }
});

test("a market with a published registry schedule answers without searching", async () => {
  const original = process.env.LANGSEARCH_API_KEY;
  delete process.env.LANGSEARCH_API_KEY;
  try {
    const response = await postMarketCharges(
      new Request("http://localhost/api/market-charges", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          marketId: "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b",
        }),
      }),
    );
    const body = (await response.json()) as {
      status?: string;
      source?: string;
      sources?: Array<{ url: string }>;
    };

    assert.equal(response.status, 200);
    assert.equal(body.status, "ok");
    assert.equal(body.source, "registry");
    assert.equal(body.sources?.length, 1);
    assert.equal(
      body.sources?.[0]?.url,
      "https://apmclasalgaon.com/eng/market-size.php",
    );
  } finally {
    if (original !== undefined) process.env.LANGSEARCH_API_KEY = original;
  }
});

test("an unknown market is rejected instead of searched", async () => {
  const response = await postMarketCharges(
    new Request("http://localhost/api/market-charges", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ marketId: "mkt-does-not-exist" }),
    }),
  );
  const body = (await response.json()) as Record<string, unknown>;

  assert.equal(response.status, 404);
  assert.equal(body.code, "UNKNOWN_MARKET");
});


test("an empty body is rejected as an invalid request", async () => {
  const response = await postMarketCharges(
    new Request("http://localhost/api/market-charges", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    }),
  );

  assert.equal(response.status, 400);
});

test("the deterministic economics never import the search client", () => {
  for (const path of [
    "../lib/economics/route.ts",
    "../lib/economics/compare.ts",
    "../lib/decision/artifact.ts",
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.equal(
      /langsearch|lib\/search/.test(source),
      false,
      `${path} must not depend on web search`,
    );
  }
});
