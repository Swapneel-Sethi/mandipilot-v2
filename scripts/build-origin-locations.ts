import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  ORIGIN_LOCATION_SCHEMA_VERSION,
  ORIGIN_PLACE_TYPES,
  type OriginLocation,
  type OriginLocationRegistry,
  parseOriginLocationRegistry,
} from "../lib/geo/origin-locations.ts";

/**
 * Builds `data/origin-locations.json`, the geographic origin cache.
 *
 * A seller's origin does not have to be a market that appears in the price
 * snapshot, so origin coordinates cannot come from the market location
 * registry alone. This script geocodes a fixed, reviewed list of Maharashtra
 * localities once and commits the result with full OpenStreetMap provenance.
 * Runtime geocoding stays disabled; the application only reads this cache.
 *
 * Usage: npm run geocode:origins
 */

const OUTPUT_PATH = path.join(process.cwd(), "data", "origin-locations.json");
const CACHE_PATH = path.join(
  process.cwd(),
  "data",
  "origin-geocode-cache.json",
);

const USER_AGENT =
  "MandiPilot-v2/1.0 (offline Maharashtra origin-location cache; one-time geocoding)";
const REFERER = "https://mandipilot.example/";
const REQUEST_INTERVAL_MS = 1100;
const NOMINATIM_ENDPOINT = "https://nominatim.openstreetmap.org/search";

type LocalitySpec = {
  id: string;
  label: string;
  district: string;
  /** Alternate district spellings Nominatim may report for this place. */
  districtAliases?: string[];
  aliases: string[];
  query: string;
};
/**
 * Reviewed Maharashtra localities. District spellings follow the market
 * snapshot so an origin and a destination describe their district the same
 * way.
 */
