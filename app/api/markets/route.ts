import { z } from "zod";
import {
  MarketRepositoryError,
  type PriceObservationFilter,
  type MarketSearchFilter,
  type RepositoryPriceObservation,
  marketRepository,
} from "../../../lib/market/repository.ts";
import { ensureRuntimeRepository } from "../../../lib/market/runtime-repository.ts";

export const MARKET_API_ERROR_CODES = [
  "INVALID_QUERY",
  "MARKET_NOT_FOUND",
  "COMMODITY_NOT_FOUND",
  "PRICE_NOT_FOUND",
  "PRICE_SELECTION_AMBIGUOUS",
  "SNAPSHOT_INVALID",
  "INTERNAL_ERROR",
] as const;

export type MarketApiErrorCode =
  (typeof MARKET_API_ERROR_CODES)[number];

const LIMIT_DEFAULT = 100;
const LIMIT_MAX = 500;

const optionalText = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .optional();

export const MarketQuerySchema = z
  .strictObject({
    marketId: optionalText,
    commodityId: optionalText,
    query: optionalText,
    state: optionalText,
    district: optionalText,
    grade: optionalText,
    date: z.iso.date().optional(),
    limit: z.coerce.number().int().positive().max(LIMIT_MAX).optional(),
  })
  .refine(
    (query) =>
      (query.marketId === undefined || query.query === undefined) &&
      (query.marketId === undefined || query.state === undefined) &&
      (query.marketId === undefined || query.district === undefined),
    {
      error: "marketId cannot be combined with query, state, or district",
      path: ["marketId"],
    },
  )
  .refine(
    (query) =>
      (query.commodityId === undefined || query.query === undefined) &&
      (query.commodityId === undefined || query.state === undefined) &&
      (query.commodityId === undefined || query.district === undefined),
    {
      error: "commodityId cannot be combined with query, state, or district",
      path: ["commodityId"],
    },
  );

export type MarketQuery = z.infer<typeof MarketQuerySchema>;

export const SnapshotSummarySchema = z.strictObject({
  schemaVersion: z.string().min(1),
  capturedAt: z.iso.datetime({ offset: true }),
  sourceUpdatedAt: z.iso.datetime({ offset: true }).optional(),
  sha256: z.hash("sha256"),
  rowCount: z.int().nonnegative(),
  marketCount: z.int().nonnegative(),
  commodityCount: z.int().nonnegative(),
});

export type SnapshotSummary = z.infer<typeof SnapshotSummarySchema>;

export const SourceReferenceSchema = z.strictObject({
  id: z.string().min(1),
  publisher: z.string().min(1),
  dataset: z.string().min(1),
  url: z.httpUrl(),
  capturedAt: z.iso.datetime({ offset: true }),
  publishedOrUpdatedAt: z.iso.datetime({ offset: true }).optional(),
  method: z.enum([
    "official_api",
    "official_csv",
    "official_download",
    "official_fallback",
  ]),
  hash: z.hash("sha256"),
});

export type SourceReference = z.infer<typeof SourceReferenceSchema>;

export const MarketSummarySchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  district: z.string().min(1),
  state: z.string().min(1),
});

export type MarketSummary = z.infer<typeof MarketSummarySchema>;

export const CommoditySummarySchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  variety: z.string().min(1).optional(),
  unit: z.literal("quintal"),
});

export type CommoditySummary = z.infer<typeof CommoditySummarySchema>;

export const PriceObservationSummarySchema = z.strictObject({
  id: z.string().min(1),
  marketId: z.string().min(1),
  marketName: z.string().min(1),
  district: z.string().min(1),
  state: z.string().min(1),
  commodityId: z.string().min(1),
  commodityName: z.string().min(1),
  variety: z.string().min(1).optional(),
  date: z.iso.date(),
  grade: z.string().min(1),
  minPaisePerQtl: z.int().positive(),
  maxPaisePerQtl: z.int().positive(),
  modalPaisePerQtl: z.int().positive(),
  arrivalsTonnes: z.number().nonnegative().optional(),
  sourceId: z.string().min(1),
  isCurrent: z.boolean(),
});

