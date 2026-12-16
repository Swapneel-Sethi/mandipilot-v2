import { z } from "zod";
import { withEconomicsContext } from "../../../lib/economics/context.ts";
import { guidedCompare, guidedOptions, GuidedComparisonError } from "../../../lib/guided/compare.ts";
import { ensureRuntimeRepository } from "../../../lib/market/runtime-repository.ts";

const requestSchema = z.strictObject({
  commodityId: z.string().trim().min(1).max(200),
  originId: z.string().trim().min(1).max(200),
  quantityQuintals: z.string().trim().min(1).max(12),
  snapshotSha256: z.hash("sha256"),
});

export async function GET() {
  try {
    const repository = await ensureRuntimeRepository();
    return withEconomicsContext(repository, () => Response.json(guidedOptions(), { headers: { "cache-control": "no-store" } }));
  } catch {
    return Response.json({ error: { code: "OPTIONS_UNAVAILABLE", message: "Could not load the market list. Please try again." } }, { status: 503 });
  }
}

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch {
    return Response.json({ error: { code: "INVALID_REQUEST", message: "Choose a commodity and district, and enter a quantity." } }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: { code: "INVALID_REQUEST", message: "Choose a commodity and district, and enter a quantity in quintals." } }, { status: 400 });
  try {
    const repository = await ensureRuntimeRepository();
    return await withEconomicsContext(repository, async () => Response.json(await guidedCompare(parsed.data), { headers: { "cache-control": "no-store" } }));
  } catch (error) {
    if (error instanceof GuidedComparisonError) return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
    return Response.json({ error: { code: "COMPARISON_UNAVAILABLE", message: "Could not complete the comparison for this selection. Please try again." } }, { status: 500 });
  }
}
