#!/usr/bin/env node
import { parseCliArgs, hasFlag } from "./lib/cli.mjs";
import { fetchDatasetSources } from "./lib/fetch.mjs";
import { normalizeAll } from "./lib/normalize.mjs";
import { buildRegistry } from "./lib/registry.mjs";
import { exportPublicDatasets } from "./lib/export-public.mjs";
import {
  exportCalculatorDatasets,
  verifyCalculatorManifestAlignment,
} from "./lib/export-calculator.mjs";
import { validateAllDatasets } from "./lib/validate-all.mjs";
import { writeReport } from "./lib/report.mjs";
import { PATHS, refreshPaths } from "./lib/paths.mjs";
import { mkdir } from "node:fs/promises";
import {
  promoteAllStaging,
  snapshotCanonicalDatasets,
  buildStagingPromotionPreview,
} from "./lib/staging.mjs";
import { verifyPublicationAlignment } from "./lib/publication.mjs";
import { reconcileAllFrenchDatasets } from "./lib/reconcile-french.mjs";
import { reconcileThreeFactorVsFiveFactor } from "./lib/reconcile-us-factor-parents.mjs";
import { reconcileAllFxOverlaps } from "./lib/reconcile-fx-overlap.mjs";
import { runRefreshLocal } from "./lib/refresh-local.mjs";

const args = parseCliArgs(process.argv.slice(2));
const command = args._[0];

