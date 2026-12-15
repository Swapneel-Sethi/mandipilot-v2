import { z, ZodError } from "zod";
import marketSnapshotJson from "../../data/market-snapshot.json" with {
  type: "json",
};
import {
  type Commodity,
  type Market,
  type MarketSnapshot,
  MarketSchema,
  MarketSnapshotSchema,
  type PriceObservation,
  type SnapshotMetadata,
  type SourceRef,
  SourceRefSchema,
} from "./snapshot-schema.ts";
import { computeSnapshotSha256 } from "./snapshot-hash.ts";

export const MARKET_REPOSITORY_ERROR_CODES = [
  "MARKET_NOT_FOUND",
  "COMMODITY_NOT_FOUND",
  "PRICE_NOT_FOUND",
  "PRICE_SELECTION_AMBIGUOUS",
  "INVALID_FILTER",
  "SNAPSHOT_INVALID",
] as const;

export type MarketRepositoryErrorCode =
  (typeof MARKET_REPOSITORY_ERROR_CODES)[number];

export class MarketRepositoryError extends Error {
  readonly code: MarketRepositoryErrorCode;
  readonly details: Record<string, unknown>;

  constructor(
    code: MarketRepositoryErrorCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "MarketRepositoryError";
    this.code = code;
    this.details = details;
  }
}

const stableIdSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value.trim() === value, {
    error: "Must not have leading or trailing whitespace",
  });

const labelSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value.trim().length > 0, {
    error: "Must contain visible text",
  });

const searchTextSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value.trim().length > 0, {
    error: "Must contain visible text",
  });

export const MarketSearchFilterSchema = z.strictObject({
  query: searchTextSchema.optional(),
  state: searchTextSchema.optional(),
  district: searchTextSchema.optional(),
  limit: z.int().positive().max(500).optional(),
});

export const PriceObservationFilterSchema = z
  .strictObject({
    marketId: stableIdSchema.optional(),
    commodityId: stableIdSchema.optional(),
    grade: labelSchema.optional(),
    date: z.iso.date().optional(),
    fromDate: z.iso.date().optional(),
    toDate: z.iso.date().optional(),
  })
  .refine(
    (filter) =>
      filter.date === undefined ||
      (filter.fromDate === undefined && filter.toDate === undefined),
    {
      error: "date cannot be combined with fromDate or toDate",
      path: ["date"],
    },
  )
  .refine(
    (filter) =>
      filter.fromDate === undefined ||
      filter.toDate === undefined ||
      filter.fromDate <= filter.toDate,
    {
      error: "fromDate must not be after toDate",
      path: ["fromDate"],
    },
  );

export type MarketSearchFilter = z.input<typeof MarketSearchFilterSchema>;
export type PriceObservationFilter = z.input<
  typeof PriceObservationFilterSchema
>;

export const RepositoryPriceObservationSchema = z.strictObject({
  id: stableIdSchema,
  marketId: stableIdSchema,
  commodityId: stableIdSchema,
  date: z.iso.date(),
  grade: labelSchema,
  minPaisePerQtl: z.int().positive(),
  maxPaisePerQtl: z.int().positive(),
  modalPaisePerQtl: z.int().positive(),
  arrivalsTonnes: z.number().nonnegative().optional(),
  sourceId: stableIdSchema,
  market: MarketSchema,
  commodity: z.strictObject({
    id: stableIdSchema,
    name: labelSchema,
    variety: labelSchema.optional(),
    unit: z.literal("quintal"),
  }),
  source: SourceRefSchema,
});

export type RepositoryPriceObservation = z.infer<
  typeof RepositoryPriceObservationSchema
>;

export type MarketRepository = {
  getSnapshot(): MarketSnapshot;
  getSnapshotMetadata(): SnapshotMetadata;
  listMarkets(): Market[];
  getMarketById(marketId: string): Market;
  searchMarkets(filter?: MarketSearchFilter): Market[];
  listCommodities(): Commodity[];
  getCommodityById(commodityId: string): Commodity;
  getPriceObservations(
    filter?: PriceObservationFilter,
  ): RepositoryPriceObservation[];
  getLatestPriceObservation(
    marketId: string,
    commodityId: string,
    grade?: string,
  ): RepositoryPriceObservation;
  getGradesForMarketCommodity(
    marketId: string,
    commodityId: string,
  ): string[];
  getSourceMetadata(): SourceRef;
};

