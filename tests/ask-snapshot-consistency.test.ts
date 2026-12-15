import { maharashtraRepository } from "../lib/market/maharashtra.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { executeAgentTool } from "../lib/agent/tools.ts";
import { runAgentTurn, type AgentEvent } from "../lib/agent/runtime.ts";
import { bundledMarketRepository, setActiveMarketRepository, type MarketRepository } from "../lib/market/repository.ts";
import { verifyDecisionArtifact } from "../lib/decision/artifact.ts";

type Row = { marketId: string; marketName: string; commodityId: string; commodityName: string; grade: string; hasValidatedCoordinates: boolean };
const appleId = "cmd-apple-other-a53a765347";

async function appleSearch(district?: string): Promise<Row[]> {
  const result = JSON.parse((await executeAgentTool("search_markets", {
    commodityQuery: "apples", state: "maharashtra", ...(district ? { district } : {}), limit: 50,
  })).output);
  assert.equal(result.status, "available");
  return result.rows;
}

test("Ask search and route comparison use one verified snapshot even if runtime data changes", async () => {
  // A live repository may contain IDs which have no bundled coordinate or
  // price provenance. Search must not leak those into the bundled route engine.
  const differentRuntime = new Proxy(bundledMarketRepository, {
    get(target, key, receiver) {
      if (key === "getPriceObservations" || key === "getSnapshotMetadata" || key === "getCommodityById" || key === "getSourceMetadata") {
        return () => { throw new Error("Ask must not read the runtime snapshot"); };
      }
      return Reflect.get(target, key, receiver);
    },
  }) as MarketRepository;
  setActiveMarketRepository(differentRuntime);
  try {
    const local = await appleSearch("nashik");
    assert.equal(local.length, 1);
    const rows = await appleSearch();
    assert.ok(rows.every(row => row.commodityName === "Apple"));
    const candidates = rows.filter(row => row.commodityId === appleId && row.grade === "Local" && row.hasValidatedCoordinates && row.marketId !== local[0].marketId).slice(0, 4);
    assert.equal(candidates.length, 4);
    const result = await executeAgentTool("compare_routes", {
      originLocation: "Nashik", commodityId: appleId, quantityKg: 30_000,
      destinationMarketIds: candidates.map(row => row.marketId), priceSelection: { field: "modal", grade: "Local" },
    });
    assert.equal(result.display?.kind, "tool", result.output);
    assert.ok(result.authoritative?.decisionArtifact);
    assert.equal(verifyDecisionArtifact(result.authoritative.decisionArtifact).passed, true);
    assert.equal((JSON.parse((await executeAgentTool("get_provenance", {})).output)).snapshot.sha256, maharashtraRepository(bundledMarketRepository).getSnapshotMetadata().sha256);
  } finally {
    setActiveMarketRepository(bundledMarketRepository);
  }
});

test("an apple query cannot fall back to pineapple when the filter has no apples", async () => {
  const result = JSON.parse((await executeAgentTool("search_markets", {
    commodityQuery: "apples", state: "Maharashtra", district: "Mumbai", limit: 50,
  })).output);
  assert.equal(result.status, "unavailable");
});

test("Nashik apple journey widens search and reaches a verified decision", async () => {
  const requests: Array<{ input: unknown[] }> = [];
  const events: AgentEvent[] = [];
  function call(id: string, name: string, args: unknown) {
    return { id, status: "completed", outputText: "", output: [{ type: "function_call", call_id: id, name, arguments: JSON.stringify(args) }] };
  }
  const client = async (_config: unknown, request: { input: unknown[] }) => {
    requests.push(structuredClone(request));
    if (requests.length === 1) return call("one", "search_markets", { district: "Nashik", commodityQuery: "apples", limit: 50 });
    if (requests.length === 2) {
      assert.match(JSON.stringify(request.input), /fewer than two/);
      return call("two", "search_markets", { state: "Maharashtra", commodityQuery: "apples", limit: 50 });
    }
    const input = JSON.stringify(request.input);
    assert.match(input, /Coordinate-backed groups/);
    const rows = await appleSearch();
    const ids = rows.filter(row => row.commodityId === appleId && row.marketName !== "APMC Nasik" && row.hasValidatedCoordinates).slice(0, 4).map(row => row.marketId);
    return call("three", "compare_routes", { originLocation: "Nashik", commodityId: appleId, quantityKg: 30_000, destinationMarketIds: ids, priceSelection: { field: "modal", grade: "Local" } });
  };
  const result = await runAgentTurn({ prompt: "i have 30 tonnes of apples in Nashik. where should i sell these ??", emit: event => events.push(event), env: { ADAPTION_API_KEY: "test" }, client: client as never });
  assert.equal(result.status, "completed");
  assert.ok(result.decisionArtifact);
  assert.equal(verifyDecisionArtifact(result.decisionArtifact).passed, true);
  assert.equal(result.decisionArtifact.request.quantityKg, 30_000);
  assert.equal(result.decisionArtifact.request.origin?.resolvedLabel.includes("Nashik"), true);
  assert.equal(events.filter(event => event.type === "completion").length, 1);
});
