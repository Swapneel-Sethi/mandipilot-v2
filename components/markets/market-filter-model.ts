import { z } from "zod";
import marketLocationsJson from "../../data/market-locations.json" with {
  type: "json",
};
import { parseMarketLocationRegistry } from "../../lib/geo/market-locations.ts";
import {
  MarketRepositoryError,
  marketRepository,
} from "../../lib/market/repository.ts";
import {
  MAX_ROUTE_QUANTITY_KG,
  MAX_STORAGE_DAYS,
} from "../../lib/economics/route.ts";
import {
  OVERVIEW_DEFAULT_COMMODITY_ID,
  OVERVIEW_DEFAULT_ORIGIN_ID,
  OVERVIEW_DEFAULT_QUANTITY_KG,
} from "../overview/overview-data.ts";

/**
 * Markets exploration filter model.
 *
 * URL search parameters are the canonical filter state. Every value is
 * resolved to a canonical repository identifier here; display labels are never
 * authoritative. This module holds no JSX and no client-only API so the server
 * page and the client controls share exactly one definition.
 */

/** Filters that narrow what the user is looking at. */
export const EXPLORATION_FILTER_KEYS = [
  "commodity",
  "market",
  "state",
  "district",
  "date",
  "grade",
] as const;

/** Filters that define the decision basis for a later comparison. */
export const DECISION_FILTER_KEYS = [
  "origin",
  "qty",
  "hold",
  "price",
] as const;

export const MARKET_FILTER_PARAM_KEYS = [
  ...EXPLORATION_FILTER_KEYS,
  ...DECISION_FILTER_KEYS,
  "search",
] as const;

const canonicalId = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value.trim() === value, {
    error: "Must not have leading or trailing whitespace",
  });

const label = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value.trim().length > 0, {
    error: "Must contain visible text",
  });

export const MarketFilterStateSchema = z.strictObject({
  /** Exploration: which commodity the user is examining. */
  commodityId: canonicalId.optional(),
  /** Exploration: state scope for market lists. */
  state: label.optional(),
  /** Exploration: district scope, narrowed by state. */
  district: label.optional(),
  /** Exploration: observation date, limited to snapshot dates. */
  date: z.iso.date().optional(),
  /** Exploration: required when a market+commodity pair has several grades. */
  grade: label.optional(),
  /** Exploration: restricts the table to one market's observations. */
  marketId: canonicalId.optional(),
  /** Decision context: origin market for a later route comparison. */
  originMarketId: canonicalId.optional(),
  /** Decision context: validated integer kilograms. */
  quantityKg: z
    .int()
    .positive()
    .max(MAX_ROUTE_QUANTITY_KG)
    .optional(),
  /** Decision context: validated integer hold days, zero means unrequested. */
  holdDays: z.int().nonnegative().max(MAX_STORAGE_DAYS).optional(),
  /** Decision context: observed snapshot price field. */
  priceField: z.enum(["modal", "min", "max"]).optional(),
});

export type MarketFilterState = z.infer<typeof MarketFilterStateSchema>;
export type ParsedMarketFilterState = z.infer<typeof MarketFilterStateSchema>;

/**
 * Defaults come from the validated Overview decision context, so the Markets
 * page and the Overview agree without either embedding a hardcoded value.
 */
export const DEFAULT_MARKET_FILTER_STATE = {
  commodityId: OVERVIEW_DEFAULT_COMMODITY_ID,
  originMarketId: OVERVIEW_DEFAULT_ORIGIN_ID,
  quantityKg: OVERVIEW_DEFAULT_QUANTITY_KG,
  holdDays: 0,
  priceField: "modal",
} as const satisfies Partial<MarketFilterState>;

/** Maximum option rows serialized per control, so props stay bounded. */
const MAX_COMMODITY_OPTIONS = 250;
const MAX_MARKET_OPTIONS = 300;

export const MarketFilterOptionSchema = z.strictObject({
  value: z.string().min(1),
  label: z.string().min(1),
  meta: z.string().min(1).optional(),
  disabled: z.boolean().optional(),
});

