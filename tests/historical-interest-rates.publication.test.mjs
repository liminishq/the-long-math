import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, readFile, mkdir, writeFile, rm } from "node:fs/promises";
import { chmodSync, mkdtempSync } from "node:fs";
import os from "node:os";
import { DATASET_DEFINITIONS } from "../scripts/historical-data/config/datasets.mjs";
import { CALCULATOR_EXPORT_DEFINITIONS } from "../scripts/historical-data/config/calculator-exports.mjs";
import path from "node:path";
import {
  LEGACY_SHORT_CALCULATOR_EXPORT_IDS,
  PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS,
  calculatorExportIdBlockedFromDistribution,
  isBlockedPublicAssetRelativePath,
  publicHistoricalFileIsDistributable,
  publicHistoricalHeadIsBlocked,
  scanPublicDistributionTree,
} from "../scripts/historical-data/config/public-distribution-policy.mjs";
import { isBlockedPublicAssetRelativePath as isBlockedCjs } from "../build/lib/historical-public-distribution-policy.js";

const root = path.resolve(".");

async function fileExists(rel) {
  try {
    await access(path.join(root, rel));
    return true;
  } catch {
    return false;
  }
}

test("Freddie Mac survey parents and derivatives are absent from public assets", async () => {
  const parents = ["fred-us-mortgage-15y-fixed-weekly", "fred-us-mortgage-30y-fixed-weekly"];
  const suffixes = ["monthly", "annual-avg-yield", "year-end-yield", "annual-min-yield", "annual-max-yield"];
  for (const parentId of parents) {
    const canonical = `assets/data/historical/${parentId}.json`;
    assert.equal(await fileExists(canonical), false, canonical);
    assert.equal(await fileExists(`data/historical/normalized/${parentId}.json`), true, parentId);
    assert.ok(isBlockedPublicAssetRelativePath(canonical));
    assert.ok(isBlockedCjs(canonical));
    for (const suffix of suffixes) {
      const rel = `assets/data/historical/calculator/calc-${parentId}-${suffix}.json`;
      assert.equal(await fileExists(rel), false, rel);
      assert.ok(isBlockedPublicAssetRelativePath(rel), rel);
      assert.ok(calculatorExportIdBlockedFromDistribution(`calc-${parentId}-${suffix}`));
    }
  }
  const alias = "assets/data/cache/survey-alias.json";
  const lineage = '{"parentCanonicalDatasetId":"fred-us-mortgage-30y-fixed-weekly"}';
  assert.equal(publicHistoricalHeadIsBlocked(lineage), true);
  assert.equal(publicHistoricalFileIsDistributable(alias, lineage), false);
  assert.equal(
    publicHistoricalFileIsDistributable(
      "assets/data/historical/calculator/calc-boc-prime-rate-daily-monthly.json",
      '{"parentCanonicalDatasetId":"boc-prime-rate-daily"}'
    ),
    true
  );
});

test("public inventory lost only the two Freddie Mac parents and their ten exports", async () => {
  // Reconstruct the pre-PMMS policy from the full definitions. In a fresh
  // worktree the operator's local audit directory may not exist.
  const priorExclusions = new Set([
    "boc-canada-bond-2y-yield-daily",
    "boc-canada-bond-5y-yield-daily",
    "boc-canada-bond-10y-yield-daily",
    "boc-canada-bond-long-yield-daily",
  ]);
  const internalIds = DATASET_DEFINITIONS.map((row) => row.id);
  const before = {
    pmmsParents: ["fred-us-mortgage-15y-fixed-weekly", "fred-us-mortgage-30y-fixed-weekly"],
    internalIds,
    publicIds: internalIds.filter((id) => !priorExclusions.has(id)),
    exportIds: CALCULATOR_EXPORT_DEFINITIONS
      .filter((row) => !priorExclusions.has(row.parentDatasetId))
      .map((row) => ({ exportId: row.id, parentCanonicalDatasetId: row.parentDatasetId })),
  };
  const publicRegistry = JSON.parse(await readFile(path.join(root, "assets/data/historical/registry.json"), "utf8"));
  const internalRegistry = JSON.parse(await readFile(path.join(root, "data/historical/registry.json"), "utf8"));
  const manifest = JSON.parse(
    await readFile(path.join(root, "assets/data/historical/calculator-manifest.json"), "utf8")
  );
  const parents = new Set(before.pmmsParents);
  const publicNow = new Set(publicRegistry.datasets.map((row) => row.id));
  const internalNow = new Set(internalRegistry.datasets.map((row) => row.id));
  const exportNow = new Set(manifest.datasets.map((row) => row.exportId));
  const removedPublic = before.publicIds.filter((id) => !publicNow.has(id));
  const addedPublic = [...publicNow].filter((id) => !before.publicIds.includes(id));
  const removedExports = before.exportIds.map((row) => row.exportId).filter((id) => !exportNow.has(id));
  const addedExports = [...exportNow].filter((id) => !before.exportIds.some((row) => row.exportId === id));
  assert.deepEqual(removedPublic.sort(), [...parents].sort());
  assert.deepEqual(addedPublic, []);
  assert.deepEqual(
    removedExports.sort(),
    before.exportIds
      .filter((row) => parents.has(row.parentCanonicalDatasetId))
      .map((row) => row.exportId)
      .sort()
  );
  assert.equal(removedExports.length, 10);
  assert.deepEqual(addedExports, []);
  assert.deepEqual([...internalNow].sort(), [...before.internalIds].sort());
  for (const parentId of parents) {
    const row = internalRegistry.datasets.find((item) => item.id === parentId);
    assert.equal(row.publicExport, false);
    assert.equal(row.publicPath, null);
  }
});

