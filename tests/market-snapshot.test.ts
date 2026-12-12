import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  MarketSnapshotSchema,
  SNAPSHOT_SCHEMA_VERSION,
} from "../lib/market/snapshot-schema.ts";

const OBSERVATION_DATE = "2026-12-11";

type TestObservation = {
  id: string;
  marketId: string;
  commodityId: string;
  date: string;
  grade?: string;
  minPaisePerQtl: number;
  modalPaisePerQtl: number;
  maxPaisePerQtl: number;
  sourceId: string;
};

function makeObservation(
  grade: string,
  id = `obs-${grade.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
): TestObservation {
  return {
    id,
    marketId: "mkt-test",
    commodityId: "cmd-onion-local",
    date: OBSERVATION_DATE,
    grade,
    minPaisePerQtl: 100_000,
    modalPaisePerQtl: 120_000,
    maxPaisePerQtl: 140_000,
    sourceId: "src-test",
  };
}

function buildSnapshot(observations: unknown[]): unknown {
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    metadata: {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      capturedAt: "2026-12-11T12:00:00Z",
      sha256: "a".repeat(64),
      rowCount: observations.length,
      marketCount: 1,
      commodityCount: 1,
    },
    markets: [
      {
        id: "mkt-test",
        name: "Test APMC",
        district: "Pune",
        state: "Maharashtra",
      },
    ],
    commodities: [
      {
        id: "cmd-onion-local",
        name: "Onion",
        variety: "Local",
        unit: "quintal",
      },
    ],
    priceObservations: observations,
    sources: [
      {
        id: "src-test",
        publisher: "Test Publisher",
        dataset: "Test Dataset",
        url: "https://example.com/resource",
        capturedAt: "2026-12-11T12:00:00Z",
        method: "official_api",
        hash: "b".repeat(64),
      },
    ],
  };
}

test("accepts multiple grade lots for one market, commodity, and date", () => {
  const result = MarketSnapshotSchema.safeParse(
    buildSnapshot([
      makeObservation("FAQ", "obs-faq"),
      makeObservation("Non-FAQ", "obs-non-faq"),
    ]),
  );

  assert.equal(result.success, true);
  if (result.success) {
    assert.deepEqual(
      result.data.priceObservations.map((observation) => observation.grade),
      ["FAQ", "Non-FAQ"],
    );
  }
});

test("rejects duplicate market, commodity, date, and grade observations", () => {
  const result = MarketSnapshotSchema.safeParse(
    buildSnapshot([
      makeObservation("FAQ", "obs-faq-1"),
      makeObservation("FAQ", "obs-faq-2"),
    ]),
  );

  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(
      result.error.issues.some((issue) =>
        issue.message.startsWith("Duplicate observation"),
      ),
    );
  }
});

test("rejects observations without a grade", () => {
  const withoutGrade: Record<string, unknown> = {
    ...makeObservation("FAQ"),
  };
  delete withoutGrade.grade;
  const result = MarketSnapshotSchema.safeParse(
    buildSnapshot([withoutGrade]),
  );

  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(
      result.error.issues.some(
        (issue) =>
          issue.path.join(".") === "priceObservations.0.grade" &&
          issue.code === "invalid_type",
      ),
    );
  }
});

test("generated snapshot preserves grades and unique observation keys", () => {
  const raw = readFileSync(
    path.join(process.cwd(), "data", "market-snapshot.json"),
    "utf8",
  );
  const result = MarketSnapshotSchema.safeParse(JSON.parse(raw));

  assert.equal(result.success, true);
  if (!result.success) {
    return;
  }

  const observations = result.data.priceObservations;
  assert.ok(observations.length > 0);
  assert.ok(observations.every((observation) => observation.grade.length > 0));

  const observationKeys = new Set(
    observations.map((observation) =>
      JSON.stringify([
        observation.marketId,
        observation.commodityId,
        observation.date,
        observation.grade,
      ]),
    ),
  );
  assert.equal(observationKeys.size, observations.length);

  const gradesByLot = new Map<string, Set<string>>();
  for (const observation of observations) {
    const lotKey = JSON.stringify([
      observation.marketId,
      observation.commodityId,
      observation.date,
    ]);
    const grades = gradesByLot.get(lotKey) ?? new Set<string>();
    grades.add(observation.grade);
    gradesByLot.set(lotKey, grades);
  }

  const multiGradeLots = [...gradesByLot.values()].filter(
    (grades) => grades.size > 1,
  );
  assert.ok(multiGradeLots.length > 0);
  assert.ok(
    multiGradeLots.some(
      (grades) => grades.has("FAQ") && grades.has("Non-FAQ"),
    ),
  );
});
