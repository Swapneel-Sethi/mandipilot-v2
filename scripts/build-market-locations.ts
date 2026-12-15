import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  MARKET_LOCATION_SCHEMA_VERSION,
  type MarketLocation,
  type MarketLocationRegistry,
  type UnresolvedMarket,
  parseMarketLocationRegistry,
} from "../lib/geo/market-locations.ts";

const SNAPSHOT_PATH = path.join(process.cwd(), "data", "market-snapshot.json");
const OUTPUT_PATH = path.join(
  process.cwd(),
  "data",
  "market-locations.json",
);
const CACHE_PATH = path.join(process.cwd(), "data", "geocode-cache.json");

const USER_AGENT =
  "MandiPilot-v2/1.0 (offline APMC market-location cache; one-time geocoding)";
const REFERER = "https://mandipilot.example/";
const REQUEST_INTERVAL_MS = 1100;

const NominatimAddressSchema = z.record(z.string(), z.string());

const NominatimResultSchema = z.object({
  place_id: z.int().positive(),
  osm_type: z.enum(["node", "way", "relation"]),
  osm_id: z.int().positive(),
  lat: z.string(),
  lon: z.string(),
  category: z.string().optional(),
  class: z.string().optional(),
  type: z.string(),
  name: z.string().optional(),
  display_name: z.string().min(1),
  address: NominatimAddressSchema.optional(),
});

type NominatimResult = z.infer<typeof NominatimResultSchema>;

const CacheEntrySchema = z.union([
  z.object({
    fetchedAt: z.iso.datetime({ offset: true }),
    results: z.array(NominatimResultSchema),
  }),
  z.object({
    fetchedAt: z.iso.datetime({ offset: true }),
    error: z.string(),
  }),
]);

type CacheEntry = z.infer<typeof CacheEntrySchema>;
type GeocodeCache = Record<string, CacheEntry>;

const SnapshotSchema = z.object({
  markets: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      district: z.string().min(1),
      state: z.string().min(1),
    }),
  ),
});

type SnapshotMarket = z.infer<typeof SnapshotSchema>["markets"][number];

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const STATE_NAMES = new Set(["maharashtra"]);

const DISTRICT_ALIASES: Record<string, string> = {
  ahilyanagar: "ahilyanagar",
  ahmednagar: "ahilyanagar",
  amravati: "amravati",
  amarawati: "amravati",
  beed: "beed",
  bid: "beed",
  bhandara: "bhandara",
  buldhana: "buldhana",
  chandrapur: "chandrapur",
  chhatrapatisambhajinagar: "sambhajinagar",
  chattrapatisambhajinagar: "sambhajinagar",
  aurangabad: "sambhajinagar",
  dharashiv: "dharashiv",
  osmanabad: "dharashiv",
  gadchiroli: "gadchiroli",
  gondia: "gondia",
  gondiya: "gondia",
  hingoli: "hingoli",
  jalgaon: "jalgaon",
  jalna: "jalna",
  jalana: "jalna",
  kolhapur: "kolhapur",
  latur: "latur",
  mumbai: "mumbai",
  mumbaisuburban: "mumbai",
  nagpur: "nagpur",
  nanded: "nanded",
  nandurbar: "nandurbar",
  nashik: "nashik",
  nasik: "nashik",
  palghar: "palghar",
  parbhani: "parbhani",
  pune: "pune",
  raigad: "raigad",
  ratnagiri: "ratnagiri",
  sangli: "sangli",
  satara: "satara",
  sindhudurg: "sindhudurg",
  solapur: "solapur",
  sholapur: "solapur",
  thane: "thane",
  wardha: "wardha",
  washim: "washim",
  yavatmal: "yavatmal",
  yeotmal: "yavatmal",
  yevatmal: "yavatmal",
};

const PLACE_ALIASES: Record<string, string> = {
  amrawati: "amravati",
  nasik: "nashik",
  sinner: "sinnar",
  umared: "umred",
  kurdwadi: "kurduvadi",
  brahmpuri: "brahmapuri",
  vaijpur: "vaijapur",
  alibagh: "alibaug",
  mehekar: "mehkar",
  chikali: "chikhli",
  bhusaval: "bhusawal",
  gondpimpri: "gondpipri",
  pandhakawada: "pandharkawada",
  umarked: "umarkhed",
  deoulgaonraja: "deulgaonraja",
  dhamngaon: "dhamangaon",
  dhamngaonrailway: "dhamangaon",
  chattrapatisambhajinagar: "chhatrapatisambhajinagar",
  pimpalgaonbasvant: "pimpalgaonbaswant",
  killedharur: "dharur",
  junnar: "junnar",
  ghoting: "ghoti",
  vai: "wai",
  vani: "wani",
  jalana: "jalna",
  alibag: "alibaug",
  sawali: "savali",
  ahmadpur: "ahmedpur",
};

