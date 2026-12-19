import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, copyFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CALCULATOR_EXPORT_DEFINITIONS } from "../scripts/historical-data/config/calculator-exports.mjs";
import {
  PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS,
  PMMS_WITHHELD_CANONICAL_PARENTS,
  PMMS_WITHHOLD_REASON,
  decideCalculatorExportDistribution,
  isCanonicalParentPubliclyDistributable,
  resetCommercialIndexCache,
} from "../scripts/historical-data/config/public-distribution-policy.mjs";
import { exportPublicDatasets } from "../scripts/historical-data/lib/export-public.mjs";
import {
  exportCalculatorDatasets,
  verifyCalculatorManifestAlignment,
} from "../scripts/historical-data/lib/export-calculator.mjs";
import { buildCalculatorExportPayload } from "../scripts/historical-data/lib/calculator-export-build.mjs";
import { writeJsonAtomic } from "../scripts/historical-data/lib/io.mjs";
import {
  createHistoricalFixtureRoot,
  destroyHistoricalFixtureRoot,
  repoRoot,
} from "./helpers/historical-data-fixture.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

function canonicalStub(definition) {
  return {
    schemaVersion: 1,
    exportKind: "calculator_facing",
    exportId: definition.id,
    parentCanonicalDatasetId: definition.parentDatasetId,
    parentContentFingerprint: "fixture-parent-fingerprint",
    nameEn: definition.nameEn || definition.id,
    category: definition.category || "interest_rates",
    frequency: "monthly",
    units: "decimal_total_return",
    currency: "USD",
    classification: "research_total_return",
    researchNotCommercial: true,
    commercialIndex: false,
    coverage: {
      firstObservation: "2020-01",
      lastObservation: "2020-01",
      lastCompletedObservation: "2020-01",
      observationCount: 1,
    },
    data: [{ month: "2020-01", return: 0.01 }],
  };
}

async function withFixture(fn) {
  const fixture = await createHistoricalFixtureRoot();
  const previous = process.env.TLM_HISTORICAL_TEST_ROOT;
  process.env.TLM_HISTORICAL_TEST_ROOT = fixture;
  resetCommercialIndexCache();
  const { refreshPaths } = await import("../scripts/historical-data/lib/paths.mjs");
  refreshPaths();
  try {
    return await fn(fixture);
  } finally {
    if (previous === undefined) delete process.env.TLM_HISTORICAL_TEST_ROOT;
    else process.env.TLM_HISTORICAL_TEST_ROOT = previous;
    resetCommercialIndexCache();
    const { refreshPaths: refreshAgain } = await import("../scripts/historical-data/lib/paths.mjs");
    refreshAgain();
    await destroyHistoricalFixtureRoot(fixture);
  }
}

test("a missing canonical parent is not treated as distributable", () => {
  assert.equal(isCanonicalParentPubliclyDistributable(undefined), false);
  assert.equal(isCanonicalParentPubliclyDistributable(""), false);
  assert.equal(isCanonicalParentPubliclyDistributable("boc-canada-bond-10y-yield-daily"), false);
  assert.equal(isCanonicalParentPubliclyDistributable("boc-prime-rate-daily"), true);
  assert.equal(isCanonicalParentPubliclyDistributable("fred-us-mortgage-15y-fixed-weekly"), false);
  assert.equal(isCanonicalParentPubliclyDistributable("fred-us-mortgage-30y-fixed-weekly"), false);
});

