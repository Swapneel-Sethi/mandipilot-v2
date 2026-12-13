import { z } from "zod";
import { marketRepository } from "../../../lib/market/repository.ts";
import { ensureRuntimeRepository } from "../../../lib/market/runtime-repository.ts";
import { searchMarketChargeSources } from "../../../lib/search/langsearch.ts";
import { knownChargeSchedule } from "../../../lib/economics/known-charge-schedules.ts";

/**
 * Source discovery for a market's published charge schedule.
 *
 * This endpoint returns LINKS, never rates. A rate found by a search is a lead a
 * reader must verify at the source; it is never an authoritative cost and never
 * reaches the deterministic economics. The API key stays on the server.
 */

export const maxDuration = 30;

const RequestSchema = z.strictObject({
  marketId: z.string().trim().min(1).max(300),
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  let marketId: string;
  try {
    const body: unknown = await request.json();
    const parsed = RequestSchema.safeParse(body);
    if (!parsed.success) {
      return json(
        {
          status: "error",
          code: "INVALID_REQUEST",
          message: "A marketId is required",
        },
        400,
      );
    }
    marketId = parsed.data.marketId;
  } catch {
    return json(
      {
        status: "error",
        code: "INVALID_REQUEST",
        message: "A marketId is required",
      },
      400,
    );
  }

  await ensureRuntimeRepository();

  let market;
  try {
    market = marketRepository.getMarketById(marketId);
  } catch {
    return json(
      {
        status: "error",
        code: "UNKNOWN_MARKET",
        message: "That market is not in the active verified snapshot",
      },
      404,
    );
  }

  // A market whose own published schedule already backs the rates in use needs
  // no search: the registry source is the answer, and it is authoritative.
  const known = knownChargeSchedule(marketId);
  if (known !== undefined) {
    return json(
      {
        status: "ok",
        source: "registry",
        market: { id: market.id, name: market.name, district: market.district },
        sources: [{ title: known.title, url: known.url, snippet: "" }],
        message:
          "This market's published schedule is the source for the charges in use. Open it to verify every rate.",
      },
      200,
    );
  }

  const result = await searchMarketChargeSources({
    marketName: market.name,
    district: market.district,
  });
  if (result.status === "unconfigured") {
    return json(
      {
        status: "unconfigured",
        code: "LANGSEARCH_API_KEY_MISSING",
        market: { id: market.id, name: market.name, district: market.district },
        message:
          "Source discovery is not configured on this deployment. The market charges in use are listed with their own sources on this page.",
      },
      200,
    );
  }

  if (result.status === "unavailable") {
    return json(
      {
        status: "unavailable",
        code: "SEARCH_PROVIDER_UNAVAILABLE",
        market: { id: market.id, name: market.name, district: market.district },
        message:
          "The search provider did not answer. No rate was inferred and nothing was changed.",
      },
      200,
    );
  }

  return json(
    {
      status: result.status === "ok" ? "ok" : "empty",
      market: { id: market.id, name: market.name, district: market.district },
      query: result.query,
      sources: result.status === "ok" ? result.sources : [],
      message:
        result.status === "ok"
          ? "These are candidate published sources. Verify any rate at the source before using it; MandiPilot does not take a cost from search results."
          : "No published charge schedule was found for this market. The charges in use remain the documented defaults.",
    },
    200,
  );
}