function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function zodIssues(error: ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    code: issue.code,
    message: issue.message,
  }));
}

function invalidFilter(operation: string, error: ZodError): never {
  throw new MarketRepositoryError(
    "INVALID_FILTER",
    `Invalid ${operation} filter`,
    { operation, issues: zodIssues(error) },
  );
}

function parseStableId(value: unknown, field: string): string {
  const parsed = stableIdSchema.safeParse(value);
  if (!parsed.success) {
    invalidFilter(field, parsed.error);
  }
  return parsed.data;
}

function parseLabel(value: unknown, field: string): string {
  const parsed = labelSchema.safeParse(value);
  if (!parsed.success) {
    invalidFilter(field, parsed.error);
  }
  return parsed.data;
}

function pairKey(marketId: string, commodityId: string): string {
  return `${marketId}\u0000${commodityId}`;
}

function gradeKey(
  marketId: string,
  commodityId: string,
  grade: string,
): string {
  return `${pairKey(marketId, commodityId)}\u0000${grade}`;
}

function pushToBucket(
  buckets: Map<string, RepositoryPriceObservation[]>,
  key: string,
  observation: RepositoryPriceObservation,
): void {
  const bucket = buckets.get(key);
  if (bucket === undefined) {
    buckets.set(key, [observation]);
    return;
  }
  bucket.push(observation);
}

function compareObservations(
  left: RepositoryPriceObservation,
  right: RepositoryPriceObservation,
): number {
  return (
    compareText(left.date, right.date) ||
    compareText(left.marketId, right.marketId) ||
    compareText(left.commodityId, right.commodityId) ||
    compareText(left.grade, right.grade) ||
    compareText(left.id, right.id)
  );
}