test("publication decisions keep approved S&P indexes and withhold CanDeal derivatives", async () => {
  const missingParent = await decideCalculatorExportDistribution({
    id: "calc-without-parent",
    kind: "monthly_returns",
  });
  assert.equal(missingParent.action, "reject");
  assert.equal(missingParent.reason, "missing_parent");

  const unknownParent = await decideCalculatorExportDistribution({
    id: "calc-unknown-parent",
    kind: "monthly_yield",
    parentDatasetId: "not-a-configured-dataset",
  });
  assert.equal(unknownParent.action, "reject");
  assert.equal(unknownParent.reason, "unknown_parent");

  const unknownKind = await decideCalculatorExportDistribution({
    id: "calc-unknown-kind",
    kind: "not_a_kind",
    parentDatasetId: "boc-prime-rate-daily",
  });
  assert.equal(unknownKind.action, "reject");
  assert.equal(unknownKind.reason, "unknown_or_malformed_kind");

  const externalConflict = await decideCalculatorExportDistribution({
    id: "calc-market-index-sp500-monthly",
    kind: "external_market_index",
    parentDatasetId: "boc-prime-rate-daily",
    externalRegistryId: "sp500",
    externalAssetPath: "assets/data/market-indexes/sp500/monthly-total-returns.json",
  });
  assert.equal(externalConflict.action, "reject");
  assert.equal(externalConflict.reason, "configuration_conflict");

  const decisions = [];
  for (const definition of CALCULATOR_EXPORT_DEFINITIONS) {
    decisions.push({ definition, decision: await decideCalculatorExportDistribution(definition) });
  }
  const rejected = decisions.filter((row) => row.decision.action === "reject");
  assert.deepEqual(
    rejected.map((row) => ({ id: row.definition.id, reason: row.decision.reason })),
    []
  );
  for (const id of ["calc-market-index-sp500-monthly", "calc-market-index-sp500-annual"]) {
    const row = decisions.find((item) => item.definition.id === id);
    assert.equal(row.decision.action, "publish", id);
    assert.equal(row.decision.reason, "approved_external_market_index");
    assert.equal(row.definition.parentDatasetId, undefined);
  }
  for (const parentId of PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS) {
    const rows = decisions.filter((item) => item.definition.parentDatasetId === parentId);
    assert.equal(rows.length, 5, parentId);
    for (const row of rows) {
      assert.equal(row.decision.action, "withhold");
      assert.equal(row.decision.reason, "rights_withheld_candeal");
      assert.ok(row.decision.detail);
      assert.ok(row.decision.conflicts.includes("candeal_benchmark_not_redistributable") || row.decision.conflicts.includes("blocked_export_id"));
    }
  }
  const publishIds = decisions.filter((row) => row.decision.action === "publish").map((row) => row.definition.id);
  assert.equal(new Set(publishIds).size, publishIds.length);
  assert.ok(!publishIds.some((id) => id.startsWith("calc-boc-canada-bond-")));
  for (const parentId of PMMS_WITHHELD_CANONICAL_PARENTS) {
    const rows = decisions.filter((item) => item.definition.parentDatasetId === parentId);
    assert.equal(rows.length, 5, parentId);
    for (const row of rows) {
      assert.equal(row.decision.action, "withhold");
      assert.equal(row.decision.reason, PMMS_WITHHOLD_REASON);
      assert.notEqual(row.decision.reason, "rights_withheld_candeal");
      assert.ok(row.decision.detail);
    }
    assert.equal(publishIds.some((id) => id.startsWith(`calc-${parentId}`)), false);
  }
});

test("empty and targeted calculator verification fail closed", async () => {
  await withFixture(async (fixture) => {
    const manifestPath = path.join(fixture, "assets/data/historical/calculator-manifest.json");
    await writeJsonAtomic(manifestPath, { schemaVersion: 1, datasets: [] });
    const sp500 = CALCULATOR_EXPORT_DEFINITIONS.find((row) => row.id === "calc-market-index-sp500-monthly");
    const empty = await verifyCalculatorManifestAlignment({
      definitions: [sp500],
      distribution: {
        skipFileBindings: true,
        commercialIndexes: [{ id: "sp500", status: "active", dataStatus: "validated" }],
      },
    });
    assert.equal(empty.ok, false);
    assert.equal(empty.aligned, 0);
    assert.ok(empty.mismatches.some((row) => row.kind === "empty_manifest"));
    assert.ok(empty.mismatches.some((row) => row.kind === "targeted_export_absent" || row.kind === "missing_export_file"));

    const targeted = await verifyCalculatorManifestAlignment({
      exportId: "calc-market-index-sp500-monthly",
      definitions: [sp500],
      distribution: {
        skipFileBindings: true,
        commercialIndexes: [{ id: "sp500", status: "active", dataStatus: "validated" }],
      },
    });
    assert.equal(targeted.ok, false);
    assert.ok(targeted.mismatches.some((row) => row.kind === "targeted_export_absent"));
  });
});