const SPELLING_VARIANTS: Record<string, string[]> = {
  amrawati: ["Amravati"],
  nasik: ["Nashik"],
  sinner: ["Sinnar"],
  umared: ["Umred"],
  kurdwadi: ["Kurduvadi"],
  brahmpuri: ["Brahmapuri"],
  vaijpur: ["Vaijapur"],
  alibagh: ["Alibaug"],
  mehekar: ["Mehkar"],
  chikali: ["Chikhli"],
  bhusaval: ["Bhusawal"],
  gondpimpri: ["Gondpipri"],
  pandhakawada: ["Pandharkawada"],
  umarked: ["Umarkhed"],
  deoulgaonraja: ["Deulgaon Raja"],
  dhamngaonrailway: ["Dhamangaon"],
  chattrapatisambhajinagar: ["Chhatrapati Sambhajinagar"],
  pimpalgaonbaswant: ["Pimpalgaon Basvant"],
  killedharur: ["Dharur"],
  vai: ["Wai"],
  vani: ["Wani"],
  jalana: ["Jalna"],
};

const DISTRICT_QUERY_FIXES: Record<string, string> = {
  Amarawati: "Amravati",
  "Chattrapati Sambhajinagar": "Chhatrapati Sambhajinagar",
};

// Curated alternate town names apply to these exact market identities only.
// These are town/village proxies, never claims of an APMC premise coordinate.
// Evidence for the name association is recorded in each generated matchReason.
const MARKET_PLACE_ALIASES: Record<string, { place: string; evidence: string }> = {
  "mkt-maharashtra-beed-apmc-gevrai-728438c200": { place: "Georai", evidence: "https://beed.gov.in/en/public-utility/gevrai-municipal-council/" },
  "mkt-maharashtra-latur-apmc-ahmedpur-857d7d34fa": { place: "Ahmadpur", evidence: "https://www.icbse.com/pincodes/ahmedpur-latur-office-72289" },
  "mkt-maharashtra-kolhapur-apmc-vadgaonpeth-d48bba5979": { place: "Wadgaon Kasba", evidence: "https://www.earthtrip.in/maharashtra/vadgaon-kasba" },
  "mkt-maharashtra-nagpur-apmc-parshiwani-f7c97b9a43": { place: "Parshivni", evidence: "https://nagpur.dvet.gov.in/wp-content/uploads/sites/5/2025/03/Contact-Details-Nagpur-Region.pdf" },
  "mkt-maharashtra-nashik-apmc-umrane-5aa0b06fc0": { place: "Umbrane", evidence: "https://mahamarkfed.org/godowns/" },
  "mkt-maharashtra-sangli-apmc-islampur-b76d002e24": { place: "Ishwarpur", evidence: "https://indianexpress.com/article/cities/mumbai/centre-approves-renaming-maharashtras-islampur-to-ishwarpur-10345828/" },
  "mkt-maharashtra-solapur-apmc-mangal-wedha-aa7f52fcf4": { place: "Mangalwedha", evidence: "https://solapur.gov.in/en/public-utility-category/municipality/" },
};

function canonicalPlace(value: string): string {
  const normalized = normalize(value);
  return PLACE_ALIASES[normalized] ?? normalized;
}

function canonicalDistrict(value: string): string {
  const normalized = normalize(value.replace(/\s+district$/i, ""));
  return DISTRICT_ALIASES[normalized] ?? normalized;
}

function stripLeadingApmc(name: string): string {
  return name.replace(/^APMC\s+/i, "").trim();
}

const MARKET_WORD = /market|bazar|bazaar|mandi|yard/i;

