import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  AssumptionRegistrySchema,
  EVIDENCE_KINDS,
  assumptionRegistry,
  getAssumption,
} from "../lib/economics/assumptions.ts";

type RawAssumption = Record<string, unknown> & {
  id: string;
  value: number;
  unit: string;
  basis?: string;
  range?: { min: number; max: number };
  costBearer: string;
  farmerNetEffect: string;
  evidenceKind: string;
  defaultIncluded: boolean;
};

type RawRegistry = Record<string, unknown> & {
  assumptions: RawAssumption[];
};

function readRegistry(): RawRegistry {
  return JSON.parse(
    readFileSync(
      path.join(process.cwd(), "data", "assumptions.json"),
      "utf8",
    ),
  ) as RawRegistry;
}

function cloneRegistry(): RawRegistry {
  return structuredClone(readRegistry());
}

function findAssumption(
  registry: RawRegistry,
  id: string,
): RawAssumption {
  const assumption = registry.assumptions.find(
    (candidate) => candidate.id === id,
  );

  assert.ok(assumption, `Missing assumption: ${id}`);
  return assumption;
}

test("generated assumption registry is valid and fully sourced", () => {
  const result = AssumptionRegistrySchema.safeParse(readRegistry());

  assert.equal(result.success, true);
  if (!result.success) {
    return;
  }

  assert.equal(result.data.assumptions.length, 12);
  assert.ok(
    result.data.assumptions.every(
      (assumption) =>
        Number.isInteger(assumption.value) &&
        assumption.sourceUrl.startsWith("http") &&
        assumption.sourceTitle.length > 0 &&
        assumption.sourceNote.length > 0 &&
        assumption.limitations.length > 0 &&
        assumption.version.length > 0 &&
        assumption.effectiveDate.length > 0,
    ),
  );

  // Every declared evidence kind is valid, and the kinds actually used are
  // restricted to that set. The registry need not use every kind: no
  // assumption is currently the statutory amount itself.
  assert.ok(
    result.data.assumptions.every((assumption) =>
      (EVIDENCE_KINDS as readonly string[]).includes(assumption.evidenceKind),
    ),
  );
  const usedKinds = new Set(
    result.data.assumptions.map((assumption) => assumption.evidenceKind),
  );
  assert.deepEqual([...usedKinds].sort(), [
    "model_assumption",
    "official_benchmark",
    "official_market_schedule",
  ]);
  assert.equal(
    usedKinds.has("statutory"),
    false,
    "the applied supervision rate is a model rate, not the statutory amount",
  );
});

test("keeps buyer-borne Maharashtra fees out of farmer deductions", () => {
  const marketFee = assumptionRegistry.assumptions.find(
    (assumption) => assumption.id === "market-fee-maharashtra-apmc",
  );
  const supervision = assumptionRegistry.assumptions.find(
    (assumption) => assumption.id === "supervision-cost-maharashtra-apmc",
  );
  const commission = assumptionRegistry.assumptions.find(
    (assumption) => assumption.id === "commission-adati-maharashtra",
  );

  assert.ok(marketFee);
  assert.ok(supervision);
  assert.ok(commission);

  assert.equal(marketFee.costBearer, "buyer_trader");
  assert.equal(marketFee.farmerNetEffect, "no_deduction");
  assert.equal(marketFee.value, 100);

  assert.equal(supervision.costBearer, "buyer_trader");
  assert.equal(supervision.farmerNetEffect, "no_deduction");
  assert.equal(supervision.value, 5);

  assert.equal(commission.costBearer, "buyer_trader");
  assert.equal(commission.farmerNetEffect, "no_deduction");
});

// ---------------------------------------------------------------------------
// Supervision cost provenance: model rate versus statutory ceiling
// ---------------------------------------------------------------------------

test("supervision model rate is five basis points, not the statutory maximum", () => {
  const supervision = getAssumption("supervision-cost-maharashtra-apmc");

  // The model rate MandiPilot applies.
  assert.equal(supervision.value, 5);
  assert.equal(supervision.unit, "basis_points");
  assert.equal(supervision.basis, "sale_value");

  // The statutory ceiling is ten basis points, recorded separately.
  assert.equal(supervision.range?.max, 10);
  assert.match(supervision.range?.note ?? "", /ten paise per hundred rupees \(10 bps\)/);

  // The two figures must never be conflated.
  assert.notEqual(supervision.value, supervision.range?.max);
  assert.equal(supervision.value < supervision.range?.max, true);
});

