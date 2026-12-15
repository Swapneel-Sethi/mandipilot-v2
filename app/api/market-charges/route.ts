import { z } from "zod";
import { ensureRuntimeRepository } from "../../../lib/market/runtime-repository.ts";
import { searchMarketChargeSources } from "../../../lib/search/langsearch.ts";
import { classifyUrl, searchTavilyMarketCharges, type TavilySource } from "../../../lib/search/tavily.ts";
import { findIndicativeChargeEstimates } from "../../../lib/search/charge-estimates.ts";
import { contextFor } from "../../../lib/economics/context.ts";
import { knownChargeSchedule } from "../../../lib/economics/known-charge-schedules.ts";

/**
 * Source discovery for a market's published charge schedule.
 *
 * AI-assisted candidate estimates are research leads only: they are not verified
 * rates, never modify a Decision Artifact and never affect its ranking or net.
 * The API keys stay on the server.
 */

export const maxDuration = 80;

const RequestSchema = z.strictObject({
  marketId: z.string().trim().min(1).max(300),
  commodityId: z.string().trim().min(1).max(300).optional(),
  quantityKg: z.int().positive().max(1_000_000_000).optional(),
  grossSaleValuePaise: z.int().nonnegative().max(1_000_000_000_000_000).optional(),
}).refine(body => [body.commodityId, body.quantityKg, body.grossSaleValuePaise].every(value => value === undefined) || [body.commodityId, body.quantityKg, body.grossSaleValuePaise].every(value => value !== undefined));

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
  let estimateInput: { commodityId: string; quantityKg: number; grossSaleValuePaise: number } | undefined;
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
    if (parsed.data.commodityId !== undefined && parsed.data.quantityKg !== undefined && parsed.data.grossSaleValuePaise !== undefined) {
      estimateInput = { commodityId: parsed.data.commodityId, quantityKg: parsed.data.quantityKg, grossSaleValuePaise: parsed.data.grossSaleValuePaise };
    }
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

  const repository = await ensureRuntimeRepository();

  let market;
  try {
    market = repository.getMarketById(marketId);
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

  if (market.state !== "Maharashtra") {
    return json({ status: "error", code: "OUT_OF_SCOPE", message: "Only Maharashtra markets are supported" }, 400);
  }

  // A market whose own published schedule already backs the rates in use needs
  // no search: the registry source is the answer, and it is authoritative.
  const known = knownChargeSchedule(contextFor(repository).scheduleMarketIds.get(marketId) ?? marketId);
  if (known !== undefined && estimateInput === undefined) {
    return json(
      {
        status: "ok",
        source: "registry",
        market: { id: market.id, name: market.name, district: market.district },
        sources: [{ title: known.title, url: known.url, snippet: "", sourceType: "published" }],
        message:
          "This market's published schedule is the source for the charges in use. Open it to verify every rate.",
      },
      200,
    );
  }

  let commodityName: string | undefined;
  if (estimateInput) {
    try { commodityName = repository.getCommodityById(estimateInput.commodityId).name; } catch { /* Do not guess an unknown commodity. */ }
  }
  const searchInput = { marketName: market.name, district: market.district, commodityName };
  // Tavily is preferred when configured. Preserve the existing provider as a
  // fallback during migration, rather than breaking the current deployment.
  const tavily = await searchTavilyMarketCharges(searchInput);
  const result = tavily.status === "unconfigured"
    ? await searchMarketChargeSources(searchInput)
    : tavily;
  if ((result.status === "unconfigured" || result.status === "unavailable") && known !== undefined) {
    return json({ status: "ok", source: "registry", market: { id: market.id, name: market.name, district: market.district },
      sources: [{ title: known.title, url: known.url, snippet: "", sourceType: "published" }],
      message: "The published registry schedule is available. Additional web research is unavailable." });
  }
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
        ...("httpStatus" in result && result.httpStatus ? { providerStatus: result.httpStatus } : {}),
        market: { id: market.id, name: market.name, district: market.district },
        message:
          "The search provider did not answer. No rate was inferred and nothing was changed.",
      },
      200,
    );
  }

  let estimates: Awaited<ReturnType<typeof findIndicativeChargeEstimates>> = [];
  if (result.status === "ok" && estimateInput !== undefined) {
    try {
      const commodity = repository.getCommodityById(estimateInput.commodityId);
      const sources: TavilySource[] = result.sources.map(source => ({
        ...source, sourceType: "sourceType" in source && (source.sourceType === "government" || source.sourceType === "unverified") ? source.sourceType : (classifyUrl(source.url) ?? "unverified"),
      }));
      estimates = await findIndicativeChargeEstimates({ sources, marketName: market.name, commodityName: commodity.name, quantityKg: estimateInput.quantityKg, grossSaleValuePaise: estimateInput.grossSaleValuePaise });
    } catch { /* No speculative estimate when the commodity cannot be resolved. */ }
  }

  return json(
    {
      status: result.status === "ok" || known ? "ok" : "empty",
      estimates,
      searchedAt: new Date().toISOString(),
      market: { id: market.id, name: market.name, district: market.district },
      query: result.query,
      sources: [
        ...(known ? [{ title: known.title, url: known.url, snippet: "", sourceType: "published" }] : []),
        ...(result.status === "ok" ? result.sources.filter(source => source.url !== known?.url).map(source => ({
          ...source, sourceType: "sourceType" in source ? source.sourceType : (classifyUrl(source.url) ?? "unverified"),
        })) : []),
      ],
      message:
        result.status === "ok"
          ? "These are candidate sources. Research estimates are unverified and do not change the verified comparison."
          : known ? "The registry schedule is shown; no additional web leads were found." : "No published charge schedule was found for this market. The charges in use remain the documented defaults.",
    },
    200,
  );
}