export type MarketFilterOption = z.infer<typeof MarketFilterOptionSchema>;

export const UnresolvedFilterIdSchema = z.strictObject({
  field: z.enum(["commodityId", "originMarketId", "district", "grade"]),
  id: z.string().min(1),
  message: z.string().min(1),
});

export type UnresolvedFilterId = z.infer<typeof UnresolvedFilterIdSchema>;

export const MarketFilterOptionsSchema = z.strictObject({
  commodities: z.array(MarketFilterOptionSchema),
  commoditiesTotal: z.int().nonnegative(),
  commoditiesTruncated: z.boolean(),
  originMarkets: z.array(MarketFilterOptionSchema),
  originMarketsTotal: z.int().nonnegative(),
  originMarketsTruncated: z.boolean(),
  originHasValidatedCoordinates: z.boolean().nullable(),
  states: z.array(MarketFilterOptionSchema),
  districts: z.array(MarketFilterOptionSchema),
  dates: z.array(MarketFilterOptionSchema),
  grades: z.array(MarketFilterOptionSchema),
  gradeSelectionRequired: z.boolean(),
  originDistrictHint: z.string().min(1).nullable(),
  /** Ids present in the URL that do not resolve against the repository. */
  unresolvedIds: z.array(UnresolvedFilterIdSchema),
});

export type MarketFilterOptions = z.infer<typeof MarketFilterOptionsSchema>;

export type ParsedMarketFilterSearchParams = {
  state: ParsedMarketFilterState;
  /** Recognised but not part of the decision state. */
  search: string | null;
  /** Parameters the model does not accept. Never silently dropped. */
  unknownParameters: string[];
  /** Issues for parameters that were present but invalid. */
  issues: Array<{ parameter: string; code: string; message: string }>;
};

function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

const PARAM_TO_FIELD: Record<string, string> = {
  commodity: "commodityId",
  market: "marketId",
  origin: "originMarketId",
  qty: "quantityKg",
  hold: "holdDays",
  price: "priceField",
  grade: "grade",
  state: "state",
  district: "district",
  date: "date",
};

/**
 * URL-level shape: identical to the filter state, but numeric values arrive as
 * strings. Only plain digit runs are accepted, so exotic notations such as
 * `1e3` or `0x10` are rejected rather than silently reinterpreted.
 */
const digitRun = z
  .string()
  .regex(/^\d+$/, { error: "Must be an unsigned integer" });

const MarketFilterUrlSchema = z.strictObject({
  commodityId: canonicalId.optional(),
  marketId: canonicalId.optional(),
  state: label.optional(),
  district: label.optional(),
  date: z.iso.date().optional(),
  grade: label.optional(),
  originMarketId: canonicalId.optional(),
  quantityKg: digitRun.optional(),
  holdDays: digitRun.optional(),
  priceField: z.enum(["modal", "min", "max"]).optional(),
});

/**
 * Reads raw URL search parameters into validated filter state.
 *
 * Unknown parameters are reported rather than ignored, and an invalid value is
 * reported rather than replaced by a default: no silent substitution.
 */