test("supervision model rate does not exceed the statutory ceiling", () => {
  const supervision = getAssumption("supervision-cost-maharashtra-apmc");
  const range = supervision.range;
  assert.ok(range);

  assert.equal(supervision.value >= range.min, true);
  assert.equal(supervision.value <= range.max, true);
  assert.equal(supervision.value, 5);
  assert.equal(range.max, 10);
  assert.equal(range.min <= range.max, true);
});

test("supervision metadata never calls five basis points the statutory ceiling", () => {
  const supervision = getAssumption("supervision-cost-maharashtra-apmc");
  const haystack = [
    supervision.sourceNote,
    supervision.limitations,
    supervision.appliesTo,
    supervision.legalReference,
    supervision.range?.note ?? "",
    supervision.label,
  ]
    .join(" ")
    .toLowerCase();

  // Exact phrases that would equate five bps with the ceiling must not survive.
  for (const phrase of [
    "statutory ceiling is five",
    "statutory maximum is five",
    "maximum is five paise",
    "does not exceed five paise",
    "must not exceed five paise",
    "capped at five",
    "ceiling of five paise",
    "cap is five",
    "5 bps statutory maximum",
    "five bps statutory maximum",
  ]) {
    assert.equal(
      haystack.includes(phrase),
      false,
      `"${phrase}" must not describe 5 bps as the statutory ceiling`,
    );
  }

  // And the ceiling is positively stated as ten paise.
  assert.match(haystack, /ten paise per hundred rupees \(10 bps\)/);
});

test("supervision is buyer-borne and never deducted from seller net", () => {
  const supervision = getAssumption("supervision-cost-maharashtra-apmc");

  assert.equal(supervision.costBearer, "buyer_trader");
  assert.equal(supervision.farmerNetEffect, "no_deduction");
  assert.equal(
    supervision.defaultIncluded,
    true,
    "buyer-borne charges are still reported, just not deducted",
  );
});

test("supervision model rate is sourced from the official MSAMB FAQ", () => {
  const supervision = getAssumption("supervision-cost-maharashtra-apmc");

  // The direct source for the applied 5 bps rate is the official Maharashtra
  // Directorate of Agricultural Marketing FAQ.
  assert.equal(
    supervision.sourceUrl,
    "https://mahapanan.maharashtra.gov.in/1106/FAQ",
  );
  assert.match(
    supervision.sourceUrl,
    /^https:\/\/mahapanan\.maharashtra\.gov\.in\//,
  );
  assert.match(
    supervision.sourceTitle,
    /Directorate of Agricultural Marketing/,
  );
  assert.match(supervision.sourceNote ?? "", /question 34/);
  assert.match(supervision.sourceNote ?? "", /5 paise per INR 100/);
  assert.match(supervision.sourceNote ?? "", /purchaser/);
});

test("supervision model rate provenance is not the PRS amendment document", () => {
  const supervision = getAssumption("supervision-cost-maharashtra-apmc");

  // PRS documents the historical five-to-ten paise amendment, so it must not
  // be cited as the source proving the currently applied 5 bps rate.
  assert.equal(
    supervision.sourceUrl.includes("prsindia.org"),
    false,
    "the PRS amendment record must not source the applied 5 bps rate",
  );
  assert.match(
    supervision.sourceNote ?? "",
    /historical record of that change and is not the basis for the applied 5 bps rate/,
  );
});

test("supervision model rate is 5 bps and the statutory maximum is 10 bps", () => {
  const supervision = getAssumption("supervision-cost-maharashtra-apmc");

  assert.equal(supervision.value, 5);
  assert.equal(supervision.range?.max, 10);
  assert.equal(supervision.value < supervision.range?.max, true);
  assert.match(
    supervision.sourceNote ?? "",
    /ten paise per hundred rupees/,
  );
  assert.match(
    supervision.legalReference ?? "",
    /Act 27 of 2022/,
  );
});