export function createMarketRepository(input: unknown): MarketRepository {
  const parsed = MarketSnapshotSchema.safeParse(input);
  if (!parsed.success) {
    throw new MarketRepositoryError(
      "SNAPSHOT_INVALID",
      "Snapshot failed schema or internal consistency validation",
      { issues: zodIssues(parsed.error) },
    );
  }

  const snapshot = parsed.data;
  const computedSha256 = computeSnapshotSha256(snapshot);
  if (computedSha256 !== snapshot.metadata.sha256) {
    throw new MarketRepositoryError(
      "SNAPSHOT_INVALID",
      "Snapshot SHA-256 does not match its metadata",
      {
        expectedSha256: snapshot.metadata.sha256,
        actualSha256: computedSha256,
      },
    );
  }

  const allMarkets = [...snapshot.markets].sort((left, right) =>
    compareText(left.id, right.id),
  );
  const allCommodities = [...snapshot.commodities].sort((left, right) =>
    compareText(left.id, right.id),
  );
  const marketById = new Map(
    allMarkets.map((market) => [market.id, market]),
  );
  const commodityById = new Map(
    allCommodities.map((commodity) => [commodity.id, commodity]),
  );
  const sourceById = new Map(
    snapshot.sources.map((source) => [source.id, source]),
  );

  const primarySource = snapshot.sources[0];
  if (primarySource === undefined) {
    throw new MarketRepositoryError(
      "SNAPSHOT_INVALID",
      "Snapshot must contain at least one source",
    );
  }

  const allObservations: RepositoryPriceObservation[] =
    snapshot.priceObservations.map((raw: PriceObservation) => {
      const market = marketById.get(raw.marketId);
      const commodity = commodityById.get(raw.commodityId);
      const source = sourceById.get(raw.sourceId);

      if (market === undefined) {
        throw new MarketRepositoryError(
          "SNAPSHOT_INVALID",
          `Observation ${raw.id} references an unknown market`,
          { observationId: raw.id, marketId: raw.marketId },
        );
      }
      if (commodity === undefined) {
        throw new MarketRepositoryError(
          "SNAPSHOT_INVALID",
          `Observation ${raw.id} references an unknown commodity`,
          { observationId: raw.id, commodityId: raw.commodityId },
        );
      }
      if (source === undefined) {
        throw new MarketRepositoryError(
          "SNAPSHOT_INVALID",
          `Observation ${raw.id} references an unknown source`,
          { observationId: raw.id, sourceId: raw.sourceId },
        );
      }

      return {
        ...raw,
        market,
        commodity,
        source,
      };
    });

  allObservations.sort(compareObservations);

  const observationsByMarket = new Map<
    string,
    RepositoryPriceObservation[]
  >();
  const observationsByCommodity = new Map<
    string,
    RepositoryPriceObservation[]
  >();
  const observationsByMarketCommodity = new Map<
    string,
    RepositoryPriceObservation[]
  >();
  const observationsByMarketCommodityGrade = new Map<
    string,
    RepositoryPriceObservation[]
  >();
  const gradesByMarketCommodity = new Map<string, Set<string>>();
  const latestDateByMarketCommodity = new Map<string, string>();

  for (const observation of allObservations) {
    pushToBucket(observationsByMarket, observation.marketId, observation);
    pushToBucket(
      observationsByCommodity,
      observation.commodityId,
      observation,
    );

    const pair = pairKey(observation.marketId, observation.commodityId);
    pushToBucket(observationsByMarketCommodity, pair, observation);
    pushToBucket(
      observationsByMarketCommodityGrade,
      gradeKey(
        observation.marketId,
        observation.commodityId,
        observation.grade,
      ),
      observation,
    );

    const grades = gradesByMarketCommodity.get(pair);
    if (grades === undefined) {
      gradesByMarketCommodity.set(pair, new Set([observation.grade]));
    } else {
      grades.add(observation.grade);
    }

    const latestDate = latestDateByMarketCommodity.get(pair);
    if (
      latestDate === undefined ||
      compareText(observation.date, latestDate) > 0
    ) {
      latestDateByMarketCommodity.set(pair, observation.date);
    }
  }

  function requireMarket(marketIdInput: unknown): Market {
    const marketId = parseStableId(marketIdInput, "marketId");
    const market = marketById.get(marketId);
    if (market === undefined) {
      throw new MarketRepositoryError(
        "MARKET_NOT_FOUND",
        `Market not found: ${marketId}`,
        { marketId },
      );
    }
    return market;
  }

  function requireCommodity(commodityIdInput: unknown): Commodity {
    const commodityId = parseStableId(commodityIdInput, "commodityId");
    const commodity = commodityById.get(commodityId);
    if (commodity === undefined) {
      throw new MarketRepositoryError(
        "COMMODITY_NOT_FOUND",
        `Commodity not found: ${commodityId}`,
        { commodityId },
      );
    }
    return commodity;
  }

  function parseMarketSearch(
    filter: MarketSearchFilter | undefined,
  ): z.infer<typeof MarketSearchFilterSchema> {
    const parsedFilter = MarketSearchFilterSchema.safeParse(filter ?? {});
    if (!parsedFilter.success) {
      invalidFilter("searchMarkets", parsedFilter.error);
    }
    return parsedFilter.data;
  }

  function parsePriceFilter(
    filter: PriceObservationFilter | undefined,
  ): z.infer<typeof PriceObservationFilterSchema> {
    const parsedFilter = PriceObservationFilterSchema.safeParse(filter ?? {});
    if (!parsedFilter.success) {
      invalidFilter("getPriceObservations", parsedFilter.error);
    }
    return parsedFilter.data;
  }

  return {
    getSnapshot(): MarketSnapshot {
      return clone(snapshot);
    },
    getSnapshotMetadata(): SnapshotMetadata {
      return clone(snapshot.metadata);
    },

    listMarkets(): Market[] {
      return allMarkets.map(clone);
    },

    getMarketById(marketId: string): Market {
      return clone(requireMarket(marketId));
    },

    searchMarkets(filter?: MarketSearchFilter): Market[] {
      const parsedFilter = parseMarketSearch(filter);
      const query =
        parsedFilter.query === undefined
          ? undefined
          : parsedFilter.query.trim().toLowerCase();
      const state =
        parsedFilter.state === undefined
          ? undefined
          : parsedFilter.state.trim().toLowerCase();
      const district =
        parsedFilter.district === undefined
          ? undefined
          : parsedFilter.district.trim().toLowerCase();

      const matches = allMarkets.filter((market) => {
        if (
          query !== undefined &&
          ![market.id, market.name, market.district, market.state].some(
            (value) => value.toLowerCase().includes(query),
          )
        ) {
          return false;
        }
        if (
          state !== undefined &&
          market.state.toLowerCase() !== state
        ) {
          return false;
        }
        if (
          district !== undefined &&
          market.district.toLowerCase() !== district
        ) {
          return false;
        }
        return true;
      });

      matches.sort(
        (left, right) =>
          compareText(left.name, right.name) ||
          compareText(left.id, right.id),
      );

      const limited =
        parsedFilter.limit === undefined
          ? matches
          : matches.slice(0, parsedFilter.limit);
      return limited.map(clone);
    },

    listCommodities(): Commodity[] {
      return allCommodities.map(clone);
    },

    getCommodityById(commodityId: string): Commodity {
      return clone(requireCommodity(commodityId));
    },

    getPriceObservations(
      filter?: PriceObservationFilter,
    ): RepositoryPriceObservation[] {
      const parsedFilter = parsePriceFilter(filter);

      if (parsedFilter.marketId !== undefined) {
        requireMarket(parsedFilter.marketId);
      }
      if (parsedFilter.commodityId !== undefined) {
        requireCommodity(parsedFilter.commodityId);
      }

      let candidates = allObservations;

      if (
        parsedFilter.marketId !== undefined &&
        parsedFilter.commodityId !== undefined &&
        parsedFilter.grade !== undefined
      ) {
        candidates =
          observationsByMarketCommodityGrade.get(
            gradeKey(
              parsedFilter.marketId,
              parsedFilter.commodityId,
              parsedFilter.grade,
            ),
          ) ?? [];
      } else if (
        parsedFilter.marketId !== undefined &&
        parsedFilter.commodityId !== undefined
      ) {
        candidates =
          observationsByMarketCommodity.get(
            pairKey(parsedFilter.marketId, parsedFilter.commodityId),
          ) ?? [];
      } else if (parsedFilter.marketId !== undefined) {
        candidates =
          observationsByMarket.get(parsedFilter.marketId) ?? [];
      } else if (parsedFilter.commodityId !== undefined) {
        candidates =
          observationsByCommodity.get(parsedFilter.commodityId) ?? [];
      }

      const matches = candidates.filter(
        (observation) =>
          (parsedFilter.grade === undefined ||
            observation.grade === parsedFilter.grade) &&
          (parsedFilter.date === undefined ||
            observation.date === parsedFilter.date) &&
          (parsedFilter.fromDate === undefined ||
            observation.date >= parsedFilter.fromDate) &&
          (parsedFilter.toDate === undefined ||
            observation.date <= parsedFilter.toDate),
      );

      if (matches.length === 0) {
        throw new MarketRepositoryError(
          "PRICE_NOT_FOUND",
          "No price observations match the filter",
          { filter: parsedFilter },
        );
      }

      return matches.map(clone);
    },

    getLatestPriceObservation(
      marketIdInput: string,
      commodityIdInput: string,
      gradeInput?: string,
    ): RepositoryPriceObservation {
      const market = requireMarket(marketIdInput);
      const commodity = requireCommodity(commodityIdInput);
      const pair = pairKey(market.id, commodity.id);
      const latestDate = latestDateByMarketCommodity.get(pair);

      if (latestDate === undefined) {
        throw new MarketRepositoryError(
          "PRICE_NOT_FOUND",
          "No price observations exist for the market and commodity",
          { marketId: market.id, commodityId: commodity.id },
        );
      }

      const latest = (
        observationsByMarketCommodity.get(pair) ?? []
      ).filter((observation) => observation.date === latestDate);

      if (gradeInput !== undefined) {
        const grade = parseLabel(gradeInput, "grade");
        const selected = latest.find(
          (observation) => observation.grade === grade,
        );

        if (selected === undefined) {
          throw new MarketRepositoryError(
            "PRICE_NOT_FOUND",
            "Requested grade is not present on the latest observation date",
            {
              marketId: market.id,
              commodityId: commodity.id,
              date: latestDate,
              grade,
              availableGrades: latest
                .map((observation) => observation.grade)
                .sort(compareText),
            },
          );
        }

        return clone(selected);
      }

      if (latest.length > 1) {
        const grades = [
          ...new Set(latest.map((observation) => observation.grade)),
        ].sort(compareText);

        throw new MarketRepositoryError(
          "PRICE_SELECTION_AMBIGUOUS",
          "Multiple grades exist on the latest observation date; select a grade explicitly",
          {
            marketId: market.id,
            commodityId: commodity.id,
            date: latestDate,
            grades,
            observations: latest.map(clone),
          },
        );
      }

      const selected = latest[0];
      if (selected === undefined) {
        throw new MarketRepositoryError(
          "PRICE_NOT_FOUND",
          "No price observation exists on the latest date",
          {
            marketId: market.id,
            commodityId: commodity.id,
            date: latestDate,
          },
        );
      }

      return clone(selected);
    },

    getGradesForMarketCommodity(
      marketIdInput: string,
      commodityIdInput: string,
    ): string[] {
      const market = requireMarket(marketIdInput);
      const commodity = requireCommodity(commodityIdInput);
      const grades = gradesByMarketCommodity.get(
        pairKey(market.id, commodity.id),
      );

      if (grades === undefined || grades.size === 0) {
        throw new MarketRepositoryError(
          "PRICE_NOT_FOUND",
          "No grades exist for the market and commodity",
          { marketId: market.id, commodityId: commodity.id },
        );
      }

      return [...grades].sort(compareText);
    },

    getSourceMetadata(): SourceRef {
      return clone(primarySource);
    },
  };
}