export function parseMarketFilterSearchParams(
  raw: Record<string, string | string[] | undefined>,
): ParsedMarketFilterSearchParams {
  const search = typeof raw.search === "string" ? raw.search : null;

  const explicit: Record<string, unknown> = {};
  const issues: Array<{ parameter: string; code: string; message: string }> = [];
  const unknownParameters: string[] = [];

  for (const [parameter, value] of Object.entries(raw)) {
    if (!(MARKET_FILTER_PARAM_KEYS as readonly string[]).includes(parameter)) {
      unknownParameters.push(parameter);
      continue;
    }
    if (parameter === "search") {
      continue;
    }
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      issues.push({
        parameter,
        code: "duplicate_parameter",
        message: `${parameter} must appear once`,
      });
      continue;
    }
    if (value === "") {
      issues.push({
        parameter,
        code: "empty_parameter",
        message: `${parameter} must not be empty`,
      });
      continue;
    }
    explicit[PARAM_TO_FIELD[parameter] ?? parameter] = value;
  }

  const urlParsed = MarketFilterUrlSchema.safeParse(explicit);
  if (!urlParsed.success) {
    return {
      state: {},
      search,
      unknownParameters,
      issues: [
        ...issues,
        ...urlParsed.error.issues.map((issue) => ({
          parameter:
            Object.keys(PARAM_TO_FIELD).find(
              (key) => PARAM_TO_FIELD[key] === String(issue.path[0] ?? ""),
            ) ?? String(issue.path[0] ?? ""),
          code: "invalid_value",
          message: issue.message,
        })),
      ],
    };
  }

  // Coerce the validated digit runs before the strict state schema runs.
  const coerced = {
    ...urlParsed.data,
    ...(urlParsed.data.quantityKg === undefined
      ? {}
      : { quantityKg: Number(urlParsed.data.quantityKg) }),
    ...(urlParsed.data.holdDays === undefined
      ? {}
      : { holdDays: Number(urlParsed.data.holdDays) }),
  };

  const parsed = MarketFilterStateSchema.safeParse(coerced);
  if (!parsed.success) {
    return {
      state: {},
      search,
      unknownParameters,
      issues: [
        ...issues,
        ...parsed.error.issues.map((issue) => ({
          parameter:
            Object.keys(PARAM_TO_FIELD).find(
              (key) => PARAM_TO_FIELD[key] === String(issue.path[0] ?? ""),
            ) ?? String(issue.path[0] ?? ""),
          code: "invalid_value",
          message: issue.message,
        })),
      ],
    };
  }

  return {
    state: parsed.data,
    search,
    unknownParameters,
    issues,
  };
}

/** Builds the canonical query string for a filter state. */
export function buildMarketFilterSearchParams(state: MarketFilterState): string {
  const params = new URLSearchParams();
  const set = (parameter: string, value: string | number | undefined) => {
    if (value === undefined || value === "") {
      return;
    }
    params.set(parameter, String(value));
  };

  set("commodity", state.commodityId);
  set("market", state.marketId);
  set("origin", state.originMarketId);
  set("qty", state.quantityKg);
  set("hold", state.holdDays);
  set("price", state.priceField);
  set("grade", state.grade);
  set("state", state.state);
  set("district", state.district);
  set("date", state.date);

  return params.toString();
}

function option(market: { id: string; name: string; district: string; state: string }): MarketFilterOption {
  return {
    value: market.id,
    label: market.name,
    meta: `${market.district} · ${market.state}`,
  };
}

/**
 * Loads the serializable option sets for a filter state, all through the
 * validated repository. Lists are narrowed by the current scope so the payload
 * stays bounded, and any truncation is reported rather than hidden.
 */