test("blocked CanDeal bond canonical files are absent from public assets", async () => {
  for (const parentId of PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS) {
    const rel = `assets/data/historical/${parentId}.json`;
    assert.equal(await fileExists(rel), false, rel);
    assert.ok(isBlockedPublicAssetRelativePath(rel));
    assert.ok(isBlockedCjs(rel));
  }
});

test("blocked derived calculator export is absent and flagged", async () => {
  const exportId = "calc-boc-canada-bond-10y-yield-daily-monthly";
  assert.ok(calculatorExportIdBlockedFromDistribution(exportId));
  assert.equal(await fileExists(`assets/data/historical/calculator/${exportId}.json`), false);
});

test("allowed prime monthly export remains public", async () => {
  const rel = "assets/data/historical/calculator/calc-boc-prime-rate-daily-monthly.json";
  assert.equal(await fileExists(rel), true);
  assert.ok(!isBlockedPublicAssetRelativePath(rel));
});

test("old and current CanDeal calculator aliases are blocked while StatCan benchmarks are not", () => {
  assert.equal(LEGACY_SHORT_CALCULATOR_EXPORT_IDS.length, 20);
  for (const exportId of LEGACY_SHORT_CALCULATOR_EXPORT_IDS) {
    const rel = `assets/data/historical/calculator/${exportId}.json`;
    assert.equal(isBlockedPublicAssetRelativePath(rel), true, rel);
    assert.equal(isBlockedCjs(rel), true, rel);
    assert.equal(calculatorExportIdBlockedFromDistribution(exportId), true, exportId);
    assert.equal(publicHistoricalFileIsDistributable(rel, ""), false, rel);
  }
  for (const parentId of PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS) {
    for (const suffix of ["monthly", "annual-avg-yield", "year-end-yield", "annual-min-yield", "annual-max-yield"]) {
      const exportId = `calc-${parentId}-${suffix}`;
      const rel = `assets/data/historical/calculator/${exportId}.json`;
      assert.equal(isBlockedPublicAssetRelativePath(rel), true, rel);
      assert.equal(isBlockedCjs(rel), true, rel);
    }
  }
  const statcan = "assets/data/historical/calculator/calc-statcan-ca-goc-benchmark-10y-yield-monthly.json";
  assert.equal(isBlockedPublicAssetRelativePath(statcan), false);
  assert.equal(isBlockedCjs(statcan), false);
  const innocent = "assets/data/historical/calculator/calc-innocent-alias.json";
  const lineage = `{"parentCanonicalDatasetId":"boc-canada-bond-10y-yield-daily"}`;
  assert.equal(publicHistoricalHeadIsBlocked(lineage), true);
  assert.equal(publicHistoricalFileIsDistributable(innocent, lineage), false);
  assert.equal(publicHistoricalFileIsDistributable(statcan, `{"parentCanonicalDatasetId":"statcan-ca-goc-benchmark-10y-yield-monthly"}`), true);
});

test("a missing build directory is not treated as a clean publication scan", () => {
  const missing = scanPublicDistributionTree(path.join(root, "dist-not-produced"));
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, "output_missing");
});

test("production manifest lists no blocked bond export ids", async () => {
  const manifest = JSON.parse(
    await readFile(path.join(root, "assets/data/historical/calculator-manifest.json"), "utf8")
  );
  const ids = manifest.datasets.map((row) => row.exportId);
  for (const parent of PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS) {
    const hits = ids.filter((id) => id.startsWith(`calc-${parent}`));
    assert.deepEqual(hits, [], `manifest must not list ${parent} exports`);
  }
  const prime = ids.find((id) => id === "calc-boc-prime-rate-daily-monthly");
  assert.ok(prime);
});