test("isolated full export publishes S&P files and removes CanDeal aliases", async () => {
  await withFixture(async (fixture) => {
    const indexDir = path.join(fixture, "assets/data/market-indexes/sp500");
    await mkdir(indexDir, { recursive: true });
    await mkdir(path.join(fixture, "assets/data/market-indexes"), { recursive: true });
    await copyFile(
      path.join(repoRoot, "assets/data/market-indexes/registry.json"),
      path.join(fixture, "assets/data/market-indexes/registry.json")
    );
    await copyFile(
      path.join(repoRoot, "assets/data/market-indexes/sp500/metadata.json"),
      path.join(indexDir, "metadata.json")
    );
    await copyFile(
      path.join(repoRoot, "assets/data/market-indexes/sp500/monthly-total-returns.json"),
      path.join(indexDir, "monthly-total-returns.json")
    );
    await copyFile(
      path.join(repoRoot, "assets/data/market-indexes/sp500/annual-total-returns.json"),
      path.join(indexDir, "annual-total-returns.json")
    );
    const calcDir = path.join(fixture, "assets/data/historical/calculator");
    await mkdir(calcDir, { recursive: true });
    await writeFile(
      path.join(calcDir, "calc-boc-canada-bond-10y-monthly.json"),
      '{"parentCanonicalDatasetId":"boc-canada-bond-10y-yield-daily","exportId":"calc-boc-canada-bond-10y-monthly"}\n'
    );
    await writeFile(
      path.join(calcDir, "calc-boc-canada-bond-10y-yield-daily-monthly.json"),
      '{"parentCanonicalDatasetId":"boc-canada-bond-10y-yield-daily","exportId":"calc-boc-canada-bond-10y-yield-daily-monthly"}\n'
    );
    const definitions = [
      ...CALCULATOR_EXPORT_DEFINITIONS.filter((row) => row.kind === "external_market_index"),
      {
        id: "calc-fixture-canonical",
        parentDatasetId: "boc-prime-rate-daily",
        kind: "monthly_returns",
        category: "interest_rates",
        nameEn: "Fixture canonical",
      },
      CALCULATOR_EXPORT_DEFINITIONS.find((row) => row.parentDatasetId === "boc-canada-bond-10y-yield-daily"),
    ];
    const result = await exportCalculatorDatasets({
      definitions,
      buildPayload: async (definition) => {
        if (definition.kind === "external_market_index") return buildCalculatorExportPayload(definition);
        return canonicalStub(definition);
      },
    });
    assert.equal(result.ok, true, JSON.stringify(result.blockingSkipped || result.skipped));
    const ids = result.manifest.datasets.map((row) => row.exportId).sort();
    const expected = definitions
      .filter((row) => row.kind === "external_market_index" || row.id === "calc-fixture-canonical")
      .map((row) => row.id)
      .sort();
    assert.deepEqual(ids, expected);
    assert.ok(ids.includes("calc-market-index-sp500-monthly"));
    assert.ok(ids.includes("calc-market-index-sp500-annual"));
    assert.ok(result.rightsConflicts.some((row) => row.reason === "rights_withheld_candeal"));
    await access(path.join(calcDir, "calc-market-index-sp500-monthly.json"));
    await access(path.join(calcDir, "calc-market-index-sp500-annual.json"));
    await assert.rejects(access(path.join(calcDir, "calc-boc-canada-bond-10y-monthly.json")));
    await assert.rejects(access(path.join(calcDir, "calc-boc-canada-bond-10y-yield-daily-monthly.json")));
  });
});

test("a successful targeted export does not prune unrelated files", async () => {
  await withFixture(async (fixture) => {
    const calcDir = path.join(fixture, "assets/data/historical/calculator");
    await mkdir(calcDir, { recursive: true });
    const keepPayload = canonicalStub({
      id: "calc-keep-unrelated",
      parentDatasetId: "ff-us-broad-market-monthly",
      nameEn: "Keep",
    });
    keepPayload.validation = { ok: true, contentFingerprint: "keep", errors: [] };
    await writeFile(path.join(calcDir, "calc-keep-unrelated.json"), `${JSON.stringify(keepPayload)}\n`);
    await writeJsonAtomic(path.join(fixture, "assets/data/historical/calculator-manifest.json"), {
      schemaVersion: 1,
      datasets: [
        {
          exportId: "calc-keep-unrelated",
          frequency: "monthly",
          units: "decimal_total_return",
          browserAssetPath: "assets/data/historical/calculator/calc-keep-unrelated.json",
          contentFingerprint: "keep",
          observationCount: 1,
          firstObservation: "2020-01",
          lastObservation: "2020-01",
        },
      ],
    });
    const target = {
      id: "calc-fixture-target",
      parentDatasetId: "boc-prime-rate-daily",
      kind: "monthly_returns",
      category: "interest_rates",
      nameEn: "Target",
    };
    const result = await exportCalculatorDatasets({
      definitions: [target],
      limitToExportIds: [target.id],
      buildPayload: async (definition) => canonicalStub(definition),
    });
    assert.equal(result.ok, true, JSON.stringify(result.blockingSkipped));
    await access(path.join(calcDir, "calc-keep-unrelated.json"));
    await access(path.join(calcDir, "calc-fixture-target.json"));
    const manifest = JSON.parse(
      await readFile(path.join(fixture, "assets/data/historical/calculator-manifest.json"), "utf8")
    );
    const ids = manifest.datasets.map((row) => row.exportId);
    assert.ok(ids.includes("calc-keep-unrelated"));
    assert.ok(ids.includes("calc-fixture-target"));
  });
});