export function loadMarketFilterOptions(
  state: MarketFilterState,
): MarketFilterOptions {
  const allMarkets = marketRepository.listMarkets();

  const states = [...new Set(allMarkets.map((market) => market.state))]
    .sort(compareText)
    .map((value) => ({ value, label: value }));

  const districts =
    state.state === undefined
      ? []
      : [
          ...new Set(
            allMarkets
              .filter((market) => market.state === state.state)
              .map((market) => market.district),
          ),
        ]
          .sort(compareText)
          .map((value) => ({ value, label: value }));

  // Market scope: an explicit state and district always win. Only when the user
  // has chosen no state does the origin market's own district narrow the view,
  // so the default view stays meaningful without silently capping it.
  const originMarket =
    state.originMarketId === undefined
      ? undefined
      : allMarkets.find((market) => market.id === state.originMarketId);
  const scopeState = state.state ?? originMarket?.state;
  const scopeDistrict =
    state.district ??
    (state.state === undefined ? originMarket?.district : undefined);

  const scopedMarkets = allMarkets.filter(
    (market) =>
      (scopeState === undefined || market.state === scopeState) &&
      (scopeDistrict === undefined || market.district === scopeDistrict),
  );
  const originMarketsTotal = scopedMarkets.length;
  const originMarkets = scopedMarkets
    .slice()
    .sort(
      (left, right) =>
        compareText(left.name, right.name) || compareText(left.id, right.id),
    )
    .slice(0, MAX_MARKET_OPTIONS)
    .map(option);

  const inScopeMarketIds = new Set(scopedMarkets.map((market) => market.id));
  const observations = marketRepository.getPriceObservations();

  const commodityIds = new Set<string>();
  for (const observation of observations) {
    if (!inScopeMarketIds.has(observation.marketId)) {
      continue;
    }
    if (state.commodityId !== undefined && observation.commodityId !== state.commodityId) {
      // Keep the selected commodity reachable even if it leaves the scope.
      if (!inScopeMarketIds.has(observation.marketId)) {
        continue;
      }
    }
    commodityIds.add(observation.commodityId);
  }
  // A selected commodity that no longer resolves is reported below, not added to
  // the option list and never silently replaced.
  const commodityRegistry = new Map(
    marketRepository.listCommodities().map((item) => [item.id, item]),
  );
  if (
    state.commodityId !== undefined &&
    commodityRegistry.has(state.commodityId)
  ) {
    commodityIds.add(state.commodityId);
  }

  const commodityOptions = [...commodityIds]
    .sort(compareText)
    .map((id) => commodityRegistry.get(id))
    .filter((commodity) => commodity !== undefined)
    .map((commodity) => ({
      value: commodity.id,
      label: commodity.name,
      meta: commodity.variety ?? commodity.unit,
    }))
    .sort(
      (left, right) =>
        compareText(left.label, right.label) || compareText(left.value, right.value),
    );
  const commoditiesTotal = commodityOptions.length;
  const commodities = commodityOptions.slice(0, MAX_COMMODITY_OPTIONS);

  const dates = [...new Set(observations.map((observation) => observation.date))]
    .sort()
    .reverse()
    .map((value) => ({ value, label: value }));

  const grades: MarketFilterOption[] = [];
  let gradeSelectionRequired = false;
  if (originMarket !== undefined && state.commodityId !== undefined) {
    // An origin with no observation for the commodity has no grades at all,
    // which the repository reports as PRICE_NOT_FOUND.
    let pairGrades: string[] = [];
    try {
      pairGrades = marketRepository
        .getGradesForMarketCommodity(originMarket.id, state.commodityId)
        .sort(compareText);
    } catch {
      pairGrades = [];
    }
    gradeSelectionRequired = pairGrades.length > 1;
    grades.push(...pairGrades.map((value) => ({ value, label: value })));
  }

  const originHasValidatedCoordinates =
    originMarket === undefined
      ? null
      : marketLocationsInclude(originMarket.id);

  // Ids that resolve to nothing are reported, never silently substituted.
  const unresolvedIds: UnresolvedFilterId[] = [];
  if (
    state.commodityId !== undefined &&
    !commodityOptions.some((option) => option.value === state.commodityId)
  ) {
    unresolvedIds.push({
      field: "commodityId",
      id: state.commodityId,
      message: "Commodity id does not resolve in the current scope",
    });
  }
  if (
    state.originMarketId !== undefined &&
    originMarket === undefined
  ) {
    unresolvedIds.push({
      field: "originMarketId",
      id: state.originMarketId,
      message: "Origin market id does not resolve in the current scope",
    });
  }
  if (
    state.district !== undefined &&
    !districts.some((district) => district.value === state.district)
  ) {
    unresolvedIds.push({
      field: "district",
      id: state.district,
      message: "District is not available in the selected state",
    });
  }
  if (
    state.grade !== undefined &&
    grades.length > 0 &&
    !grades.some((grade) => grade.value === state.grade)
  ) {
    unresolvedIds.push({
      field: "grade",
      id: state.grade,
      message: "Grade is not observed for the selected market and commodity",
    });
  }

  return {
    commodities,
    commoditiesTotal,
    commoditiesTruncated: commoditiesTotal > commodities.length,
    originMarkets,
    originMarketsTotal,
    originMarketsTruncated: originMarketsTotal > originMarkets.length,
    originHasValidatedCoordinates,
    states,
    districts,
    dates,
    grades,
    gradeSelectionRequired,
    originDistrictHint:
      scopeState === undefined && scopeDistrict === undefined
        ? null
        : [scopeDistrict, scopeState].filter(Boolean).join(" · "),
    unresolvedIds,
  };
}