function denyRead(filePath) {
  if (process.platform === "win32") {
    const user = process.env.USERNAME;
    execFileSync("icacls", [filePath, "/deny", `${user}:(R)`], { stdio: "ignore" });
    return () => {
      try {
        execFileSync("icacls", [filePath, "/remove:d", user], { stdio: "ignore" });
      } catch {
        /* the fixture is removed after the assertion */
      }
    };
  }
  chmodSync(filePath, 0o000);
  return () => chmodSync(filePath, 0o666);
}

test("structured dataset ids are caught past 64KB and outside the historical directory", async () => {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), "tlm-public-scan-"));
  const blocked = "boc-canada-bond-10y-yield-daily";
  const cacheRel = "assets/data/cache/test.json";
  const aliasRel = "assets/data/historical/calculator/alias.json";
  const proseRel = "assets/data/historical/calculator/notes.md";
  const privateRel = "data/historical/operator.json";
  const statcanRel = "assets/data/historical/calculator/calc-statcan-ca-goc-benchmark-10y-yield-monthly.json";
  const primeRel = "assets/data/historical/calculator/calc-boc-prime-rate-daily-monthly.json";
  const sp500Rel = "assets/data/market-indexes/sp500/monthly-total-returns.json";
  const lockedRel = "assets/data/cache/locked.json";
  let restoreRead = () => {};
  try {
    await mkdir(path.dirname(path.join(rootDir, cacheRel)), { recursive: true });
    await mkdir(path.dirname(path.join(rootDir, aliasRel)), { recursive: true });
    await mkdir(path.dirname(path.join(rootDir, privateRel)), { recursive: true });
    await mkdir(path.dirname(path.join(rootDir, sp500Rel)), { recursive: true });
    await writeFile(path.join(rootDir, cacheRel), JSON.stringify({ parentCanonicalDatasetId: blocked }));
    await writeFile(
      path.join(rootDir, aliasRel),
      `${JSON.stringify({ note: "x".repeat(69000) }).slice(0, -1)},"parentCanonicalDatasetId":"${blocked}"}`
    );
    await writeFile(path.join(rootDir, proseRel), `The internal id ${blocked} is mentioned in documentation only.`);
    await writeFile(path.join(rootDir, privateRel), JSON.stringify({ parentCanonicalDatasetId: blocked }));
    await writeFile(
      path.join(rootDir, statcanRel),
      JSON.stringify({ parentCanonicalDatasetId: "statcan-ca-goc-benchmark-10y-yield-monthly" })
    );
    await writeFile(
      path.join(rootDir, primeRel),
      JSON.stringify({ parentCanonicalDatasetId: "boc-prime-rate-daily" })
    );
    await writeFile(path.join(rootDir, sp500Rel), JSON.stringify({ indexId: "sp500", exportId: "calc-market-index-sp500-monthly" }));
    const lockedPath = path.join(rootDir, lockedRel);
    await writeFile(lockedPath, "{");
    restoreRead = denyRead(lockedPath);
    const longText = await readFile(path.join(rootDir, aliasRel), "utf8");
    assert.equal(publicHistoricalHeadIsBlocked(longText.slice(0, 65536)), false);
    assert.equal(publicHistoricalHeadIsBlocked(longText), true);
    assert.equal(publicHistoricalFileIsDistributable(aliasRel, longText), false);
    assert.equal(publicHistoricalFileIsDistributable(cacheRel, await readFile(path.join(rootDir, cacheRel), "utf8")), false);
    const scan = scanPublicDistributionTree(rootDir, {
      requiredRelativePaths: [statcanRel, primeRel, sp500Rel, "assets/data/market-indexes/sp500/annual-total-returns.json"],
    });
    const flagged = scan.violations.map((row) => `${row.kind}:${row.rel}`);
    assert.ok(flagged.includes(`blocked_lineage:${cacheRel}`));
    assert.ok(flagged.includes(`blocked_lineage:${aliasRel}`));
    assert.equal(flagged.some((row) => row.includes("notes.md")), false);
    assert.equal(flagged.some((row) => row.includes("operator.json")), false);
    assert.equal(flagged.some((row) => row.includes("calc-statcan-ca-goc-benchmark-10y")), false);
    assert.equal(flagged.some((row) => row.includes("calc-boc-prime-rate-daily-monthly")), false);
    assert.equal(flagged.some((row) => row.endsWith(sp500Rel) && row.startsWith("blocked")), false);
    assert.ok(flagged.includes("unreadable:assets/data/cache/locked.json"));
    assert.ok(flagged.includes("allowed_asset_missing:assets/data/market-indexes/sp500/annual-total-returns.json"));
    assert.equal(scan.ok, false);
  } finally {
    restoreRead();
    await rm(rootDir, { recursive: true, force: true });
  }
});