export type PriceObservationSummary = z.infer<
  typeof PriceObservationSummarySchema
>;

export const MarketsResponseSchema = z.strictObject({
  snapshot: SnapshotSummarySchema,
  source: SourceReferenceSchema,
  markets: z.array(MarketSummarySchema),
  commodities: z.array(CommoditySummarySchema),
  prices: z.array(PriceObservationSummarySchema),
  grades: z.array(z.string().min(1)),
  latestPriceDate: z.iso.date().optional(),
  counts: z.strictObject({
    markets: z.int().nonnegative(),
    marketsReturned: z.int().nonnegative(),
    commodities: z.int().nonnegative(),
    commoditiesReturned: z.int().nonnegative(),
    prices: z.int().nonnegative(),
    pricesReturned: z.int().nonnegative(),
  }),
  selection: z.strictObject({
    marketId: z.string().min(1).optional(),
    commodityId: z.string().min(1).optional(),
    grade: z.string().min(1).optional(),
    date: z.iso.date().optional(),
    limit: z.int().positive(),
  }),
});

export type MarketsResponse = z.infer<typeof MarketsResponseSchema>;

export const ApiErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

export type ApiErrorBody = z.infer<typeof ApiErrorSchema>;

function errorResponse(
  code: MarketApiErrorCode,
  message: string,
  status: number,
  details?: Record<string, unknown>,
): Response {
  return Response.json(
    ApiErrorSchema.parse({
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
      },
    }),
    { status, headers: { "cache-control": "no-store" } },
  );
}

function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

function readSearchParams(
  request: Request,
): Record<string, string> {
  const url = new URL(request.url);
  const entries = [...url.searchParams.entries()];
  const counts = new Map<string, number>();
  for (const [key] of entries) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const record: Record<string, string> = {};
  for (const [key, value] of entries) {
    if ((counts.get(key) ?? 0) > 1) {
      invalidQuery(`Duplicate query parameter: ${key}`);
    }
    record[key] = value;
  }
  return record;
}

function invalidQuery(reason: string, details?: Record<string, unknown>) {
  throw new MarketApiError("INVALID_QUERY", reason, details);
}

class MarketApiError extends Error {
  readonly code: MarketApiErrorCode;
  readonly details: Record<string, unknown>;

  constructor(
    code: MarketApiErrorCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "MarketApiError";
    this.code = code;
    this.details = details;
  }
}

function zodIssues(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    code: issue.code,
    message: issue.message,
  }));
}

function statusForRepositoryError(
  code: string,
): { code: MarketApiErrorCode; status: number; message: string } {
  switch (code) {
    case "MARKET_NOT_FOUND":
      return {
        code: "MARKET_NOT_FOUND",
        status: 404,
        message: "Requested market does not exist",
      };
    case "COMMODITY_NOT_FOUND":
      return {
        code: "COMMODITY_NOT_FOUND",
        status: 404,
        message: "Requested commodity does not exist",
      };
    case "PRICE_NOT_FOUND":
      return {
        code: "PRICE_NOT_FOUND",
        status: 404,
        message: "Requested price observation does not exist",
      };
    case "PRICE_SELECTION_AMBIGUOUS":
      return {
        code: "PRICE_SELECTION_AMBIGUOUS",
        status: 400,
        message: "Price selection is ambiguous",
      };
    case "SNAPSHOT_INVALID":
      return {
        code: "SNAPSHOT_INVALID",
        status: 500,
        message: "Validated snapshot is inconsistent",
      };
    case "INVALID_FILTER":
      return {
        code: "INVALID_QUERY",
        status: 400,
        message: "Request parameters were rejected",
      };
    default:
      return {
        code: "INTERNAL_ERROR",
        status: 500,
        message: "Unexpected internal failure",
      };
  }
}

