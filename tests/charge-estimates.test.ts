import test from "node:test";
import assert from "node:assert/strict";
import { findIndicativeChargeEstimates, validateChargeCandidates } from "../lib/search/charge-estimates.ts";
import type { TavilySource } from "../lib/search/tavily.ts";
const sources: TavilySource[] = [
  { title: "Pune APMC onion fees", url: "https://example.com/fees", sourceType: "unverified", snippet: "Pune APMC onion rates: loading hamali is ₹3.40 per quintal. Commission is 4% of sale value." },
];
const args = { sources, marketName: "APMC Pune", commodityName: "Onion", quantityKg: 10_000, grossSaleValuePaise: 1_000_000 };
test("candidate charges require exact source evidence and use integer arithmetic", () => {
  const found = validateChargeCandidates({ ...args, payload: { candidates: [
    { sourceIndex: 0, chargeType: "loading", quote: "loading hamali is ₹3.40 per quintal" },
    { sourceIndex: 0, chargeType: "commission", quote: "Commission is 4% of sale value" },
  ] } });
  assert.equal(found.length, 2);
  assert.equal(found[0].approximateAmountPaise, 34_000);
  assert.equal(found[1].approximateAmountPaise, 40_000);
  assert.equal(found[0].source.sourceType, "unverified");
});
test("hallucinations, mismatches, ranges and unsupported units are rejected", () => {
  const reject = (payload: unknown, overrides: Partial<typeof args> = {}) => assert.deepEqual(validateChargeCandidates({ ...args, ...overrides, payload }), []);
  reject({ candidates: [{ sourceIndex: 0, chargeType: "loading", quote: "loading hamali is ₹99 per quintal" }] });
  reject({ candidates: [{ sourceIndex: 0, chargeType: "weighing", quote: "loading hamali is ₹3.40 per quintal" }] });
  reject({ candidates: [{ sourceIndex: 0, chargeType: "loading", quote: "loading hamali is ₹3.40 per quintal" }] }, { marketName: "Nagpur" });
  reject({ candidates: [{ sourceIndex: 0, chargeType: "loading", quote: "loading hamali is ₹3.40 per quintal" }] }, { commodityName: "Apple" });
  const bad = [{ ...sources[0], snippet: "Pune onion loading hamali is ₹3.40 to ₹5.40 per quintal" }];
  reject({ candidates: [{ sourceIndex: 0, chargeType: "loading", quote: bad[0].snippet }] }, { sources: bad });
  reject({ candidates: [{ sourceIndex: 7, chargeType: "loading", quote: "loading hamali is ₹3.40 per quintal" }] });
  reject({ candidates: [{ sourceIndex: 0, chargeType: "loading", quote: "loading hamali is ₹3.40 per quintal", extra: "ignored?" }] });
});
test("NVIDIA result is validated rather than trusted", async () => {
  let requests = 0;
  const mock: typeof fetch = async (_url, init) => {
    requests++;
    assert.equal((init?.headers as Record<string, string>).authorization, "Bearer test");
    return Response.json({ choices: [{ message: { content: JSON.stringify({ candidates: [
      { sourceIndex: 0, chargeType: "loading", quote: "loading hamali is ₹3.40 per quintal" },
      { sourceIndex: 0, chargeType: "commission", quote: "Commission is 99% of sale value" },
    ] }) } }] });
  };
  const result = await findIndicativeChargeEstimates(args, { env: { NVIDIA_API_KEY: "test" }, fetchImpl: mock });
  assert.equal(requests, 1);
  assert.equal(result.length, 1);
  assert.deepEqual(await findIndicativeChargeEstimates(args, { env: {}, fetchImpl: mock }), []);
  assert.deepEqual(await findIndicativeChargeEstimates(args, { env: { NVIDIA_API_KEY: "test" }, fetchImpl: async () => Response.json({ error: "no" }, { status: 503 }) }), []);
});

test("charge lookup combines Tavily discovery and NVIDIA estimates without changing economics", async () => {
  const { POST } = await import("../app/api/market-charges/route.ts");
  const originalFetch = globalThis.fetch;
  const originalTavily = process.env.TAVILY_API_KEY;
  const originalNvidia = process.env.NVIDIA_API_KEY;
  process.env.TAVILY_API_KEY = "test-tavily";
  process.env.NVIDIA_API_KEY = "test-nvidia";
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    if (target === "https://api.tavily.com/search") {
      const request = JSON.parse(String(init?.body));
      if (request.query.includes("site:gov.in")) return Response.json({ results: [] });
      return Response.json({ results: [{ title: sources[0].title, url: sources[0].url, content: sources[0].snippet }] });
    }
    if (target.endsWith("/chat/completions")) return Response.json({ choices: [{ message: { content: JSON.stringify({ candidates: [{ sourceIndex: 0, chargeType: "loading", quote: "loading hamali is ₹3.40 per quintal" }] }) } }] });
    throw new Error(`Unexpected request ${target}`);
  };
  try {
    const response = await POST(new Request("http://localhost/api/market-charges", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
      marketId: "mkt-maharashtra-pune-apmc-pune-7a29569517", commodityId: "cmd-onion-red-4d86651905", quantityKg: 10_000, grossSaleValuePaise: 1_000_000,
    }) }));
    const body = await response.json();
    assert.equal(body.status, "ok");
    assert.equal(body.estimates.length, 1);
    assert.equal(body.estimates[0].approximateAmountPaise, 34_000);
    assert.match(body.message, /unverified/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalTavily === undefined) delete process.env.TAVILY_API_KEY; else process.env.TAVILY_API_KEY = originalTavily;
    if (originalNvidia === undefined) delete process.env.NVIDIA_API_KEY; else process.env.NVIDIA_API_KEY = originalNvidia;
  }
});
