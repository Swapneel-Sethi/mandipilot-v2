import { z } from "zod";
import { get, put, head } from "@vercel/blob";
import { performRefresh, RefreshError } from "../../../../lib/market/refresh-service.ts";

// A refresh mutation needs more wall clock time than a page render.
export const maxDuration = 180;

// data.gov.in is reached from the Mumbai region; keep the public refresh path there too.
export const preferredRegion = "bom1";

/**
 * The public refresh endpoint is rate limited and does not require an API key.
 * It calls the same server side refresh service and applies the same
 * validation, coverage and activation guards as the operator endpoint.
 *
 * A durable cross-instance cooldown of at least 30 minutes is enforced using
 * Vercel Blob storage, so the cooldown survives cold starts, function restarts
 * and multiple Vercel instances. The cooldown is recorded for attempts, not
 * only successful updates, so repeated failures cannot be used to hammer the
 * upstream API.
 */

const COOLDOWN_BLOB_KEY = "refresh-cooldown.json";
const COOLDOWN_MINUTES = 30;
const COOLDOWN_MS = COOLDOWN_MINUTES * 60 * 1000;

const CheckRefreshRequestSchema = z.strictObject({});

export type CheckRefreshRequest = z.infer<typeof CheckRefreshRequestSchema>;

const CheckRefreshResponseSchema = z.strictObject({
  status: z.enum([
    "updated",
    "unchanged",
    "cooldown",
    "coverage_regression",
    "unavailable",
    "validation_failed",
    "concurrent_refresh",
    "error",
  ]),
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
  remainingMs: z.int().nonnegative().optional(),
  currentSnapshotId: z.string().min(1).optional(),
  latestAvailableDate: z.iso.date().optional(),
});

export type CheckRefreshResponse = z.infer<typeof CheckRefreshResponseSchema>;

function errorResponse(
  code: string,
  message: string,
  status: number,
  extra?: Record<string, unknown>,
): Response {
  const body: CheckRefreshResponse = {
    status: "error",
    code,
    message,
    ...(extra as object),
  };
  const parsed = CheckRefreshResponseSchema.safeParse(body);
  return Response.json(parsed.success ? parsed.data : { status: "error", code, message }, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

/**
 * Checks the durable cooldown blob and records the attempt. Returns
 * { allowed: false, remainingMs } when within the cooldown window, or
 * { allowed: true } when the attempt may proceed. The attempt timestamp is
 * written even when the refresh later fails, so repeated failures still
 * consume the cooldown window.
 *
 * The cooldown read bypasses the CDN cache (`useCache: false`) so the check
 * reliably sees the most recent write. If the cooldown write cannot be
 * completed or verified, the function returns an explicit unavailable result
 * rather than failing open and contacting the upstream data source.
 */
export interface CooldownStorageOps {
  getFn?: (key: string, opts: Record<string, unknown>) => Promise<{ stream: ReadableStream<Uint8Array> | null } | null>;
  putFn?: (key: string, body: string, opts: Record<string, unknown>) => Promise<unknown>;
}

export async function checkAndRecordCooldown(
  ops: CooldownStorageOps = {}
): Promise<
  | { allowed: false; remainingMs: number }
  | { allowed: true }
  | { allowed: false; error: true; message: string }
> {
  const getFn = ops.getFn ?? get;
  const putFn = ops.putFn ?? put;

  // Read the cooldown blob with cache bypass to see the most recent write.
  let lastAttemptAt: number | undefined;
  try {
    const blobResult = await getFn(COOLDOWN_BLOB_KEY, {
      access: "public",
      useCache: false,
    });
    if (blobResult) {
      if (!blobResult.stream) throw new Error("Cooldown blob has no content");
      const text = await new Response(blobResult.stream).text();
      const parsed = JSON.parse(text);
      if (typeof parsed.lastAttemptAt === "number") {
        lastAttemptAt = parsed.lastAttemptAt;
      }
    }
  } catch {
    return { allowed: false, error: true, message: "Refresh cooldown storage is unavailable. Try again later." };
  }

  if (typeof lastAttemptAt === "number") {
    const remaining = COOLDOWN_MS - (Date.now() - lastAttemptAt);
    if (remaining > 0) {
      return { allowed: false, remainingMs: remaining };
    }
  }

  // Record this attempt (before the refresh, so failures also consume it).
  // If this write cannot be verified, do not fail open - return unavailable.
  let cooldownWritten = false;
  try {
    await putFn(COOLDOWN_BLOB_KEY, JSON.stringify({ lastAttemptAt: Date.now() }), {
      access: "public",
      contentType: "application/json",
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    cooldownWritten = true;
  } catch {
    // Cooldown write failed - do not proceed without a durable record.
  }

  if (!cooldownWritten) {
    return {
      allowed: false,
      error: true,
      message: "Refresh cooldown storage is unavailable. Try again later.",
    };
  }

  return { allowed: true };
}

export async function POST(request: Request): Promise<Response> {
  // Strict empty request body - no options, no force, no secrets.
  try {
    const rawBody = await request.text();
    const parsed: unknown = rawBody.trim() === "" ? {} : JSON.parse(rawBody);
    const validated = CheckRefreshRequestSchema.safeParse(parsed);
    if (!validated.success) {
      return errorResponse("INVALID_REQUEST", "Invalid request body", 400);
    }
  } catch {
    return errorResponse("INVALID_JSON", "Invalid request body", 400);
  }

  // Durable cooldown check (cross-instance, survives cold starts).
  const cooldown = await checkAndRecordCooldown();
  if (cooldown.allowed === false) {
    if ("error" in cooldown) {
      return errorResponse(
        "CONFIG_ERROR",
        cooldown.message,
        503,
      );
    }
    return errorResponse(
      "COOLDOWN",
      `Refresh checked recently. Try again in ${Math.ceil((cooldown.remainingMs ?? 0) / 1000 / 60)} minute(s).`,
      429,
      { remainingMs: cooldown.remainingMs },
    );
  }

  try {
    const result = await performRefresh("manual");

    if (result.status === "updated") {
      const parsed = CheckRefreshResponseSchema.safeParse({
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

    // status === "unchanged"
    const parsed = CheckRefreshResponseSchema.safeParse({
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
      currentSnapshotId: result.snapshotId,
      latestAvailableDate: result.observationDate,
    });
    if (!parsed.success) throw new Error("Response validation failed");
    return Response.json(parsed.data, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof RefreshError) {
      let status = error.status;
      const code = error.code;

      switch (error.code) {
        case "CONCURRENT_REFRESH":
          status = 409;
          break;
        case "COVERAGE_REGRESSION":
          status = 409;
          break;
        case "VALIDATION_FAILED":
          status = 422;
          break;
        case "UPSTREAM_UNAVAILABLE":
        case "CONFIG_ERROR":
          status = error.code === "CONFIG_ERROR" ? 500 : 503;
          break;
        default:
          status = 500;
      }

      return errorResponse(code, error.message, status);
    }

    return errorResponse(
      "INTERNAL_ERROR",
      error instanceof Error ? error.message : "Unknown error",
      500,
    );
  }
}
