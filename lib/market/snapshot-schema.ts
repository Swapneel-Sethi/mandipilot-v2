import { z } from "zod";

export const SNAPSHOT_SCHEMA_VERSION = "1.0.0" as const;

const nonEmptyString = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value.trim() === value, {
    error: "Must not have leading or trailing whitespace",
  });

const sha256Hash = z.hash("sha256");

export const MarketSchema = z
  .strictObject({
    id: nonEmptyString,
    name: nonEmptyString,
    district: nonEmptyString,
    state: nonEmptyString,
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
  })
  .refine(
    (market) =>
      (market.latitude === undefined) === (market.longitude === undefined),
    {
      error: "Latitude and longitude must be provided together",
      path: ["latitude"],
    },
  );

export const CommoditySchema = z.strictObject({
  id: nonEmptyString,
  name: nonEmptyString,
  variety: nonEmptyString.optional(),
  unit: z.literal("quintal"),
});

export const PriceObservationSchema = z
  .strictObject({
    id: nonEmptyString,
    marketId: nonEmptyString,
    commodityId: nonEmptyString,
    date: z.iso.date(),
    grade: nonEmptyString,
    modalPaisePerQtl: z.int().positive(),
    minPaisePerQtl: z.int().positive(),
    maxPaisePerQtl: z.int().positive(),
    arrivalsTonnes: z.number().nonnegative().optional(),
    sourceId: nonEmptyString,
  })
  .refine(
    (observation) =>
      observation.minPaisePerQtl <= observation.modalPaisePerQtl,
    {
      error: "Minimum price must not exceed modal price",
      path: ["modalPaisePerQtl"],
    },
  )
  .refine(
    (observation) =>
      observation.modalPaisePerQtl <= observation.maxPaisePerQtl,
    {
      error: "Modal price must not exceed maximum price",
      path: ["maxPaisePerQtl"],
    },
  );

export const SourceRefSchema = z.strictObject({
  id: nonEmptyString,
  publisher: nonEmptyString,
  dataset: nonEmptyString,
  url: z.httpUrl(),
  capturedAt: z.iso.datetime({ offset: true }),
  publishedOrUpdatedAt: z.iso.datetime({ offset: true }).optional(),
  method: z.enum([
    "official_api",
    "official_csv",
    "official_download",
    "official_fallback",
  ]),
  hash: sha256Hash,
});

export const SnapshotMetadataSchema = z.strictObject({
  schemaVersion: z.literal(SNAPSHOT_SCHEMA_VERSION),
  capturedAt: z.iso.datetime({ offset: true }),
  sourceUpdatedAt: z.iso.datetime({ offset: true }).optional(),
  sha256: sha256Hash,
  rowCount: z.int().nonnegative(),
  marketCount: z.int().nonnegative(),
  commodityCount: z.int().nonnegative(),
});

export const MarketSnapshotSchema = z
  .strictObject({
    schemaVersion: z.literal(SNAPSHOT_SCHEMA_VERSION),
    metadata: SnapshotMetadataSchema,
    markets: z.array(MarketSchema).min(1),
    commodities: z.array(CommoditySchema).min(1),
    priceObservations: z.array(PriceObservationSchema).min(1),
    sources: z.array(SourceRefSchema).min(1),
  })
  .superRefine((snapshot, ctx) => {
    const marketIds = new Set<string>();
    snapshot.markets.forEach((market, index) => {
      if (marketIds.has(market.id)) {
        ctx.addIssue({
          code: "custom",
          input: market.id,
          message: `Duplicate market id: ${market.id}`,
          path: ["markets", index, "id"],
        });
      }
      marketIds.add(market.id);
    });

    const commodityIds = new Set<string>();
    snapshot.commodities.forEach((commodity, index) => {
      if (commodityIds.has(commodity.id)) {
        ctx.addIssue({
          code: "custom",
          input: commodity.id,
          message: `Duplicate commodity id: ${commodity.id}`,
          path: ["commodities", index, "id"],
        });
      }
      commodityIds.add(commodity.id);
    });

    const sourceIds = new Set<string>();
    snapshot.sources.forEach((source, index) => {
      if (sourceIds.has(source.id)) {
        ctx.addIssue({
          code: "custom",
          input: source.id,
          message: `Duplicate source id: ${source.id}`,
          path: ["sources", index, "id"],
        });
      }
      sourceIds.add(source.id);
    });

    const observationIds = new Set<string>();
    const observationKeys = new Set<string>();
    snapshot.priceObservations.forEach((observation, index) => {
      if (observationIds.has(observation.id)) {
        ctx.addIssue({
          code: "custom",
          input: observation.id,
          message: `Duplicate price observation id: ${observation.id}`,
          path: ["priceObservations", index, "id"],
        });
      }
      observationIds.add(observation.id);

      const observationKey = JSON.stringify([
        observation.marketId,
        observation.commodityId,
        observation.date,
        observation.grade,
      ]);
      if (observationKeys.has(observationKey)) {
        ctx.addIssue({
          code: "custom",
          input: observation.grade,
          message: `Duplicate observation for market/commodity/date/grade: ${observation.marketId}/${observation.commodityId}/${observation.date}/${observation.grade}`,
          path: ["priceObservations", index, "grade"],
        });
      }
      observationKeys.add(observationKey);

      if (!marketIds.has(observation.marketId)) {
        ctx.addIssue({
          code: "custom",
          input: observation.marketId,
          message: `Unknown market id: ${observation.marketId}`,
          path: ["priceObservations", index, "marketId"],
        });
      }

      if (!commodityIds.has(observation.commodityId)) {
        ctx.addIssue({
          code: "custom",
          input: observation.commodityId,
          message: `Unknown commodity id: ${observation.commodityId}`,
          path: ["priceObservations", index, "commodityId"],
        });
      }

      if (!sourceIds.has(observation.sourceId)) {
        ctx.addIssue({
          code: "custom",
          input: observation.sourceId,
          message: `Unknown source id: ${observation.sourceId}`,
          path: ["priceObservations", index, "sourceId"],
        });
      }
    });

    if (snapshot.metadata.rowCount !== snapshot.priceObservations.length) {
      ctx.addIssue({
        code: "custom",
        input: snapshot.metadata.rowCount,
        message: "rowCount must equal the number of price observations",
        path: ["metadata", "rowCount"],
      });
    }

    if (snapshot.metadata.marketCount !== snapshot.markets.length) {
      ctx.addIssue({
        code: "custom",
        input: snapshot.metadata.marketCount,
        message: "marketCount must equal the number of markets",
        path: ["metadata", "marketCount"],
      });
    }

    if (snapshot.metadata.commodityCount !== snapshot.commodities.length) {
      ctx.addIssue({
        code: "custom",
        input: snapshot.metadata.commodityCount,
        message: "commodityCount must equal the number of commodities",
        path: ["metadata", "commodityCount"],
      });
    }
  });

export type Market = z.infer<typeof MarketSchema>;
export type Commodity = z.infer<typeof CommoditySchema>;
export type PriceObservation = z.infer<typeof PriceObservationSchema>;
export type SourceRef = z.infer<typeof SourceRefSchema>;
export type SnapshotMetadata = z.infer<typeof SnapshotMetadataSchema>;
export type MarketSnapshot = z.infer<typeof MarketSnapshotSchema>;