function buildQueryCandidates(market: SnapshotMarket): string[] {
  const raw = stripLeadingApmc(market.name);
  const candidates: string[] = [];

  const add = (value: string | undefined): void => {
    const cleaned = value
      ?.replace(/[()]/g, " ")
      .replace(/\s+/g, " ")
      .replace(/[.,;:]+$/g, "")
      .trim();
    if (!cleaned || cleaned.length < 2) {
      return;
    }
    if (
      candidates.some(
        (candidate) => normalize(candidate) === normalize(cleaned),
      )
    ) {
      return;
    }
    candidates.push(cleaned);
  };

  if (MARKET_WORD.test(raw)) {
    add(raw);
  }

  add(raw.split("(")[0]);

  for (const match of raw.matchAll(/\(([^)]+)\)/g)) {
    add(match[1]?.split(",")[0]);
  }

  const beforeDash = raw.split(/\s*-\s*/)[0];
  if (beforeDash && MARKET_WORD.test(raw.slice(beforeDash.length))) {
    add(beforeDash);
  }

  add(
    raw.replace(
      /\s+(fruit|vegetable|vegetables|onion|potato|grain|foodgrain|f&v).*$/i,
      "",
    ),
  );

  raw
    .split(",")
    .map((segment) => segment.trim())
    .filter(
      (segment) =>
        segment.length > 1 &&
        !/dist|tal|taluka|pvt|ltd|limited|committee|society|purpose|agriculture|produce|krushi|bazar|market/i.test(
          segment,
        ),
    )
    .forEach(add);

  if (normalize(raw).includes(normalize(market.district))) {
    add(market.district);
  }

  const capsTokens = raw
    .split(/[\s,]+/)
    .filter(
      (token) =>
        /^[A-Z]{4,}$/.test(token) &&
        !/^(APMC|MARKET|MANDI|YARD|SUB|COMMITEE|COMMITTEE|PRODUCE)$/.test(
          token,
        ),
    );
  add(capsTokens.at(-1));

  const expanded = [...candidates];
  for (const candidate of candidates) {
    for (const variant of SPELLING_VARIANTS[normalize(candidate)] ?? []) {
      if (!expanded.some((entry) => normalize(entry) === normalize(variant))) {
        expanded.push(variant);
      }
    }
  }

  return expanded.slice(0, 4);
}

function resultName(result: NominatimResult): string {
  return (result.name ?? result.display_name.split(",")[0] ?? "")
    .replace(/\s+Taluka$/i, "")
    .trim();
}

function resultDistrictFields(result: NominatimResult): string[] {
  const address = result.address ?? {};
  return [
    address.state_district,
    address.county,
    address.city_district,
    address.district,
  ].filter((value): value is string => typeof value === "string");
}

function isAdminPlace(result: NominatimResult): boolean {
  return [
    "administrative",
    "city",
    "town",
    "village",
    "hamlet",
    "suburb",
    "locality",
    "municipality",
  ].includes(result.type);
}

function addressPlaceNames(result: NominatimResult): string[] {
  const address = result.address ?? {};
  return ["village", "town", "city", "hamlet", "suburb", "municipality"]
    .map((key) => address[key])
    .filter((value): value is string => typeof value === "string");
}

function placeNamesMatch(candidate: string, place: string): boolean {
  const left = canonicalPlace(candidate);
  const right = canonicalPlace(place);
  if (left.length < 4 || right.length < 4) {
    return left === right;
  }
  return left === right || left.startsWith(right) || right.startsWith(left);
}

function namesMatch(candidate: string, result: NominatimResult): boolean {
  if (placeNamesMatch(candidate, resultName(result))) {
    return true;
  }
  return (
    isAdminPlace(result) &&
    addressPlaceNames(result).some((place) =>
      placeNamesMatch(candidate, place),
    )
  );
}

function stateMatches(result: NominatimResult): boolean {
  const state = result.address?.state;
  if (state !== undefined && STATE_NAMES.has(normalize(state))) {
    return true;
  }
  return /,\s*Maharashtra\s*,\s*India\s*$/i.test(result.display_name);
}

function districtMatches(
  market: SnapshotMarket,
  result: NominatimResult,
): boolean {
  const expected = canonicalDistrict(market.district);
  const fields = resultDistrictFields(result).map(canonicalDistrict);
  if (fields.includes(expected)) {
    return true;
  }
  return canonicalDistrict(result.display_name).includes(expected);
}

function resultCategory(result: NominatimResult): string {
  return result.category ?? result.class ?? "";
}