let locationIdCache: Set<string> | null = null;

/** Whether a market has a validated coordinate record. */
function marketLocationsInclude(marketId: string): boolean {
  if (locationIdCache === null) {
    const registry = parseMarketLocationRegistry(marketLocationsJson);
    locationIdCache = new Set(
      registry.locations.map((location) => location.marketId),
    );
  }
  return locationIdCache.has(marketId);
}

// ---------------------------------------------------------------------------
// Market result rows and compare requests
// ---------------------------------------------------------------------------

/** Visible rows per table page. Reported, never a silent truncation. */
export const MARKET_TABLE_PAGE_SIZE = 25;

export const MARKET_SORT_FIELDS = [
  "marketName",
  "district",
  "state",
  "grade",
  "observationDate",
  "modalPricePaisePerQtl",
  "minPricePaisePerQtl",
  "maxPricePaisePerQtl",
] as const;

export type MarketSortField = (typeof MARKET_SORT_FIELDS)[number];

export const MarketObservationRowSchema = z.strictObject({
  /** Canonical observation identity, tied to the selection. */
  observationId: z.string().min(1),
  marketId: z.string().min(1),
  marketName: z.string().min(1),
  district: z.string().min(1),
  state: z.string().min(1),
  commodityId: z.string().min(1),
  commodityName: z.string().min(1),
  commodityVariety: z.string().min(1).nullable(),
  grade: z.string().min(1),
  observationDate: z.iso.date(),
  minPaisePerQtl: z.int().positive(),
  modalPaisePerQtl: z.int().positive(),
  maxPaisePerQtl: z.int().positive(),
  sourceId: z.string().min(1),
  /** Whether the market has validated coordinates, so route work is possible. */
  hasValidatedCoordinates: z.boolean(),
});

export type MarketObservationRow = z.infer<
  typeof MarketObservationRowSchema
>;

export type MarketObservationResult = {
  status: "available" | "empty" | "unavailable";
  reason: string | null;
  rows: MarketObservationRow[];
  rowsTotal: number;
  rowsReturned: number;
  truncated: boolean;
};

/** Deterministic default order: market, then grade, then observation id. */
export const DEFAULT_MARKET_SORT: {
  field: MarketSortField;
  direction: "asc" | "desc";
} = { field: "marketName", direction: "asc" };

const COMPARE_MIN_DESTINATIONS = 2;
const COMPARE_MAX_DESTINATIONS = 4;

/** Canonical identity of one selectable observation. */
export const CompareSelectionSchema = z.strictObject({
  observationId: z.string().min(1),
  marketId: z.string().min(1),
  marketName: z.string().min(1),
  district: z.string().min(1),
  state: z.string().min(1),
  commodityId: z.string().min(1),
  commodityName: z.string().min(1),
  commodityVariety: z.string().min(1).nullable(),
  grade: z.string().min(1),
  observationDate: z.iso.date(),
  sourceId: z.string().min(1),
  /** Destination eligibility: the market must have validated coordinates. */
  hasValidatedCoordinates: z.boolean(),
});

export type CompareSelection = z.infer<typeof CompareSelectionSchema>;

export const CompareSelectionResultSchema = z.strictObject({
  status: z.enum([
    "ready",
    "too_few",
    "too_many",
    "ambiguous_grade",
    "ineligible_market",
  ]),
  reason: z.string().nullable(),
  selections: z.array(CompareSelectionSchema),
  originMarketId: z.string().min(1).nullable(),
  commodityId: z.string().min(1).nullable(),
  destinationMarketIds: z.array(z.string().min(1)),
  ambiguousGrades: z.record(z.string(), z.array(z.string())),
  /** One canonical grade that represents every selected observation. */
  resolvedGrade: z.string().min(1).nullable(),
  /** Destination ids rejected for missing validated coordinates. */
  ineligibleMarketIds: z.array(z.string().min(1)),
});

