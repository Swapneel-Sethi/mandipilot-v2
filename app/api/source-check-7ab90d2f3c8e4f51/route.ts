// Temporary read-only diagnostic; no credentials or upstream error text returned.
export const preferredRegion = "bom1";
export const maxDuration = 60;
export async function GET() {
  const key = process.env.DATA_GOV_IN_API_KEY?.trim();
  if (!key) return Response.json({ error: "official_key_not_configured" }, { status: 503 });
  const url = new URL("https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070");
  url.searchParams.set("api-key", key);
  url.searchParams.set("format", "json");
  url.searchParams.set("limit", "1000");
  url.searchParams.set("offset", "0");
  url.searchParams.set("filters[state]", "Maharashtra");
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(45_000) });
    if (!res.ok) return Response.json({ error: "official_api_http_error", status: res.status }, { status: 502 });
    const data = await res.json() as { total?: unknown; records?: unknown };
    if (!Array.isArray(data.records)) return Response.json({ error: "invalid_upstream_response" }, { status: 502 });
    const records = data.records.filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && String((r as Record<string, unknown>).state).trim().toLowerCase() === "maharashtra");
    const counts: Record<string, number> = {};
    for (const r of records) { const d = String(r.arrival_date ?? r.date ?? "unknown"); counts[d] = (counts[d] ?? 0) + 1; }
    const example = records.filter(r => /lasalgaon/i.test(String(r.market)) && /onion/i.test(String(r.commodity))).slice(0, 6).map(r => ({ market:r.market, commodity:r.commodity, variety:r.variety, grade:r.grade, date:r.arrival_date ?? r.date, min:r.min_price, modal:r.modal_price, max:r.max_price }));
    return Response.json({ source:"data.gov.in official API", total:data.total, returned:data.records.length, maharashtraRows:records.length, dates:counts, examples:example }, { headers: { "cache-control":"no-store" } });
  } catch { return Response.json({ error: "official_api_unreachable" }, { status: 502 }); }
}