function classifyPrecision(result: NominatimResult): {
  precision: MarketLocation["coordinatePrecision"];
  distanceMethod: MarketLocation["distanceMethod"];
} {
  const headline = `${resultName(result)} ${result.display_name.split(",")[0]}`;
  const marketPoi =
    result.type === "marketplace" ||
    (MARKET_WORD.test(headline) &&
      !isAdminPlace(result) &&
      ["amenity", "shop", "building", "landuse", "office", "place"].includes(
        resultCategory(result),
      ));

  if (result.type === "marketplace") {
    return {
      precision: "marketplace",
      distanceMethod: "haversine_marketplace",
    };
  }

  if (marketPoi) {
    return {
      precision: "market_premise",
      distanceMethod: "haversine_market_premise",
    };
  }

  return {
    precision: "town_centroid",
    distanceMethod: "haversine_town_centroid",
  };
}

async function readJson(pathname: string): Promise<unknown> {
  return JSON.parse(await readFile(pathname, "utf8")) as unknown;
}

let cache: GeocodeCache = {};
let lastRequestAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function requestNominatim(query: string): Promise<CacheEntry> {
  const cached = cache[query];
  if (cached !== undefined && !("error" in cached)) {
    return cached;
  }
  if (process.env.MANDIPILOT_GEOCODE_OFFLINE === "1") {
    return { fetchedAt: new Date().toISOString(), error: "Offline cache miss" };
  }

  const waitFor = REQUEST_INTERVAL_MS - (Date.now() - lastRequestAt);
  if (waitFor > 0) {
    await sleep(waitFor);
  }
  lastRequestAt = Date.now();

  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", "5");
  url.searchParams.set("countrycodes", "in");

  let response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Referer: REFERER,
      "Accept-Language": "en",
    },
  });

  if (
    response.status === 429 ||
    response.status === 403 ||
    response.status >= 500
  ) {
    await sleep(response.status >= 500 ? 10000 : 5000);
    lastRequestAt = Date.now();
    response = await fetch(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Referer: REFERER,
        "Accept-Language": "en",
      },
    });
  }

  const fetchedAt = new Date().toISOString();

  if (!response.ok) {
    const entry: CacheEntry = {
      fetchedAt,
      error: `HTTP ${response.status} ${response.statusText}`,
    };
    cache[query] = entry;
    return entry;
  }

  const payload: unknown = await response.json();
  const entry: CacheEntry = {
    fetchedAt,
    results: z.array(NominatimResultSchema).parse(payload),
  };
  cache[query] = entry;
  return entry;
}