const LOCALITIES: LocalitySpec[] = [
  {
    id: "loc-maharashtra-nashik-malegaon",
    label: "Malegaon",
    district: "Nashik",
    aliases: ["Malegaon"],
    query: "Malegaon, Nashik, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-nashik-nashik",
    label: "Nashik",
    district: "Nashik",
    aliases: ["Nashik", "Nasik"],
    query: "Nashik, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-nashik-lasalgaon",
    label: "Lasalgaon",
    district: "Nashik",
    aliases: ["Lasalgaon"],
    query: "Lasalgaon, Nashik, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-nashik-manmad",
    label: "Manmad",
    district: "Nashik",
    aliases: ["Manmad"],
    query: "Manmad, Nashik, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-nashik-sinnar",
    label: "Sinnar",
    district: "Nashik",
    aliases: ["Sinnar", "Sinner"],
    query: "Sinnar, Nashik, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-nashik-yeola",
    label: "Yeola",
    district: "Nashik",
    aliases: ["Yeola"],
    query: "Yeola, Nashik, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-nashik-niphad",
    label: "Niphad",
    district: "Nashik",
    aliases: ["Niphad"],
    query: "Niphad, Nashik, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-nashik-igatpuri",
    label: "Igatpuri",
    district: "Nashik",
    aliases: ["Igatpuri"],
    query: "Igatpuri, Nashik, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-nashik-dindori",
    label: "Dindori",
    district: "Nashik",
    aliases: ["Dindori"],
    query: "Dindori, Nashik, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-nashik-satana",
    label: "Satana",
    district: "Nashik",
    aliases: ["Satana"],
    query: "Satana, Nashik, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-pune-pune",
    label: "Pune",
    district: "Pune",
    aliases: ["Pune", "Poona"],
    query: "Pune, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-pune-baramati",
    label: "Baramati",
    district: "Pune",
    aliases: ["Baramati"],
    query: "Baramati, Pune, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-mumbai-mumbai",
    label: "Mumbai",
    district: "Mumbai",
    aliases: ["Mumbai", "Bombay"],
    query: "Mumbai, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-nagpur-nagpur",
    label: "Nagpur",
    district: "Nagpur",
    aliases: ["Nagpur"],
    query: "Nagpur, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-dhule-dhule",
    label: "Dhule",
    district: "Dhule",
    aliases: ["Dhule"],
    query: "Dhule, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-jalgaon-jalgaon",
    label: "Jalgaon",
    district: "Jalgaon",
    aliases: ["Jalgaon"],
    query: "Jalgaon, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-jalgaon-bhusawal",
    label: "Bhusawal",
    district: "Jalgaon",
    aliases: ["Bhusawal", "Bhusaval"],
    query: "Bhusawal, Jalgaon, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-sambhajinagar-chhatrapati-sambhajinagar",
    label: "Chhatrapati Sambhajinagar",
    district: "Chattrapati Sambhajinagar",
    districtAliases: ["Chhatrapati Sambhajinagar"],
    aliases: [
      "Chhatrapati Sambhajinagar",
      "Chattrapati Sambhajinagar",
      "Aurangabad",
    ],
    query: "Chhatrapati Sambhajinagar, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-solapur-solapur",
    label: "Solapur",
    district: "Solapur",
    aliases: ["Solapur", "Sholapur"],
    query: "Solapur, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-kolhapur-kolhapur",
    label: "Kolhapur",
    district: "Kolhapur",
    aliases: ["Kolhapur"],
    query: "Kolhapur, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-amarawati-amravati",
    label: "Amravati",
    district: "Amarawati",
    districtAliases: ["Amravati"],
    aliases: ["Amravati", "Amaravati", "Amraoti"],
    query: "Amravati, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-akola-akola",
    label: "Akola",
    district: "Akola",
    aliases: ["Akola"],
    query: "Akola, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-nanded-nanded",
    label: "Nanded",
    district: "Nanded",
    aliases: ["Nanded", "Nanded Waghala"],
    query: "Nanded, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-latur-latur",
    label: "Latur",
    district: "Latur",
    aliases: ["Latur"],
    query: "Latur, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-sangli-sangli",
    label: "Sangli",
    district: "Sangli",
    aliases: ["Sangli"],
    query: "Sangli, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-ahilyanagar-ahilyanagar",
    label: "Ahilyanagar",
    district: "Ahilyanagar",
    aliases: ["Ahilyanagar", "Ahmednagar"],
    query: "Ahilyanagar, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-ahilyanagar-shrirampur",
    label: "Shrirampur",
    district: "Ahilyanagar",
    aliases: ["Shrirampur", "Srirampur"],
    query: "Shrirampur, Ahilyanagar, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-satara-satara",
    label: "Satara",
    district: "Satara",
    aliases: ["Satara"],
    query: "Satara, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-satara-karad",
    label: "Karad",
    district: "Satara",
    aliases: ["Karad"],
    query: "Karad, Satara, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-ratnagiri-ratnagiri",
    label: "Ratnagiri",
    district: "Ratnagiri",
    aliases: ["Ratnagiri"],
    query: "Ratnagiri, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-raigad-alibag",
    label: "Alibag",
    district: "Raigad",
    aliases: ["Alibag", "Alibaug"],
    query: "Alibag, Raigad, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-raigad-panvel",
    label: "Panvel",
    district: "Raigad",
    aliases: ["Panvel"],
    query: "Panvel, Raigad, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-thane-thane",
    label: "Thane",
    district: "Thane",
    aliases: ["Thane"],
    query: "Thane, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-thane-kalyan",
    label: "Kalyan",
    district: "Thane",
    aliases: ["Kalyan"],
    query: "Kalyan, Thane, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-palghar-palghar",
    label: "Palghar",
    district: "Palghar",
    aliases: ["Palghar"],
    query: "Palghar, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-wardha-wardha",
    label: "Wardha",
    district: "Wardha",
    aliases: ["Wardha"],
    query: "Wardha, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-yavatmal-yavatmal",
    label: "Yavatmal",
    district: "Yavatmal",
    aliases: ["Yavatmal", "Yeotmal"],
    query: "Yavatmal, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-chandrapur-chandrapur",
    label: "Chandrapur",
    district: "Chandrapur",
    aliases: ["Chandrapur"],
    query: "Chandrapur, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-buldhana-buldhana",
    label: "Buldhana",
    district: "Buldhana",
    aliases: ["Buldhana", "Buldana"],
    query: "Buldhana, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-washim-washim",
    label: "Washim",
    district: "Washim",
    aliases: ["Washim"],
    query: "Washim, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-parbhani-parbhani",
    label: "Parbhani",
    district: "Parbhani",
    aliases: ["Parbhani"],
    query: "Parbhani, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-jalna-jalna",
    label: "Jalna",
    district: "Jalna",
    aliases: ["Jalna", "Jalana"],
    query: "Jalna, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-beed-beed",
    label: "Beed",
    district: "Beed",
    aliases: ["Beed", "Bid"],
    query: "Beed, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-dharashiv-dharashiv",
    label: "Dharashiv",
    district: "Dharashiv",
    aliases: ["Dharashiv", "Osmanabad"],
    query: "Dharashiv, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-nandurbar-nandurbar",
    label: "Nandurbar",
    district: "Nandurbar",
    aliases: ["Nandurbar"],
    query: "Nandurbar, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-gondiya-gondia",
    label: "Gondia",
    district: "Gondiya",
    aliases: ["Gondia", "Gondiya"],
    query: "Gondia, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-bhandara-bhandara",
    label: "Bhandara",
    district: "Bhandara",
    aliases: ["Bhandara"],
    query: "Bhandara, Maharashtra, India",
  },
  {
    id: "loc-maharashtra-gadchiroli-gadchiroli",
    label: "Gadchiroli",
    district: "Gadchiroli",
    aliases: ["Gadchiroli"],
    query: "Gadchiroli, Maharashtra, India",
  },
];

