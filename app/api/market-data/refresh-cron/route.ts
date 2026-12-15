import { z } from "zod";
import { performRefresh, RefreshError } from "../../../../lib/market/refresh-service.ts";

// A refresh mutation needs more wall clock time than a page render.
export const maxDuration = 180;

// data.gov.in is reached from the Mumbai region; keep scheduled refreshes there too.
export const preferredRegion = "bom1";

/**
 * Scheduled Cron endpoint for the daily market data refresh.
 *
 * Requires `Authorization: Bearer <CRON_SECRET>`. Fails closed when
 * `CRON_SECRET` is not configured. Never exposes secrets. Calls the shared
 * refresh service directly - does not call the operator HTTP endpoint.
 */

const CronResponseSchema = z.strictObject({
  status: z.enum(["updated", "unchanged", "error"]),
  observationDate: z.iso.date().optional(),
  capturedAt: z.iso.datetime({ offset: true }).optional(),
  snapshotId: z.string().min(1).optional(),
  rowCount: z.int().nonnegative().optional(),
  marketCount: z.int().nonnegative().optional(),
  commodityCount: z.int().nonnegative().optional(),
  sha256: z.string().length(64).optional(),
  previousSnapshotId: z.string().min(1).optional(),
  message: z.string().optional(),
  code: z.string().optional(),
});

export type CronResponse = z.infer<typeof CronResponseSchema>;

function errorResponse(
  code: string,
  message: string,
  status: number,
): Response {
  const body: CronResponse = { status: "error", code, message };
  const parsed = CronResponseSchema.safeParse(body);
  return Response.json(parsed.success ? parsed.data : { status: "error", code, message }, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

export async function GET(request: Request): Promise<Response> {
  const cronSecret = process.env.CRON_SECRET?.trim();

  // Fail closed when CRON_SECRET is not configured.
  if (!cronSecret) {
    return errorResponse("CONFIG_ERROR", "Cron secret is not configured", 500);
  }

  const provided = request.headers.get("authorization");
  if (!provided || !provided.startsWith("Bearer ")) {
    return errorResponse("UNAUTHORIZED", "Missing Bearer token", 401);
  }

  const providedToken = provided.slice("Bearer ".length).trim();
  if (providedToken !== cronSecret) {
    return errorResponse("UNAUTHORIZED", "Invalid cron secret", 401);
  }

  try {
    const result = await performRefresh("scheduled");

    if (result.status === "updated") {
      const parsed = CronResponseSchema.safeParse({
        status: "updated",
        observationDate: result.observationDate,
        capturedAt: result.capturedAt,
        snapshotId: result.snapshotId,
        rowCount: result.rowCount,
        marketCount: result.marketCount,
        commodityCount: result.commodityCount,
        sha256: result.sha256,
        previousSnapshotId: result.previousSnapshotId,
        message: result.message,
      });
      if (!parsed.success) throw new Error("Response validation failed");
      return Response.json(parsed.data, {
        status: 200,
        headers: { "cache-control": "no-store" },
      });
    }

    const parsed = CronResponseSchema.safeParse({
      status: "unchanged",
      observationDate: result.observationDate,
      capturedAt: result.capturedAt,
      snapshotId: result.snapshotId,
      rowCount: result.rowCount,
      marketCount: result.marketCount,
      commodityCount: result.commodityCount,
      sha256: result.sha256,
      previousSnapshotId: result.previousSnapshotId,
      message: result.message,
    });
    if (!parsed.success) throw new Error("Response validation failed");
    return Response.json(parsed.data, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof RefreshError) {
      return errorResponse(error.code, error.message, error.status);
    }
    return errorResponse(
      "INTERNAL_ERROR",
      error instanceof Error ? error.message : "Unknown error",
      500,
    );
  }
}