test("an unexpected export error preserves last-known-good files", async () => {
  await withFixture(async (fixture) => {
    const calcDir = path.join(fixture, "assets/data/historical/calculator");
    await mkdir(calcDir, { recursive: true });
    await writeFile(path.join(calcDir, "calc-keep-unrelated.json"), "{}\n");
    await writeFile(path.join(calcDir, "calc-fixture-target.json"), "{}\n");
    await writeJsonAtomic(path.join(fixture, "assets/data/historical/calculator-manifest.json"), {
      schemaVersion: 1,
      datasets: [
        { exportId: "calc-keep-unrelated", frequency: "monthly", units: "decimal_total_return" },
        { exportId: "calc-fixture-target", frequency: "monthly", units: "decimal_total_return" },
      ],
    });
    const result = await exportCalculatorDatasets({
      definitions: [
        {
          id: "calc-fixture-target",
          parentDatasetId: "boc-prime-rate-daily",
          kind: "monthly_returns",
          category: "interest_rates",
          nameEn: "Target",
        },
      ],
      limitToExportIds: ["calc-fixture-target"],
      buildPayload: async () => {
        throw new Error("simulated unexpected failure");
      },
    });
    assert.equal(result.ok, false);
    assert.equal(result.preservedLastKnownGood, true);
    assert.equal(result.cleanup, "skipped_after_failure");
    await access(path.join(calcDir, "calc-keep-unrelated.json"));
    await access(path.join(calcDir, "calc-fixture-target.json"));
    const manifest = JSON.parse(
      await readFile(path.join(fixture, "assets/data/historical/calculator-manifest.json"), "utf8")
    );
    const ids = manifest.datasets.map((row) => row.exportId);
    assert.ok(ids.includes("calc-keep-unrelated"));
    assert.ok(ids.includes("calc-fixture-target"));
  });
});