const NominatimAddressSchema = z.record(z.string(), z.string());

const NominatimResultSchema = z.object({
  place_id: z.int().positive(),
  osm_type: z.enum(["node", "way", "relation"]),
  osm_id: z.int().positive(),
  lat: z.string(),
  lon: z.string(),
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

async function readCache(): Promise<GeocodeCache> {
  try {
    const raw = await readFile(CACHE_PATH, "utf8");
    return z.record(z.string(), CacheEntrySchema).parse(JSON.parse(raw));
  } catch {
    return {};
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function geocode(query: string): Promise<NominatimResult[]> {
  const url = new URL(NOMINATIM_ENDPOINT);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "5");
  url.searchParams.set("addressdetails", "1");

  const response = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Referer: REFERER },
  });
  if (!response.ok) {
    throw new Error(`Nominatim returned ${response.status}`);
  }
  const payload: unknown = await response.json();
  return z.array(NominatimResultSchema).parse(payload);
}

/**
 * Accepts a Nominatim result only when it is unambiguously in the expected
 * Maharashtra district. Anything else is rejected rather than guessed.
 */
function normalizeDistrict(value: string): string {
  return value
    .toLowerCase()
    .replace(/\b(district|taluka|subdistrict|sub-district)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function acceptResult(
  spec: LocalitySpec,
  results: NominatimResult[],
): NominatimResult | undefined {
  const expected = [spec.district, ...(spec.districtAliases ?? [])].map(
    normalizeDistrict,
  );

  return results.find((result) => {
    const address = result.address ?? {};
    if (address.country_code !== "in") return false;
    if (address.state !== "Maharashtra") return false;

    // The district must be confirmed by at least one address field. Nominatim
    // reports it as state_district, county, or city depending on the place.
    const candidates = [address.state_district, address.county, address.city]
      .filter((value): value is string => value !== undefined)
      .map(normalizeDistrict)
      .filter((value) => value.length > 0);

    if (!candidates.some((candidate) => expected.includes(candidate))) {
      return false;
    }
    return (ORIGIN_PLACE_TYPES as readonly string[]).includes(result.type);
  });
}

async function main(): Promise<void> {
  const cache = await readCache();
  const locations: OriginLocation[] = [];
  const rejected: string[] = [];

  for (const spec of LOCALITIES) {
    let entry = cache[spec.query];

    if (entry === undefined) {
      try {
        const results = await geocode(spec.query);
        entry = { fetchedAt: new Date().toISOString(), results };
      } catch (error) {
        entry = {
          fetchedAt: new Date().toISOString(),
          error: error instanceof Error ? error.message : String(error),
        };
      }
      cache[spec.query] = entry;
      await sleep(REQUEST_INTERVAL_MS);
    }

    if ("error" in entry) {
      rejected.push(`${spec.label}: ${entry.error}`);
      continue;
    }

    const accepted = acceptResult(spec, entry.results);
    if (accepted === undefined) {
      rejected.push(`${spec.label}: no defensible Maharashtra place match`);
      continue;
    }

    locations.push({
      id: spec.id,
      label: spec.label,
      aliases: spec.aliases,
      district: spec.district,
      state: "Maharashtra",
      latitude: Number(accepted.lat),
      longitude: Number(accepted.lon),
      source: "openstreetmap_nominatim",
      sourceUrl: `https://www.openstreetmap.org/${accepted.osm_type}/${accepted.osm_id}`,
      capturedAt: entry.fetchedAt,
      geocodingQuery: spec.query,
      displayName: accepted.display_name,
      osmType: accepted.osm_type,
      osmId: accepted.osm_id,
      placeType: accepted.type as (typeof ORIGIN_PLACE_TYPES)[number],
      coordinatePrecision:
        accepted.type === "administrative"
          ? "administrative_centroid"
          : "place_centroid",
    });
  }

  const registry: OriginLocationRegistry = {
    schemaVersion: ORIGIN_LOCATION_SCHEMA_VERSION,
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
      note: "One-time geocoding of reviewed Maharashtra localities. Coordinates are cached and committed; the application performs no runtime geocoding. These coordinates locate a seller's geographic origin and are never used as market price evidence.",
    },
    locations,
  };

  parseOriginLocationRegistry(registry);
  await writeFile(OUTPUT_PATH, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
  await writeFile(CACHE_PATH, `${JSON.stringify(cache, null, 2)}\n`, "utf8");

  console.log(`origin locations written: ${locations.length}`);
  if (rejected.length > 0) {
    console.log(`rejected (${rejected.length}):`);
    for (const line of rejected) {
      console.log(`  ${line}`);
    }
  }
}

await main();