export type CompareSelectionResult = z.infer<
  typeof CompareSelectionResultSchema
>;


const UNAVAILABLE_OBSERVATIONS: MarketObservationResult = {
  status: "unavailable",
  reason: "Validated snapshot could not be read",
  rows: [],
  rowsTotal: 0,
  rowsReturned: 0,
  truncated: false,
};

/**
 * Observations for the current filter state, read through the repository.
 *
 * Every field is copied from the validated observation. Nothing is averaged,
 * interpolated, merged across grades, or synthesised.
 */
export function loadMarketObservations(
  state: MarketFilterState,
): MarketObservationResult {
  let observations;
  try {
    observations = marketRepository.getPriceObservations({
      commodityId: state.commodityId,
      grade: state.grade,
      date: state.date,
    });
  } catch (error) {
    // A filter that matches nothing is an honest empty result; only a genuine
    // repository failure is reported as unavailable.
    if (
      error instanceof MarketRepositoryError &&
      error.code === "PRICE_NOT_FOUND"
    ) {
      return emptyObservations();
    }
    return { ...UNAVAILABLE_OBSERVATIONS };
  }

  if (observations.length === 0) {
    return emptyObservations();
  }

  // State and district are not part of the repository's price filter, so they
  // narrow on registry fields after the validated read. No value is invented.
  const stateMarketIds =
    state.state === undefined && state.district === undefined
      ? null
      : new Set(
          marketRepository
            .listMarkets()
            .filter(
              (market) =>
                (state.state === undefined || market.state === state.state) &&
                (state.district === undefined ||
                  market.district === state.district),
            )
            .map((market) => market.id),
        );

  const scopeMatched =
    stateMarketIds === null
      ? observations
      : observations.filter((observation) =>
          stateMarketIds.has(observation.marketId),
        );

  // An explicit market filter narrows the table to that market. The origin
  // market is decision context, so it never narrows what the table shows.
  const inScope =
    state.marketId === undefined
      ? scopeMatched
      : scopeMatched.filter(
          (observation) => observation.marketId === state.marketId,
        );

  if (inScope.length === 0) {
    return emptyObservations();
  }

  const rows: MarketObservationRow[] = inScope.map((observation) => ({
    observationId: observation.id,
    marketId: observation.marketId,
    marketName: observation.market.name,
    district: observation.market.district,
    state: observation.market.state,
    commodityId: observation.commodityId,
    commodityName: observation.commodity.name,
    commodityVariety: observation.commodity.variety ?? null,
    grade: observation.grade,
    observationDate: observation.date,
    minPaisePerQtl: observation.minPaisePerQtl,
    modalPaisePerQtl: observation.modalPaisePerQtl,
    maxPaisePerQtl: observation.maxPaisePerQtl,
    sourceId: observation.sourceId,
    hasValidatedCoordinates: marketLocationsInclude(observation.marketId),
  }));

  return {
    status: "available",
    reason: null,
    rows,
    rowsTotal: rows.length,
    rowsReturned: rows.length,
    truncated: false,
  };
}

function emptyObservations(): MarketObservationResult {
  return {
    status: "empty",
    reason: "No validated observations match these filters",
    rows: [],
    rowsTotal: 0,
    rowsReturned: 0,
    truncated: false,
  };
}

/** Client-side sorting over validated rows only. */
export function sortMarketObservationRows(
  rows: readonly MarketObservationRow[],
  field: MarketSortField = DEFAULT_MARKET_SORT.field,
  direction: "asc" | "desc" = DEFAULT_MARKET_SORT.direction,
): MarketObservationRow[] {
  const factor = direction === "asc" ? 1 : -1;
  return [...rows].sort((left, right) => {
    const delta =
      field === "marketName"
        ? compareText(left.marketName, right.marketName)
        : field === "district"
          ? compareText(left.district, right.district)
          : field === "state"
            ? compareText(left.state, right.state)
            : field === "grade"
              ? compareText(left.grade, right.grade)
              : field === "observationDate"
                ? compareText(left.observationDate, right.observationDate)
                : field === "minPricePaisePerQtl"
                  ? left.minPaisePerQtl - right.minPaisePerQtl
                  : field === "maxPricePaisePerQtl"
                    ? left.maxPaisePerQtl - right.maxPaisePerQtl
                    : left.modalPaisePerQtl - right.modalPaisePerQtl;

    // The observation id is the final tie breaker, so ordering is total.
    return delta * factor !== 0
      ? delta * factor
      : compareText(left.observationId, right.observationId);
  });
}