test("supervision metadata never calls five basis points the statutory ceiling", () => {
  const supervision = getAssumption("supervision-cost-maharashtra-apmc");
  const haystack = [
    supervision.sourceNote,
    supervision.limitations,
    supervision.appliesTo,
    supervision.legalReference,
    supervision.range?.note ?? "",
    supervision.label,
  ]
    .join(" ")
    .toLowerCase();

  // Exact phrases that would equate five bps with the ceiling must not survive.
  for (const phrase of [
    "statutory ceiling is five",
    "statutory maximum is five",
    "maximum is five paise",
    "does not exceed five paise",
    "must not exceed five paise",
    "capped at five",
    "ceiling of five paise",
    "cap is five",
    "5 bps statutory maximum",
    "five bps statutory maximum",
  ]) {
    assert.equal(
      haystack.includes(phrase),
      false,
      `"${phrase}" must not describe 5 bps as the statutory ceiling`,
    );
  }

  // And the ceiling is positively stated as ten paise.
  assert.match(haystack, /ten paise per hundred rupees \(10 bps\)/);
});

test("supervision is a model assumption rather than a statutory figure", () => {
  const supervision = getAssumption("supervision-cost-maharashtra-apmc");

  assert.equal(
    supervision.evidenceKind,
    "model_assumption",
    "the applied 5 bps figure is a model rate, not the statutory amount",
  );
  assert.match(
    supervision.limitations,
    /not the statutory maximum/,
  );
  assert.match(
    supervision.limitations,
    /model rate/,
  );
});

test("rejects duplicate assumption ids", () => {
  const registry = cloneRegistry();
  registry.assumptions.push(structuredClone(registry.assumptions[0]));

  const result = AssumptionRegistrySchema.safeParse(registry);

  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(
      result.error.issues.some((issue) =>
        issue.message.startsWith("Duplicate assumption id"),
      ),
    );
  }
});

test("rejects buyer-borne costs marked as farmer deductions", () => {
  const registry = cloneRegistry();
  findAssumption(registry, "market-fee-maharashtra-apmc").farmerNetEffect =
    "deduct";

  const result = AssumptionRegistrySchema.safeParse(registry);

  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(
      result.error.issues.some(
        (issue) =>
          issue.path.join(".") === "farmerNetEffect" ||
          issue.message.startsWith("Buyer-borne costs"),
      ),
    );
  }
});

test("rejects non-integer money and percentage values above 100 percent", () => {
  const nonInteger = cloneRegistry();
  findAssumption(nonInteger, "loading-hamali-lasalgaon").value = 3.4;

  const nonIntegerResult = AssumptionRegistrySchema.safeParse(nonInteger);
  assert.equal(nonIntegerResult.success, false);

  const overHundred = cloneRegistry();
  findAssumption(overHundred, "market-fee-maharashtra-apmc").value = 10_001;

  const overHundredResult = AssumptionRegistrySchema.safeParse(overHundred);
  assert.equal(overHundredResult.success, false);
});

test("rejects percentage assumptions without a basis and values outside range", () => {
  const missingBasis = cloneRegistry();
  delete findAssumption(missingBasis, "commission-adati-maharashtra").basis;

  const missingBasisResult = AssumptionRegistrySchema.safeParse(missingBasis);
  assert.equal(missingBasisResult.success, false);

  const outsideRange = cloneRegistry();
  findAssumption(outsideRange, "commission-adati-maharashtra").value = 700;

  const outsideRangeResult = AssumptionRegistrySchema.safeParse(outsideRange);
  assert.equal(outsideRangeResult.success, false);
});

test("keeps optional storage and loss assumptions opt-in", () => {
  const optionalIds = [
    "storage-cost-configurable",
    "storage-shrinkage-rice-cag",
    "storage-shrinkage-wheat-cag",
    "post-harvest-loss-perishables",
  ];

  for (const id of optionalIds) {
    const assumption = assumptionRegistry.assumptions.find(
      (candidate) => candidate.id === id,
    );

    assert.ok(assumption, `Missing assumption: ${id}`);
    assert.equal(assumption.defaultIncluded, false);
  }
});