async function main(): Promise<void> {
  const snapshot = SnapshotSchema.parse(await readJson(SNAPSHOT_PATH));

  try {
    cache = z.record(z.string(), CacheEntrySchema).parse(
      await readJson(CACHE_PATH),
    );
  } catch {
    cache = {};
  }

  const locations: MarketLocation[] = [];
  const unresolved: UnresolvedMarket[] = [];

  for (const [index, market] of snapshot.markets.entries()) {
    const base: Omit<UnresolvedMarket, "reason"> = {
      marketId: market.id,
      canonicalMarketName: market.name,
      district: market.district,
      state: market.state,
    };

    if (normalize(market.state) !== "maharashtra") {
      unresolved.push({ ...base, reason: "outside_priority_scope" });
      continue;
    }

    let resolved: MarketLocation | undefined;
    const districtQuery =
      DISTRICT_QUERY_FIXES[market.district] ?? market.district;
    const candidates = buildQueryCandidates(market);
    const curatedAlias = MARKET_PLACE_ALIASES[market.id];
    const aliasQuery = curatedAlias === undefined
      ? undefined
      : `${curatedAlias.place}, ${districtQuery}, Maharashtra, India`;
    const queries = [
      ...(aliasQuery === undefined ? [] : [aliasQuery]),
      ...candidates.map(
        (candidate) =>
          `${candidate}, ${districtQuery}, Maharashtra, India`,
      ),
      ...candidates
        .slice(0, 2)
        .map((candidate) => `${candidate}, Maharashtra, India`),
    ];

    for (const query of queries) {
      const entry = await requestNominatim(query);
      if ("error" in entry) {
        continue;
      }

      const candidate = query.split(",")[0]?.trim() ?? "";
      const matches = entry.results
        .filter(
          (result) =>
            stateMatches(result) &&
            namesMatch(candidate, result) &&
            districtMatches(market, result) &&
            // Never treat an administrative district boundary as a town centroid.
            (query !== aliasQuery || (resultCategory(result) === "place" && ["city", "town", "village", "hamlet", "locality"].includes(result.type))),
        )
        .sort((left, right) => {
          const rank = (result: NominatimResult): number =>
            result.type === "marketplace"
              ? 0
              : isAdminPlace(result)
                ? 1
                : 2;
          return rank(left) - rank(right);
        });

      const match = matches[0];
      if (match === undefined) {
        continue;
      }

      const { precision, distanceMethod } = classifyPrecision(match);
      const latitude = Number(match.lat);
      const longitude = Number(match.lon);

      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        continue;
      }

      resolved = {
        marketId: market.id,
        canonicalMarketName: market.name,
        district: market.district,
        state: market.state,
        latitude,
        longitude,
        source: "openstreetmap_nominatim",
        sourceUrl: `https://www.openstreetmap.org/${match.osm_type}/${match.osm_id}`,
        capturedAt: entry.fetchedAt,
        distanceMethod,
        coordinatePrecision: precision,
        osmType: match.osm_type,
        osmId: match.osm_id,
        displayName: match.display_name,
        geocodingQuery: query,
        matchReason: `Nominatim ${resultCategory(match)}/${match.type} result matched "${candidate}" in ${market.district} with state ${market.state}. Precision recorded as ${precision}; no runtime geocoding is performed.${query === aliasQuery && curatedAlias ? ` Curated market-name association: ${curatedAlias.evidence}.` : ""}`,
      };
      break;
    }

    if (resolved === undefined) {
      unresolved.push({
        ...base,
        reason: "no_defensible_coordinate_match",
      });
    } else {
      locations.push(resolved);
    }

    if ((index + 1) % 25 === 0) {
      await writeFile(CACHE_PATH, `${JSON.stringify(cache, null, 2)}\n`);
      console.log(
        `progress ${index + 1}/${snapshot.markets.length}: ${locations.length} resolved`,
      );
    }
  }

  await writeFile(CACHE_PATH, `${JSON.stringify(cache, null, 2)}\n`);

  const byPrecision: Record<string, number> = {};
  for (const location of locations) {
    byPrecision[location.coordinatePrecision] =
      (byPrecision[location.coordinatePrecision] ?? 0) + 1;
  }

  const unresolvedByReason: Record<string, number> = {};
  for (const market of unresolved) {
    unresolvedByReason[market.reason] =
      (unresolvedByReason[market.reason] ?? 0) + 1;
  }

  const registry: MarketLocationRegistry = {
    schemaVersion: MARKET_LOCATION_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    sourceMetadata: {
      id: "openstreetmap_nominatim",
      publisher: "OpenStreetMap contributors",
      geocoder: "Nominatim",
      license: "Open Database License (ODbL) 1.0",
      licenseUrl: "https://opendatacommons.org/licenses/odbl/1-0/",
      copyrightUrl: "https://www.openstreetmap.org/copyright",
      policyUrl: "https://operations.osmfoundation.org/policies/nominatim/",
      userAgent: USER_AGENT,
      referer: REFERER,
      requestIntervalMs: REQUEST_INTERVAL_MS,
      runtimeGeocoding: false,
      note: "Coordinates are generated from cached Nominatim responses in data/geocode-cache.json, including separately reviewed curated alias queries. The build script uses a descriptive User-Agent and a 1.1 second minimum interval when requesting uncached queries. The application does not geocode at runtime.",
    },
    coverage: {
      scope: "Maharashtra markets in the 2026-12-11 snapshot; the golden demo uses Nashik onion markets. All other snapshot markets are explicitly unresolved.",
      snapshotMarketCount: snapshot.markets.length,
      resolvedMarketCount: locations.length,
      unresolvedMarketCount: unresolved.length,
      resolvedBySource: { openstreetmap_nominatim: locations.length },
      resolvedByPrecision: byPrecision,
      unresolvedByReason,
      unresolvedMarkets: unresolved,
    },
    locations,
  };

  parseMarketLocationRegistry(registry);
  await writeFile(OUTPUT_PATH, `${JSON.stringify(registry, null, 2)}\n`);

  console.log(
    `resolved ${locations.length}/${snapshot.markets.length}; unresolved ${unresolved.length}`,
  );
  console.log(byPrecision, unresolvedByReason);
}

await main();