test("full and targeted exports keep Freddie Mac survey files private", async () => {
  await withFixture(async (fixture) => {
    const calcDir = path.join(fixture, "assets/data/historical/calculator");
    const publicDir = path.join(fixture, "assets/data/historical");
    const cacheDir = path.join(fixture, "assets/data/cache");
    await mkdir(calcDir, { recursive: true });
    await mkdir(cacheDir, { recursive: true });
    await writeFile(
      path.join(publicDir, "fred-us-mortgage-30y-fixed-weekly.json"),
      '{"datasetId":"fred-us-mortgage-30y-fixed-weekly"}\n'
    );
    await writeFile(
      path.join(cacheDir, "alias.json"),
      '{"parentCanonicalDatasetId":"fred-us-mortgage-15y-fixed-weekly"}\n'
    );
    await writeFile(
      path.join(calcDir, "calc-fred-us-mortgage-30y-fixed-weekly-monthly.json"),
      '{"exportId":"calc-fred-us-mortgage-30y-fixed-weekly-monthly","parentCanonicalDatasetId":"fred-us-mortgage-30y-fixed-weekly"}\n'
    );
    await writeFile(
      path.join(calcDir, "survey-alias.json"),
      '{"parentCanonicalDatasetId":"fred-us-mortgage-15y-fixed-weekly"}\n'
    );
    const keepPayload = canonicalStub({
      id: "calc-keep-unrelated",
      parentDatasetId: "boc-prime-rate-daily",
      nameEn: "Keep",
    });
    await writeFile(path.join(calcDir, "calc-keep-unrelated.json"), `${JSON.stringify(keepPayload)}\n`);
    await writeJsonAtomic(path.join(fixture, "assets/data/historical/calculator-manifest.json"), {
      schemaVersion: 1,
      datasets: [
        {
          exportId: "calc-keep-unrelated",
          parentCanonicalDatasetId: "boc-prime-rate-daily",
          frequency: "monthly",
          units: "decimal_total_return",
        },
        {
          exportId: "calc-fred-us-mortgage-30y-fixed-weekly-monthly",
          parentCanonicalDatasetId: "fred-us-mortgage-30y-fixed-weekly",
        },
      ],
    });

    const targetedPublic = await exportPublicDatasets({
      datasetId: "fred-us-mortgage-30y-fixed-weekly",
    });
    assert.equal(targetedPublic.ok, true, JSON.stringify(targetedPublic.removalErrors || targetedPublic.skipped));
    assert.equal(targetedPublic.exported.length, 0);
    await assert.rejects(access(path.join(publicDir, "fred-us-mortgage-30y-fixed-weekly.json")));
    await assert.rejects(access(path.join(cacheDir, "alias.json")));

    const pmms = CALCULATOR_EXPORT_DEFINITIONS.find(
      (row) => row.id === "calc-fred-us-mortgage-15y-fixed-weekly-monthly"
    );
    const targeted = await exportCalculatorDatasets({
      definitions: [pmms],
      limitToExportIds: [pmms.id],
      buildPayload: async () => {
        throw new Error("withheld export must not be built");
      },
    });
    assert.equal(targeted.ok, true, JSON.stringify(targeted.blockingSkipped || targeted.skipped));
    assert.ok(targeted.rightsConflicts.some((row) => row.reason === PMMS_WITHHOLD_REASON));
    await assert.rejects(access(path.join(calcDir, "calc-fred-us-mortgage-30y-fixed-weekly-monthly.json")));
    await assert.rejects(access(path.join(calcDir, "survey-alias.json")));
    await access(path.join(calcDir, "calc-keep-unrelated.json"));

    const indexDir = path.join(fixture, "assets/data/market-indexes/sp500");
    await mkdir(indexDir, { recursive: true });
    await copyFile(
      path.join(repoRoot, "assets/data/market-indexes/registry.json"),
      path.join(fixture, "assets/data/market-indexes/registry.json")
    );
    await copyFile(
      path.join(repoRoot, "assets/data/market-indexes/sp500/metadata.json"),
      path.join(indexDir, "metadata.json")
    );
    await copyFile(
      path.join(repoRoot, "assets/data/market-indexes/sp500/monthly-total-returns.json"),
      path.join(indexDir, "monthly-total-returns.json")
    );
    await copyFile(
      path.join(repoRoot, "assets/data/market-indexes/sp500/annual-total-returns.json"),
      path.join(indexDir, "annual-total-returns.json")
    );
    await writeFile(
      path.join(calcDir, "calc-fred-us-mortgage-15y-fixed-weekly-annual-max-yield.json"),
      '{"parentCanonicalDatasetId":"fred-us-mortgage-15y-fixed-weekly"}\n'
    );
    const definitions = [
      ...CALCULATOR_EXPORT_DEFINITIONS.filter((row) => row.kind === "external_market_index"),
      {
        id: "calc-fixture-canonical",
        parentDatasetId: "boc-prime-rate-daily",
        kind: "monthly_returns",
        category: "interest_rates",
        nameEn: "Fixture canonical",
      },
      CALCULATOR_EXPORT_DEFINITIONS.find(
        (row) => row.id === "calc-fred-us-mortgage-30y-fixed-weekly-annual-avg-yield"
      ),
    ];
    const full = await exportCalculatorDatasets({
      definitions,
      buildPayload: async (definition) => {
        if (definition.kind === "external_market_index") return buildCalculatorExportPayload(definition);
        return canonicalStub(definition);
      },
    });
    assert.equal(full.ok, true, JSON.stringify(full.blockingSkipped || full.skipped));
    const ids = full.manifest.datasets.map((row) => row.exportId);
    assert.ok(ids.includes("calc-market-index-sp500-monthly"));
    assert.ok(ids.includes("calc-market-index-sp500-annual"));
    assert.ok(ids.includes("calc-fixture-canonical"));
    assert.equal(ids.some((id) => id.includes("fred-us-mortgage")), false);
    assert.ok(full.rightsConflicts.some((row) => row.reason === PMMS_WITHHOLD_REASON));
    await access(path.join(calcDir, "calc-market-index-sp500-monthly.json"));
    await access(path.join(calcDir, "calc-market-index-sp500-annual.json"));
    await assert.rejects(
      access(path.join(calcDir, "calc-fred-us-mortgage-15y-fixed-weekly-annual-max-yield.json"))
    );
  });
});

test("removing a locked prohibited file is reported instead of ignored", async () => {
  const { interpretUnlinkError } = await import("../scripts/historical-data/config/public-distribution-policy.mjs");
  const busy = new Error("resource busy");
  busy.code = "EBUSY";
  const locked = new Error("permission denied");
  locked.code = "EPERM";
  const missing = new Error("absent");
  missing.code = "ENOENT";
  assert.equal(interpretUnlinkError(missing), null);
  assert.equal(interpretUnlinkError(busy).code, "EBUSY");
  assert.equal(interpretUnlinkError(locked).code, "EPERM");
});