async function main() {
  refreshPaths();
  await mkdir(PATHS.reports, { recursive: true });
  const options = {
    datasetId: typeof args.dataset === "string" ? args.dataset : undefined,
    continueOnError: hasFlag(args, "continue-on-error"),
    allowInvalid: hasFlag(args, "allow-invalid"),
    skipDerived: hasFlag(args, "skip-derived"),
    localOnly: hasFlag(args, "local-only"),
    staging: hasFlag(args, "staging"),
    promote: hasFlag(args, "promote"),
    dryRun: hasFlag(args, "dry-run"),
  };

  switch (command) {
    case "fetch":
      console.log("Fetching Kenneth French source ZIP files...");
      console.log(await fetchDatasetSources(options));
      break;
    case "normalize": {
      if (options.allowInvalid && !options.staging) {
        console.error("--allow-invalid requires --staging (diagnostic use only)");
        process.exitCode = 1;
        break;
      }
      console.log("Normalizing datasets...");
      console.log(await normalizeAll(options));
      if (!options.staging) await buildRegistry();
      break;
    }
    case "validate": {
      const validationSummary = await validateAllDatasets(options);
      console.log(validationSummary);
      if (validationSummary.failed > 0 || validationSummary.missing > 0) {
        process.exitCode = 1;
      }
      break;
    }
    case "export": {
      console.log("Exporting public JSON copies...");
      const exportSummary = await exportPublicDatasets(options);
      console.log(exportSummary);
      if (!exportSummary.ok) {
        process.exitCode = 1;
        break;
      }
      await buildRegistry();
      console.log("Exporting calculator-facing datasets...");
      const calculatorExport = await exportCalculatorDatasets(options);
      console.log({
        ok: calculatorExport.ok,
        exported: calculatorExport.exported.length,
        skipped: calculatorExport.skipped.length,
        manifestPath: calculatorExport.manifestPath,
      });
      if (!calculatorExport.ok) process.exitCode = 1;
      break;
    }
    case "export-calculator": {
      const calculatorExport = await exportCalculatorDatasets(options);
      console.log(calculatorExport);
      if (!calculatorExport.ok) process.exitCode = 1;
      break;
    }
    case "verify-calculator-exports": {
      const verification = await verifyCalculatorManifestAlignment(options);
      console.log(verification);
      if (!verification.ok) process.exitCode = 1;
      break;
    }
    case "registry":
      console.log(await buildRegistry());
      break;
    case "snapshot":
      console.log(await snapshotCanonicalDatasets(options));
      break;
    case "promote": {
      const promotion = await promoteAllStaging({ ...options, allowInvalid: false });
      console.log(promotion);
      if (!promotion.ok) process.exitCode = 1;
      break;
    }
    case "verify-publication": {
      const verification = await verifyPublicationAlignment(options);
      console.log(verification);
      if (!verification.ok) process.exitCode = 1;
      break;
    }
    case "reconcile": {
      const rows = await reconcileAllFrenchDatasets(options);
      console.log(rows);
      const failed = rows.filter((row) => row.status === "differences" || row.status === "value_mismatch");
      if (failed.length > 0) process.exitCode = 1;
      break;
    }
    case "reconcile-us-factors": {
      console.log(await reconcileThreeFactorVsFiveFactor(options));
      break;
    }
    case "reconcile-fx": {
      console.log(await reconcileAllFxOverlaps(options));
      break;
    }
    case "refresh-local": {
      const report = await runRefreshLocal({
        ...options,
        promote: options.promote || hasFlag(args, "publish"),
      });
      console.log(report);
      const normalizeFailed = report.normalizeResults?.filter((row) => !row.ok)?.length ?? 0;
      if (normalizeFailed > 0) {
        console.error(
          `Normalization failed for ${normalizeFailed} dataset(s): ${report.normalizeResults
            .filter((row) => !row.ok)
            .map((row) => `${row.id}: ${row.error}`)
            .join("; ")}`
        );
        process.exitCode = 1;
      }
      if (report.promotion && report.promotion.ok === false) process.exitCode = 1;
      if (report.derivedRegeneration && report.derivedRegeneration.ok === false) {
        console.error("Derived datasets were not regenerated against the promoted parent.");
        process.exitCode = 1;
      }
      if (report.exportResult && report.exportResult.ok === false) process.exitCode = 1;
      if (report.exportResult?.calculatorExport && report.exportResult.calculatorExport.ok === false) {
        console.error("Calculator export failed.", report.exportResult.calculatorExport.skipped);
        process.exitCode = 1;
      }
      if (report.publication && report.publication.ok === false) process.exitCode = 1;
      break;
    }
    case "preview-promotion":
      console.log(await buildStagingPromotionPreview(options));
      break;
    case "refresh": {
      let fetchResults = [];
      if (!hasFlag(args, "normalize-only")) {
        fetchResults = await fetchDatasetSources({ ...options });
        console.log(fetchResults);
      }
      const fetchFailed = fetchResults.filter((row) => row.ok === false);
      if (fetchFailed.length > 0) {
        console.error(
          `Acquisition failed for ${fetchFailed.length} dataset(s): ${fetchFailed
            .map((row) => `${row.id}: ${row.error}`)
            .join("; ")}`
        );
        process.exitCode = 1;
      }
      const normalizeResults = await normalizeAll({ ...options });
      console.log(normalizeResults);
      const normalizeFailed = normalizeResults.filter((row) => row && row.ok === false);
      if (normalizeFailed.length > 0) {
        console.error(
          `Normalization failed for ${normalizeFailed.length} dataset(s): ${normalizeFailed
            .map((row) => `${row.id}: ${row.error}`)
            .join("; ")}`
        );
        process.exitCode = 1;
      }
      {
        const validationSummary = await validateAllDatasets(options);
        console.log(validationSummary);
        if (validationSummary.failed > 0 || validationSummary.missing > 0) {
          process.exitCode = 1;
        }
      }
      {
        const exportSummary = await exportPublicDatasets(options);
        console.log(exportSummary);
        if (!exportSummary.ok) {
          process.exitCode = 1;
        } else {
          console.log(await buildRegistry());
          const calculatorExport = await exportCalculatorDatasets(options);
          console.log("calculator exports", calculatorExport.exported.length, calculatorExport.skipped.length);
          if (!calculatorExport.ok) {
            console.error("Calculator export failed.", calculatorExport.skipped);
            process.exitCode = 1;
          }
        }
      }
      console.log(await writeReport());
      break;
    }
    case "report":
      console.log(await writeReport());
      break;
    default:
      console.log(`Usage: node scripts/historical-data/run.mjs <command>

Commands:
  fetch              Download Kenneth French ZIP sources
  normalize          Build normalized JSON under data/historical/normalized (or --staging)
  validate           Validate normalized datasets
  export             Copy validated canonical datasets to assets/data/historical (+ calculator exports)
  export-calculator  Build calculator-facing exports and manifest only
  verify-calculator-exports  Verify calculator manifest vs export files
  registry           Rebuild dataset registry
  snapshot           Snapshot canonical datasets to data/historical/reports/snapshots
  promote            Promote validated staging datasets into canonical normalized/
  preview-promotion  Compare staging vs canonical without writing
  verify-publication Verify canonical, public, and registry checksum alignment
  reconcile          Reconcile Kenneth French normalized data vs retained ZIP sources
  refresh-local      Local-only normalize to staging; optional --promote to publish
  refresh            fetch (optional skip) + normalize + validate + export + registry + report
  report             Write data/historical/reports/latest.json

Options:
  --dataset <id>         Single dataset
  --continue-on-error      Keep going after failures
  --normalize-only         With refresh: skip fetch
  --local-only             Do not download sources; use retained files or canonical daily rows
  --staging                Write normalized output under data/historical/staging/normalized
  --promote / --publish    With refresh-local: promote validated staging and export
  --dry-run                With promote: validate and diff only
  --allow-invalid          Diagnostic only: invalid writes to --staging (never canonical/public)`);
      process.exit(command ? 1 : 0);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});