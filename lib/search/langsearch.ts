/**
 * LangSearch web-search client.
 *
 * Server-side only. The API key never leaves the server and is never sent to the
 * browser. This module exists to DISCOVER published sources for a market's
 * charges, not to extract numbers: a searched rate is a lead a reader can verify,
 * never an authoritative cost. Deterministic economics never reads this module.
 */

export const LANGSEARCH_ENDPOINT = "https://api.langsearch.com/v1/web-search";
export const LANGSEARCH_ENV_VAR = "LANGSEARCH_API_KEY";
export const LANGSEARCH_TIMEOUT_MS = 12_000;
export const LANGSEARCH_MAX_RESULTS = 5;

export type LangSearchSource = {
  title: string;
  url: string;
  snippet: string;
};

export type LangSearchResult =
  | { status: "ok"; query: string; sources: LangSearchSource[] }
  | { status: "unconfigured" }
  | { status: "unavailable" }
  | { status: "empty"; query: string };

type LangSearchPayload = {
  code?: number | string;
  data?: {
    webPages?: {
      value?: Array<{ name?: unknown; url?: unknown; snippet?: unknown }>;
    };
  };
};

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Parses a LangSearch response defensively. Anything unexpected becomes an empty
 * source list rather than a thrown error, so a provider change can never break a
 * page that merely offers supplementary reading.
 */
export function parseLangSearchPayload(
  payload: unknown,
  query: string,
): LangSearchResult {
  if (typeof payload !== "object" || payload === null) {
    return { status: "unavailable" };
  }
  const record = payload as LangSearchPayload;
  if (record.code !== undefined && String(record.code) !== "200") {
    return { status: "unavailable" };
  }
  const raw = record.data?.webPages?.value;
  if (!Array.isArray(raw)) {
    return { status: "empty", query };
  }

  const sources: LangSearchSource[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) continue;
    const title = typeof entry.name === "string" ? entry.name.trim() : "";
    const url = typeof entry.url === "string" ? entry.url.trim() : "";
    const snippet = typeof entry.snippet === "string" ? entry.snippet.trim() : "";
    if (title.length === 0 || !isHttpUrl(url)) continue;
    if (sources.some((source) => source.url === url)) continue;
    sources.push({ title, url, snippet });
    if (sources.length >= LANGSEARCH_MAX_RESULTS) break;
  }

  return sources.length === 0
    ? { status: "empty", query }
    : { status: "ok", query, sources };
}

export function buildMarketChargeQuery(input: {
  marketName: string;
  district: string;
}): string {
  return `APMC ${input.marketName} ${input.district} market charges commission adat hamali tolai official`;
}

/**
 * A search result is only worth showing when it plausibly IS a market committee
 * page or a charges table. Without this, a general web index answers a charges
 * query with price aggregators and news, and offering those to a reader as
 * evidence would be worse than offering nothing.
 */
export function isLikelyMarketChargeSource(source: LangSearchSource): boolean {
  let host = "";
  try {
    host = new URL(source.url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host.includes("apmc") || host.endsWith(".gov.in")) return true;
  // The snippet is not evidence: a search engine echoes query keywords into it,
  // so a recipe blog can appear to mention hamali. Only the page title counts.
  return /market\s*committee|market\s*charges|market\s*fee|hamali|tolai|adat/i.test(
    source.title,
  );
}

/**
 * Searches for published charge schedules for one market. Returns source links
 * only. No rate is parsed, inferred or returned from this function, so no number
 * here can reach the deterministic economics.
 */
export async function searchMarketChargeSources(
  input: { marketName: string; district: string },
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  },
): Promise<LangSearchResult> {
  const env = options?.env ?? process.env;
  const apiKey = env[LANGSEARCH_ENV_VAR]?.trim();
  if (apiKey === undefined || apiKey.length === 0) {
    return { status: "unconfigured" };
  }

  const query = buildMarketChargeQuery(input);
  const doFetch = options?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options?.timeoutMs ?? LANGSEARCH_TIMEOUT_MS,
  );

  try {
    const response = await doFetch(LANGSEARCH_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query,
        count: LANGSEARCH_MAX_RESULTS,
        contents: { text: false },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return { status: "unavailable" };
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return { status: "unavailable" };
    }

    const parsed = parseLangSearchPayload(payload, query);
    if (parsed.status !== "ok") {
      return parsed;
    }

    // Keep only sources that could actually be a market committee page or a
    // published charges table. A charges query against a general web index
    // otherwise returns price aggregators and news, which are not evidence.
    const credible = parsed.sources.filter(isLikelyMarketChargeSource);
    return credible.length === 0
      ? { status: "empty", query }
      : { status: "ok", query, sources: credible };
  } catch {
    return { status: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}