/**
 * The bundled, build-time verified snapshot. It is the always-available
 * fallback and the deterministic baseline every test asserts against.
 */
export const bundledMarketRepository: MarketRepository = createMarketRepository(
  marketSnapshotJson,
);

/**
 * The repository instance every runtime consumer reads.
 *
 * It starts as the bundled snapshot so a cold instance is never empty, and the
 * server-side runtime loader swaps it for the active Blob snapshot once that
 * snapshot has been verified. Swapping the instance (rather than mutating data
 * in place) keeps every deterministic repository guarantee intact.
 */
let activeMarketRepository: MarketRepository = bundledMarketRepository;

export function getActiveMarketRepository(): MarketRepository {
  return activeMarketRepository;
}

export function setActiveMarketRepository(
  repository: MarketRepository,
): void {
  activeMarketRepository = repository;
}

/**
 * Live view over the active repository. Call sites keep using the same
 * deterministic synchronous API; the binding simply follows whichever verified
 * snapshot is active on this server instance.
 */
export const marketRepository: MarketRepository = {
  getSnapshot: () => activeMarketRepository.getSnapshot(),
  getSnapshotMetadata: () => activeMarketRepository.getSnapshotMetadata(),
  listMarkets: () => activeMarketRepository.listMarkets(),
  getMarketById: (marketId) => activeMarketRepository.getMarketById(marketId),
  searchMarkets: (filter) => activeMarketRepository.searchMarkets(filter),
  listCommodities: () => activeMarketRepository.listCommodities(),
  getCommodityById: (commodityId) =>
    activeMarketRepository.getCommodityById(commodityId),
  getPriceObservations: (filter) =>
    activeMarketRepository.getPriceObservations(filter),
  getLatestPriceObservation: (marketId, commodityId, grade) =>
    activeMarketRepository.getLatestPriceObservation(
      marketId,
      commodityId,
      grade,
    ),
  getGradesForMarketCommodity: (marketId, commodityId) =>
    activeMarketRepository.getGradesForMarketCommodity(marketId, commodityId),
  getSourceMetadata: () => activeMarketRepository.getSourceMetadata(),
};

