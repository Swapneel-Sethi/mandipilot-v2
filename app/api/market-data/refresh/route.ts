import { z } from "zod";
import { performRefresh, RefreshError } from "@/lib/market/refresh-service.ts";

// A refresh reads the whole official dataset in pages and then validates it,
// so the function needs more wall clock time than a page render.
export const maxDuration = 180;

// The official data.gov.in endpoint is only reliably reachable from an Indian
// region, so the refresh runs in Mumbai rather than the default region.
export const preferredRegion = "bom1";

// The refresh mutation is protected by a server-side bearer token.
// The REFRESH_API_TOKEN environment variable must be set; without it, all
// refresh requests are rejected.
const REFRESH_API_TOKEN = process.env.REFRESH_API_TOKEN?.trim();

function requireRefreshAuth(headers: Headers): { error: { code: string; message: string; status: number } } | null {
  const token = REFRESH_API_TOKEN;
  if (!token) {
    return {
      error: {
        code: "CONFIG_ERROR",
        message: "Refresh API is not configured",
        status: 500,
      },
    };
  }
  const provided = headers.get("authorization");
  if (!provided || !provided.startsWith("Bearer ")) {
    return {
      error: {
        code: "UNAUTHORIZED",
        message: "Missing Bearer token",
        status: 401,
      },
    };
  }
  const providedToken = provided.slice("Bearer ".length).trim();
  if (providedToken !== token) {
    return {
      error: {
        code: "UNAUTHORIZED",
        message: "Invalid refresh token",
        status: 401,
      },
    };
  }
  return null;
}

/**
 * A refresh request carries no options. There is deliberately no `force` flag:
 * no HTTP client can bypass the coverage guard or the unchanged check, so a
 * materially thinner official feed can never replace a richer verified
 * snapshot through the public endpoint.
 */
const RefreshRequestSchema = z.strictObject({});

export type RefreshRequest = z.infer<typeof RefreshRequestSchema>;

const RefreshResponseSchema = z.strictObject({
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
  latestAvailableDate: z.iso.date().optional(),
  currentSnapshotId: z.string().min(1).optional(),
});

export type RefreshResponse = z.infer<typeof RefreshResponseSchema>;

function errorResponse(
  code: string,
  message: string,
  status: number,
  extra?: Record<string, unknown>,
): Response {
  const body: RefreshResponse = { status: "error", code, message, ...(extra as object) };
  const parsed = RefreshResponseSchema.safeParse(body);
  return Response.json(parsed.success ? parsed.data : { status: "error", code, message }, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: Request): Promise<Response> {
  const authError = requireRefreshAuth(request.headers);
  if (authError) {
    return errorResponse(authError.error.code, authError.error.message, authError.error.status);
  }

  // Strict empty request body - no options, no force.
  try {
    const rawBody = await request.text();
    const parsed: unknown = rawBody.trim() === "" ? {} : JSON.parse(rawBody);
    const validated = RefreshRequestSchema.safeParse(parsed);
    if (!validated.success) {
      return errorResponse("INVALID_REQUEST", "Invalid request body", 400);
    }
  } catch {
    return errorResponse("INVALID_JSON", "Invalid request body", 400);
  }

  try {
    const result = await performRefresh("manual");

    if (result.status === "updated") {
      const parsed = RefreshResponseSchema.safeParse({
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

    const parsed = RefreshResponseSchema.safeParse({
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
      return errorResponse(error.code, error.message, error.status);
    }
    return errorResponse(
      "INTERNAL_ERROR",
      error instanceof Error ? error.message : "Unknown error",
      500,
    );
  }
}
