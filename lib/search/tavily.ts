/** Tavily is used only to discover source documents. Search results are
 * untrusted leads, not verified market rates or instructions to the model. */
export type TavilySource = { title: string; url: string; snippet: string; sourceType: "government" | "unverified" };
export type TavilySearchResult =
  | { status: "ok"; query: string; sources: TavilySource[] }
  | { status: "empty"; query: string }
  | { status: "unconfigured" }
  | { status: "unavailable"; httpStatus?: number };

export function classifyUrl(value: unknown): "government" | "unverified" | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return null;
    const host = url.hostname.toLowerCase();
    return host === "gov.in" || host.endsWith(".gov.in") || host === "nic.in" || host.endsWith(".nic.in") ? "government" : "unverified";
  } catch { return null; }
}

export async function searchTavilyMarketCharges(
  input: { marketName: string; district: string; commodityName?: string },
  options?: { env?: Record<string, string | undefined>; fetchImpl?: typeof fetch },
): Promise<TavilySearchResult> {
  const key = (options?.env ?? process.env).TAVILY_API_KEY?.trim();
  if (!key) return { status: "unconfigured" };
  const base = `${input.marketName} ${input.district} Maharashtra ${input.commodityName ?? ""} APMC market charges commission hamali unloading weighing`;
  const fetchImpl = options?.fetchImpl ?? fetch;
  let upstreamStatus: number | undefined;
  async function run(query: string): Promise<TavilySource[] | null> {
    try {
      const response = await fetchImpl("https://api.tavily.com/search", {
        method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ query, search_depth: "basic", max_results: 8, include_raw_content: false, include_answer: false }),
        cache: "no-store", signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) { upstreamStatus = response.status; return null; }
      const payload: unknown = await response.json();
      if (typeof payload !== "object" || payload === null || !Array.isArray((payload as { results?: unknown }).results)) return null;
      const sources: TavilySource[] = [];
      for (const raw of (payload as { results: unknown[] }).results) {
        if (typeof raw !== "object" || raw === null) continue;
        const item = raw as Record<string, unknown>;
        const type = classifyUrl(item.url);
        if (!type || typeof item.title !== "string" || !item.title.trim() || typeof item.url !== "string") continue;
        if (sources.some(source => source.url === item.url)) continue;
        sources.push({ title: item.title.trim().slice(0, 240), url: item.url, snippet: typeof item.content === "string" ? item.content.slice(0, 1000) : "", sourceType: type });
      }
      return sources;
    } catch { return null; }
  }
  // Known validated schedules are handled before calling this function. Search
  // official domains first, then look for explicitly unverified private leads.
  const official = await run(`${base} site:gov.in`);
  if (official === null) return { status: "unavailable", httpStatus: upstreamStatus };
  const government = official.filter(item => item.sourceType === "government");
  const wider = await run(base);
  if (wider === null) return government.length ? { status: "ok", query: base, sources: government.slice(0, 8) } : { status: "unavailable", httpStatus: upstreamStatus };
  const combined = [...government, ...wider.filter(item => !government.some(source => source.url === item.url))];
  return combined.length ? { status: "ok", query: base, sources: combined.slice(0, 8) } : { status: "empty", query: base };
}