function toSummary(
  observation: ReturnType<
    typeof marketRepository.getPriceObservations
  >[number],
  latestPriceDate: string,
): PriceObservationSummary {
  return PriceObservationSummarySchema.parse({
    id: observation.id,
    marketId: observation.marketId,
    marketName: observation.market.name,
    district: observation.market.district,
    state: observation.market.state,
    commodityId: observation.commodityId,
    commodityName: observation.commodity.name,
    variety: observation.commodity.variety,
    date: observation.date,
    grade: observation.grade,
    minPaisePerQtl: observation.minPaisePerQtl,
    maxPaisePerQtl: observation.maxPaisePerQtl,
    modalPaisePerQtl: observation.modalPaisePerQtl,
    arrivalsTonnes: observation.arrivalsTonnes,
    sourceId: observation.sourceId,
    isCurrent: observation.date === latestPriceDate,
  });
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareText);
}

export async function GET(request: Request): Promise<Response> {
  try {
    // Resolve the active snapshot before reading, so a refreshed snapshot is
    // served by this instance instead of the build-time bundle.
    await ensureRuntimeRepository();

    const raw = readSearchParams(request);
    const parsedQuery = MarketQuerySchema.safeParse(raw);
    if (!parsedQuery.success) {
      throw new MarketApiError(
        "INVALID_QUERY",
        "Invalid query parameters",
        { issues: zodIssues(parsedQuery.error) },
      );
    }

    const query: MarketQuery = parsedQuery.data;
    const limit = query.limit ?? LIMIT_DEFAULT;

    const metadata = marketRepository.getSnapshotMetadata();
    const source = marketRepository.getSourceMetadata();

    let markets: MarketSummary[] = [];
    let commodities: CommoditySummary[] = [];
    const prices: PriceObservationSummary[] = [];
    let grades: string[] = [];
    let latestPriceDate: string | undefined;

    if (query.marketId !== undefined || query.commodityId !== undefined) {
      const market =
        query.marketId === undefined
          ? undefined
          : marketRepository.getMarketById(query.marketId);
      const commodity =
        query.commodityId === undefined
          ? undefined
          : marketRepository.getCommodityById(query.commodityId);

      if (market !== undefined) {
        markets = [
          {
            id: market.id,
            name: market.name,
            district: market.district,
            state: market.state,
          },
        ];
      }
      if (commodity !== undefined) {
        commodities = [
          {
            id: commodity.id,
            name: commodity.name,
            variety: commodity.variety,
            unit: commodity.unit,
          },
        ];
      }

      const filter: PriceObservationFilter = {
        ...(query.marketId === undefined ? {} : { marketId: query.marketId }),
        ...(query.commodityId === undefined
          ? {}
          : { commodityId: query.commodityId }),
        ...(query.grade === undefined ? {} : { grade: query.grade }),
        ...(query.date === undefined ? {} : { date: query.date }),
      };

      let observations: RepositoryPriceObservation[];
      try {
        observations = marketRepository.getPriceObservations(filter);
      } catch (error) {
        if (
          error instanceof MarketRepositoryError &&
          error.code === "PRICE_NOT_FOUND" &&
          query.grade === undefined &&
          query.date === undefined
        ) {
          observations = [];
        } else {
          throw error;
        }
      }

      const returned = observations.slice(0, limit);
      latestPriceDate = returned.reduce<string | undefined>(
        (latest, observation) =>
          latest === undefined || observation.date > latest
            ? observation.date
            : latest,
        undefined,
      );

      prices.push(
        ...returned.map((observation) =>
          toSummary(
            observation,
            latestPriceDate ?? observation.date,
          ),
        ),
      );
      grades = uniqueSorted(
        returned.map((observation) => observation.grade),
      );

      if (
        query.marketId !== undefined &&
        query.commodityId !== undefined &&
        query.grade === undefined &&
        query.date === undefined
      ) {
        marketRepository.getLatestPriceObservation(
          query.marketId,
          query.commodityId,
        );
      }

      if (
        market !== undefined &&
        commodity === undefined &&
        returned.length > 0
      ) {
        const commoditiesInMarket = new Map<
          string,
          ReturnType<typeof toCommodity>
        >();
        for (const observation of returned) {
          const existing = commoditiesInMarket.get(
            observation.commodityId,
          );
          if (existing === undefined) {
            commoditiesInMarket.set(
              observation.commodityId,
              toCommodity(observation),
            );
          }
        }
        commodities = [
          ...commoditiesInMarket.values(),
        ].sort(
          (left, right) =>
            compareText(left.name, right.name) ||
            compareText(left.id, right.id),
        );
      }
    } else {
      const search: MarketSearchFilter = {
        ...(query.query === undefined ? {} : { query: query.query }),
        ...(query.state === undefined ? {} : { state: query.state }),
        ...(query.district === undefined ? {} : { district: query.district }),
        ...(query.limit === undefined ? {} : { limit: query.limit }),
      };
      markets = marketRepository
        .searchMarkets(search)
        .map((market) => ({
          id: market.id,
          name: market.name,
          district: market.district,
          state: market.state,
        }));
    }

    const body: MarketsResponse = MarketsResponseSchema.parse({
      snapshot: {
        schemaVersion: metadata.schemaVersion,
        capturedAt: metadata.capturedAt,
        ...(source.publishedOrUpdatedAt === undefined
          ? {}
          : { sourceUpdatedAt: source.publishedOrUpdatedAt }),
        sha256: metadata.sha256,
        rowCount: metadata.rowCount,
        marketCount: metadata.marketCount,
        commodityCount: metadata.commodityCount,
      },
      source: {
        id: source.id,
        publisher: source.publisher,
        dataset: source.dataset,
        url: source.url,
        capturedAt: source.capturedAt,
        ...(source.publishedOrUpdatedAt === undefined
          ? {}
          : {
              publishedOrUpdatedAt: source.publishedOrUpdatedAt,
            }),
        method: source.method,
        hash: source.hash,
      },
      markets: markets.map(toMarket).slice(0, limit),
      commodities: commodities.slice(0, limit),
      prices,
      grades,
      ...(latestPriceDate === undefined
        ? {}
        : { latestPriceDate }),
      counts: {
        markets: markets.length,
        marketsReturned: Math.min(markets.length, limit),
        commodities: commodities.length,
        commoditiesReturned: Math.min(commodities.length, limit),
        prices: prices.length,
        pricesReturned: prices.length,
      },
      selection: {
        ...(query.marketId === undefined
          ? {}
          : { marketId: query.marketId }),
        ...(query.commodityId === undefined
          ? {}
          : { commodityId: query.commodityId }),
        ...(query.grade === undefined ? {} : { grade: query.grade }),
        ...(query.date === undefined ? {} : { date: query.date }),
        limit,
      },
    });

    return Response.json(body, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof MarketApiError) {
      return errorResponse(
        error.code,
        error.message,
        400,
        error.details,
      );
    }
    if (error instanceof MarketRepositoryError) {
      const mapped = statusForRepositoryError(error.code);
      return errorResponse(
        mapped.code,
        mapped.message,
        mapped.status,
        error.details,
      );
    }
    return errorResponse(
      "INTERNAL_ERROR",
      "Unexpected internal failure",
      500,
      { message: String(error) },
    );
  }
}

function toMarket(market: MarketSummary): MarketSummary {
  return MarketSummarySchema.parse(market);
}

function toCommodity(
  observation: ReturnType<
    typeof marketRepository.getPriceObservations
  >[number],
): CommoditySummary {
  return CommoditySummarySchema.parse({
    id: observation.commodity.id,
    name: observation.commodity.name,
    variety: observation.commodity.variety,
    unit: observation.commodity.unit,
  });
}