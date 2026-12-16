import { z } from "zod";
import {
  MarketRepositoryError,
  marketRepository,
} from "../../../lib/market/repository.ts";

import { ensureRuntimeRepository } from "../../../lib/market/runtime-repository.ts";

export const SOURCES_API_ERROR_CODES = [
  "SNAPSHOT_INVALID",
  "INTERNAL_ERROR",
] as const;

export type SourcesApiErrorCode = (typeof SOURCES_API_ERROR_CODES)[number];

const SnapshotMetadataSchema = z.strictObject({
  schemaVersion: z.string().min(1),
  capturedAt: z.iso.datetime({ offset: true }),
  sourceUpdatedAt: z.iso.datetime({ offset: true }).optional(),
  sha256: z.hash("sha256"),
  rowCount: z.int().nonnegative(),
  marketCount: z.int().nonnegative(),
  commodityCount: z.int().nonnegative(),
});

const SourceReferenceSchema = z.strictObject({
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

const CountsSchema = z.strictObject({
  priceObservations: z.int().nonnegative(),
  markets: z.int().nonnegative(),
  commodities: z.int().nonnegative(),
  grades: z.int().nonnegative(),
  marketsWithObservations: z.int().nonnegative(),
  commoditiesWithObservations: z.int().nonnegative(),
});

const CoverageSchema = z.strictObject({
  observationDates: z.array(z.iso.date()),
  firstObservationDate: z.iso.date().optional(),
  lastObservationDate: z.iso.date().optional(),
  observedGrades: z.array(z.string().min(1)),
});

const MethodologySchema = z.strictObject({
  ingestionMethod: z.enum([
    "official_api",
    "official_csv",
    "official_download",
    "official_fallback",
  ]),
  snapshotSchemaVersion: z.string().min(1),
  hashAlgorithm: z.literal("sha256"),
});

const ProvenanceSchema = z.strictObject({
  snapshotSha256: z.hash("sha256"),
  snapshotHashVerifiedAtLoad: z.literal(true),
  sourcePayloadSha256: z.hash("sha256"),
  sourcePayloadHashVerifiedAtLoad: z.literal(false),
  runtimeGeocoding: z.literal(false),
});

export const SourcesResponseSchema = z.strictObject({
  snapshot: SnapshotMetadataSchema,
  source: SourceReferenceSchema,
  methodology: MethodologySchema,
  counts: CountsSchema,
  coverage: CoverageSchema,
  provenance: ProvenanceSchema,
});

export type SourcesResponse = z.infer<typeof SourcesResponseSchema>;

export const ApiErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

function errorResponse(
  code: SourcesApiErrorCode,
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

function deriveCounts() {
  const observations = marketRepository.getPriceObservations();

  const dates = new Set<string>();
  const grades = new Set<string>();
  const markets = new Set<string>();
  const commodities = new Set<string>();

  for (const observation of observations) {
    dates.add(observation.date);
    grades.add(observation.grade);
    markets.add(observation.marketId);
    commodities.add(observation.commodityId);
  }

  const sortedDates = [...dates].sort(compareText);
  const firstObservationDate = sortedDates[0];
  const lastObservationDate = sortedDates.at(-1);

  return {
    counts: {
      priceObservations: observations.length,
      markets: markets.size,
      commodities: commodities.size,
      grades: grades.size,
      marketsWithObservations: markets.size,
      commoditiesWithObservations: commodities.size,
    },
    coverage: {
      observationDates: sortedDates,
      ...(firstObservationDate === undefined
        ? {}
        : { firstObservationDate }),
      ...(lastObservationDate === undefined ? {} : { lastObservationDate }),
      observedGrades: [...grades].sort(compareText),
    },
  };
}

export async function GET(): Promise<Response> {
  try {
    // Resolve the active snapshot before reading, so a refreshed snapshot is
    // served by this instance instead of the build-time bundle.
    await ensureRuntimeRepository();

    const metadata = marketRepository.getSnapshotMetadata();
    const source = marketRepository.getSourceMetadata();
    const { counts, coverage } = deriveCounts();

    const body: SourcesResponse = SourcesResponseSchema.parse({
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
      methodology: {
        ingestionMethod: source.method,
        snapshotSchemaVersion: metadata.schemaVersion,
        hashAlgorithm: "sha256",
      },
      counts,
      coverage,
      provenance: {
        snapshotSha256: metadata.sha256,
        snapshotHashVerifiedAtLoad: true,
        sourcePayloadSha256: source.hash,
        sourcePayloadHashVerifiedAtLoad: false,
        runtimeGeocoding: false,
      },
    });

    return Response.json(body, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof MarketRepositoryError) {
      return errorResponse(
        "SNAPSHOT_INVALID",
        "Validated snapshot is inconsistent",
        error.code === "SNAPSHOT_INVALID" ? 500 : 500,
        error.details,
      );
    }
    return errorResponse("INTERNAL_ERROR", "Unexpected internal failure", 500, {
      message: String(error),
    });
  }
}