export type CompareFailureReason =
  | "no_origin"
  | "no_commodity"
  | "invalid_quantity"
  | "too_few_destinations"
  | "too_many_destinations"
  | "ambiguous_grade"
  | "no_observations";

/**
 * Validates a selection and builds the canonical request body for the existing
 * compare API. Prices are never included: the API reads them from the validated
 * snapshot, so no client value can become authoritative.
 */
export function buildCompareSelection(
  selection: {
    originMarketId?: string;
    commodityId?: string;
    quantityKg?: number;
    holdDays?: number;
    priceField?: "modal" | "min" | "max";
    /** Explicit grade from the URL filter, when the caller set one. */
    filterGrade?: string;
  },
  rows: readonly CompareSelection[],
): CompareSelectionResult {
  // Copy to a mutable array so the schema's inferred type matches.
  const selections: CompareSelection[] = [...rows];
  const destinationMarketIds = [
    ...new Set(selections.map((row) => row.marketId)),
  ];

  const base = {
    selections,
    originMarketId: selection.originMarketId ?? null,
    commodityId: selection.commodityId ?? null,
    destinationMarketIds,
    ambiguousGrades: {},
    resolvedGrade: null,
    ineligibleMarketIds: [],
  };

  if (selections.length < COMPARE_MIN_DESTINATIONS) {
    return {
      ...base,
      status: "too_few",
      reason: `Select at least ${COMPARE_MIN_DESTINATIONS} destinations`,
    };
  }
  if (selections.length > COMPARE_MAX_DESTINATIONS) {
    return {
      ...base,
      status: "too_many",
      reason: `Select at most ${COMPARE_MAX_DESTINATIONS} destinations`,
    };
  }

  if (selection.originMarketId === undefined) {
    return {
      ...base,
      status: "too_few",
      reason: "An origin market is required",
    };
  }
  if (selection.commodityId === undefined) {
    return {
      ...base,
      status: "too_few",
      reason: "A commodity is required",
    };
  }
  if (
    selection.quantityKg === undefined ||
    !Number.isInteger(selection.quantityKg) ||
    selection.quantityKg <= 0
  ) {
    return {
      ...base,
      status: "too_few",
      reason: "A positive integer quantity is required",
    };
  }

  // 1. Destination eligibility: every selected market needs validated
  //    coordinates. A market with an observed price but no coordinate record
  //    stays visible for exploration yet is never comparable.
  const ineligibleMarketIds = [
    ...new Set(
      selections
        .filter((row) => row.hasValidatedCoordinates !== true)
        .map((row) => row.marketId),
    ),
  ];
  if (ineligibleMarketIds.length > 0) {
    return {
      ...base,
      status: "ineligible_market",
      reason: `Selected markets lack validated coordinates: ${ineligibleMarketIds.join(", ")}`,
      ineligibleMarketIds,
    };
  }

  // 2. One market, one grade. Two rows for one market can never be compared.
  const gradeCounts = new Map<string, Set<string>>();
  for (const row of selections) {
    if (!gradeCounts.has(row.marketId)) {
      gradeCounts.set(row.marketId, new Set());
    }
    gradeCounts.get(row.marketId)?.add(row.grade);
  }
  const ambiguousEntries = [...gradeCounts.entries()]
    .filter(([, grades]) => grades.size > 1)
    .map(
      ([marketId, grades]) =>
        [marketId, [...grades].sort(compareText)] as const,
    );
  if (ambiguousEntries.length > 0) {
    return {
      ...base,
      status: "ambiguous_grade",
      reason:
        "Select one grade per market: a market with several grades cannot be compared as one row",
      ambiguousGrades: Object.fromEntries(ambiguousEntries),
    };
  }

  // 3. Exactly one canonical grade must represent the whole selection.
  if (selection.filterGrade !== undefined) {
    // A. The URL filter pins the grade, so every selected row must match it.
    const mismatched = selections.filter(
      (row) => row.grade !== selection.filterGrade,
    );
    if (mismatched.length > 0) {
      return {
        ...base,
        status: "ambiguous_grade",
        reason:
          "Selected observations do not match the requested grade. Clear the selection or change the grade filter.",
      };
    }
  } else {
    // B. No filter grade: the selection itself must share one grade.
    const grades = new Set(selections.map((row) => row.grade));
    if (grades.size > 1) {
      return {
        ...base,
        status: "ambiguous_grade",
        reason: "Select one grade before comparing routes.",
      };
    }
  }

  // 4. Remaining decision-context agreement.
  const mismatchedContext = selections.find(
    (row) => row.commodityId !== selection.commodityId,
  );
  if (mismatchedContext !== undefined) {
    return {
      ...base,
      status: "too_few",
      reason: `Selection commodity ${mismatchedContext.commodityId} does not match the filter commodity ${selection.commodityId}`,
    };
  }

  const originSelected = selections.some(
    (row) => row.marketId === selection.originMarketId,
  );
  if (originSelected) {
    return {
      ...base,
      status: "too_few",
      reason: "The origin market cannot also be a destination",
    };
  }

  // Every selected observation must share one observation date, so the request
  // cannot silently span two snapshot days.
  const dates = new Set(selections.map((row) => row.observationDate));
  if (dates.size > 1) {
    return {
      ...base,
      status: "too_few",
      reason:
        "Selected observations span multiple dates. Compare one observation date at a time.",
    };
  }

  const resolvedGrade = selection.filterGrade ?? selections[0]?.grade ?? null;
  if (resolvedGrade === null || resolvedGrade.trim() === "") {
    return {
      ...base,
      status: "ambiguous_grade",
      reason: "Select one grade before comparing routes.",
    };
  }

  return {
    ...base,
    status: "ready",
    reason: null,
    resolvedGrade,
  };
}
export function buildCompareRequestBody(
  selection: {
    originMarketId: string;
    commodityId: string;
    quantityKg: number;
    holdDays?: number;
    priceField?: "modal" | "min" | "max";
    observationDate?: string;
    grade?: string;
  },
  rows: readonly CompareSelection[],
): {
  originMarketId: string;
  commodityId: string;
  quantityKg: number;
  quantityUnit: "kg";
  destinationMarketIds: string[];
  storageDays?: number;
  priceSelection?: { field: "modal" | "min" | "max"; date?: string; grade?: string };
} & { __observationIds: string[] } {
  return {
    originMarketId: selection.originMarketId,
    commodityId: selection.commodityId,
    quantityKg: selection.quantityKg,
    quantityUnit: "kg",
    destinationMarketIds: [...new Set(rows.map((row) => row.marketId))],
    ...(selection.holdDays === undefined || selection.holdDays === 0
      ? {}
      : { storageDays: selection.holdDays }),
    priceSelection: {
      field: selection.priceField ?? "modal",
      ...(selection.observationDate === undefined
        ? {}
        : { date: selection.observationDate }),
      ...(selection.grade === undefined ? {} : { grade: selection.grade }),
    },
    __observationIds: rows.map((row) => row.observationId),
  };
}


/** Convert validated rows into selectable identity rows. */
export function toCompareSelection(
  row: MarketObservationRow,
): CompareSelection {
  return CompareSelectionSchema.parse({
    observationId: row.observationId,
    marketId: row.marketId,
    marketName: row.marketName,
    district: row.district,
    state: row.state,
    commodityId: row.commodityId,
    commodityName: row.commodityName,
    commodityVariety: row.commodityVariety,
    grade: row.grade,
    observationDate: row.observationDate,
    sourceId: row.sourceId,
    hasValidatedCoordinates: row.hasValidatedCoordinates,
  });
}
