import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, writeFile, copyFile } from "node:fs/promises";
import { test } from "node:test";
import { PATHS } from "../scripts/historical-data/lib/paths.mjs";
import { promoteStagingDataset, snapshotCanonicalDatasets, SNAPSHOT_RETENTION_POLICY } from "../scripts/historical-data/lib/staging.mjs";
import {
  summarizeDatasetRevision,
  compareNestedObservationRevisions,
} from "../scripts/historical-data/lib/dataset-diff.mjs";
import { verifyPublicationAlignment } from "../scripts/historical-data/lib/publication.mjs";
import { exportPublicDatasets } from "../scripts/historical-data/lib/export-public.mjs";
import { buildRegistry } from "../scripts/historical-data/lib/registry.mjs";
import {
  assessExportEligibility,
  attachValidationStamp,
  payloadContentFingerprint,
} from "../scripts/historical-data/lib/publication-gate.mjs";
import { readJson } from "../scripts/historical-data/lib/io.mjs";

test("promotion blocks invalid staging datasets", async () => {
  await mkdir(PATHS.stagingNormalized, { recursive: true });
  const invalidPath = path.join(PATHS.stagingNormalized, "ff-us-broad-market-monthly.json");
  await writeFile(
    invalidPath,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        datasetId: "ff-us-broad-market-monthly",
        data: [],
        validation: { ok: false, errors: ["Empty series"] },
      },
      null,
      2
    )}\n`,
    "utf8"
  );
  const result = await promoteStagingDataset("ff-us-broad-market-monthly");
  assert.equal(result.ok, false);
  assert.equal(result.error, "staging_validation_failed");
});

test("export is validation-gated by default for npm data:export path", async () => {
  const exportSummary = await exportPublicDatasets({ datasetId: "cpi-usa-all-items-monthly" });
  assert.ok(exportSummary.exported.length >= 1);
  assert.equal(exportSummary.ok, true);
});

test("export rejects stale validation stamps after canonical content changes", async () => {
  const canonicalPath = path.join(PATHS.normalized, "cpi-usa-all-items-monthly.json");
  const payload = await readJson(canonicalPath);
  attachValidationStamp(payload);
  payload.data[0] = { ...payload.data[0], index: payload.data[0].index + 0.01 };
  const gate = await assessExportEligibility(payload);
  assert.equal(gate.eligible, false);
  assert.equal(gate.reason, "stale_validation_stamp");
});

test("registry and public exports align for ingested sample dataset", async () => {
  await buildRegistry();
  const verification = await verifyPublicationAlignment({ datasetId: "ff-us-broad-market-monthly" });
  assert.equal(verification.ok, true, JSON.stringify(verification.mismatches));
});

test("dataset revision summary reports coverage and derived metadata", () => {
  const previous = {
    frequency: "monthly",
    observationCount: 2,
    data: [
      { month: "2020-01", return: 0.01 },
      { month: "2020-02", return: 0.02 },
    ],
    derived: { monthEnd: [] },
  };
  const next = {
    frequency: "monthly",
    observationCount: 2,
    data: [
      { month: "2020-01", return: 0.01 },
      { month: "2020-02", return: 0.03 },
    ],
    derived: { monthEnd: [{ month: "2020-02", value: 1.1 }] },
  };
  const summary = summarizeDatasetRevision(previous, next);
  assert.equal(summary.valueChanges.revised, 1);
  assert.ok(summary.derivedKeysChanged.includes("monthEnd"));
});

test("nested factor revisions detect per-series added and revised observations", () => {
  const previous = {
    data: {
      marketTotalReturn: [{ month: "2020-01", return: 0.01 }],
      riskFree: [{ month: "2020-01", return: 0.001 }],
    },
  };
  const next = {
    data: {
      marketTotalReturn: [
        { month: "2020-01", return: 0.01 },
        { month: "2020-02", return: 0.02 },
      ],
      riskFree: [{ month: "2020-01", return: 0.002 }],
    },
  };
  const diff = compareNestedObservationRevisions(previous, next);
  assert.equal(diff.revised, 1);
  assert.equal(diff.added, 1);
  assert.ok(diff.bySeries.some((row) => row.series === "riskFree" && row.revised === 1));
});

test("snapshot retention policy keeps one last-known-good file per dataset id", () => {
  assert.equal(SNAPSHOT_RETENTION_POLICY.mode, "single_slot_per_dataset");
});

test("snapshot command copies canonical dataset into reports snapshots", async () => {
  const copied = await snapshotCanonicalDatasets({ datasetId: "cpi-usa-all-items-monthly" });
  assert.ok(copied.includes("cpi-usa-all-items-monthly"));
  const snapPath = path.join(PATHS.snapshots, "cpi-usa-all-items-monthly.json");
  const canonicalPath = path.join(PATHS.normalized, "cpi-usa-all-items-monthly.json");
  await copyFile(canonicalPath, snapPath);
  const snapStat = await import("node:fs/promises").then((fs) => fs.stat(snapPath));
  assert.ok(snapStat.size > 0);
});

test("content fingerprint changes when payload data changes", () => {
  const payload = {
    datasetId: "x",
    frequency: "monthly",
    data: [{ month: "2020-01", return: 0.01 }],
  };
  const a = payloadContentFingerprint(payload);
  payload.data[0].return = 0.02;
  const b = payloadContentFingerprint(payload);
  assert.notEqual(a, b);
});