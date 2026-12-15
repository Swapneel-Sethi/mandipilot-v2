import assert from "node:assert/strict";
import test from "node:test";
import { searchTavilyMarketCharges } from "../lib/search/tavily.ts";

test("Tavily searches official sources first and labels unofficial leads", async () => {
  const queries: string[] = [];
  const mock: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)); queries.push(body.query);
    return Response.json({ results: queries.length === 1 ? [] : [{ title:"Published rates", url:"https://market.example/rates", content:"Verify the schedule" }, { title:"unsafe", url:"javascript:alert(1)" }] });
  };
  const result = await searchTavilyMarketCharges({ marketName:"APMC Pune", district:"Pune", commodityName:"Apple" }, { env:{TAVILY_API_KEY:"test"}, fetchImpl:mock });
  assert.equal(result.status, "ok");
  if (result.status === "ok") { assert.equal(result.sources.length, 1); assert.equal(result.sources[0].sourceType, "unverified"); }
  assert.match(queries[0], /site:gov.in/);
  assert.match(queries[0], /Apple/);
  assert.match(queries[1], /APMC Pune.*Apple/);
  assert.equal(queries.length, 2);
});

test("Tavily prioritizes government leads while also looking for alternatives", async () => {
  let calls=0;
  const mock: typeof fetch = async () => { calls++; return Response.json({ results:[{ title:"Notice", url:"https://example.gov.in/notice", content:"rate" }] }); };
  const result = await searchTavilyMarketCharges({ marketName:"Pune", district:"Pune" }, { env:{TAVILY_API_KEY:"test"}, fetchImpl:mock });
  assert.equal(result.status, "ok");
  assert.equal(calls, 2);
});

test("provider failures report only the HTTP status, never credentials", async () => {
  const result = await searchTavilyMarketCharges({ marketName: "Pune", district: "Pune" }, {
    env: { TAVILY_API_KEY: "test-secret" },
    fetchImpl: async () => new Response("private provider details", { status: 401 }),
  });
  assert.deepEqual(result, { status: "unavailable", httpStatus: 401 });
});