export function getSnapshotMetadata(): SnapshotMetadata {
  return marketRepository.getSnapshotMetadata();
}

export function listMarkets(): Market[] {
  return marketRepository.listMarkets();
}

export function getMarketById(marketId: string): Market {
  return marketRepository.getMarketById(marketId);
}

export function searchMarkets(filter?: MarketSearchFilter): Market[] {
  return marketRepository.searchMarkets(filter);
}

export function listCommodities(): Commodity[] {
  return marketRepository.listCommodities();
}

export function getCommodityById(commodityId: string): Commodity {
  return marketRepository.getCommodityById(commodityId);
}

export function getPriceObservations(
  filter?: PriceObservationFilter,
): RepositoryPriceObservation[] {
  return marketRepository.getPriceObservations(filter);
}

export function getLatestPriceObservation(
  marketId: string,
  commodityId: string,
  grade?: string,
): RepositoryPriceObservation {
  return marketRepository.getLatestPriceObservation(
    marketId,
    commodityId,
    grade,
  );
}

export function getGradesForMarketCommodity(
  marketId: string,
  commodityId: string,
): string[] {
  return marketRepository.getGradesForMarketCommodity(
    marketId,
    commodityId,
  );
}

export function getSourceMetadata(): SourceRef {
  return marketRepository.getSourceMetadata();
}
