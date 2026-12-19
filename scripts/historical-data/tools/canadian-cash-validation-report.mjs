#!/usr/bin/env node
/**
 * Independent validation evidence for Canadian cash-return datasets.
 * Writes JSON report under data/historical/reports/.
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadLibraTbillIndexFromFile,
  defaultLibraTbillSourcePath,
  reconcileReturnsToIndexLevels,
} from "../lib/libra-tbill-ingest.mjs";
import {
  fetchCorraCompoundedIndexDaily,
  fetchCorraWeightedMeanRateDaily,
  monthEndCorraIndexLevels,
  monthlyReturnsFromCorraIndex,
  reconstructCorraIndexFromRates,
  maxAbsoluteIndexGap,
} from "../lib/corra-ingest.mjs";
import { readJson } from "../lib/io.mjs";
import { PATHS } from "../lib/paths.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function impliedAnnualizedFromMonthly(r) {
  return Math.pow(1 + r, 12) - 1;
}

async function main() {
  const report = {
    generatedAt: new Date().toISOString(),
    libra: {},
    corra: {},
    overlap: {},
    classifications: {
      exactSourceReconciliation: [],
      methodologyReconstruction: [],
      externalReturnComparison: [],
      reasonablenessChecks: [],
    },
  };

  const libraPath = defaultLibraTbillSourcePath(PATHS.sources);
  const parsed = await loadLibraTbillIndexFromFile(libraPath);
  const recon = reconcileReturnsToIndexLevels(parsed.indexLevels, parsed.monthlyReturns);
  report.libra = {
    sourceFile: path.relative(repoRoot, libraPath).replace(/\\/g, "/"),
    firstIndexDay: parsed.indexLevels[0]?.day,
    lastIndexDay: parsed.indexLevels[parsed.indexLevels.length - 1]?.day,
    indexObservationCount: parsed.indexLevels.length,
    monthlyReturnCount: parsed.monthlyReturns.length,
    firstReturnMonth: parsed.monthlyReturns[0]?.month,
    lastReturnMonth: parsed.monthlyReturns[parsed.monthlyReturns.length - 1]?.month,
    missingIndexMonths: parsed.missingIndexMonths,
    excludedSingleMonthReturnPeriods: parsed.excludedSingleMonthReturnPeriods,
    multiMonthCumulativeReturns: parsed.multiMonthCumulativeReturns,
    april1947Return: parsed.monthlyReturns.find((row) => row.month === "1947-04")?.return ?? null,
    exactReturnReconciliation: recon,
  };
  report.classifications.exactSourceReconciliation.push(
    "Libra monthly returns vs consecutive ODS index levels (within float tolerance)"
  );

  const normalizedLibra = await readJson(
    path.join(PATHS.normalized, "libra-ca-3m-tbill-total-return-monthly.json")
  );
  const normReturns = normalizedLibra.data || [];
  const parsedByMonth = new Map(parsed.monthlyReturns.map((row) => [row.month, row.return]));
  let normMismatch = 0;
  for (const row of normReturns) {
    const expected = parsedByMonth.get(row.month);
    if (expected == null || Math.abs(expected - row.return) > 1e-12) normMismatch += 1;
  }
  report.libra.normalizedExportMatchesSource = {
    ok: normMismatch === 0 && normReturns.length === parsed.monthlyReturns.length,
    mismatches: normMismatch,
  };

  const boc3m = await readJson(path.join(PATHS.normalized, "boc-tbill-3m-yield-daily.json"));
  const monthEndYield = new Map(
    (boc3m.derived?.monthEndYield || []).map((row) => [row.month, row.value])
  );
  const overlapMonths = [];
  for (const row of parsed.monthlyReturns) {
    const y = monthEndYield.get(row.month);
    if (y == null) continue;
    overlapMonths.push({
      month: row.month,
      libraMonthlyReturn: row.return,
      impliedAnnualizedFromLibraMonthly: impliedAnnualizedFromMonthly(row.return),
      boc3mMonthEndAnnualizedYield: y,
    });
  }
  report.overlap.libraMonthlyReturnVsBoc3mMonthEndYield = {
    note:
      "Reasonableness only: BoC values are annualized yields, not realized 3-month T-bill holding-period returns.",
    sample: overlapMonths.filter((row) => row.month.endsWith("-01") || row.month.endsWith("-06")).slice(-10),
    observationPairs: overlapMonths.length,
  };
  report.classifications.reasonablenessChecks.push(
    "Libra monthly holding returns compared to BoC 3-month T-bill month-end annualized yields (not exact TR verification)"
  );

  const officialIndex = await fetchCorraCompoundedIndexDaily();
  const rates = await fetchCorraWeightedMeanRateDaily();
  const reconstructed = reconstructCorraIndexFromRates(rates);
  const gap = maxAbsoluteIndexGap(reconstructed, officialIndex);
  report.corra = {
    officialIndexFirstDay: officialIndex[0]?.day,
    officialIndexLastDay: officialIndex[officialIndex.length - 1]?.day,
    officialIndexCount: officialIndex.length,
    valetDailyRateCount: rates.length,
    valetDailyRateFirstDay: rates[0]?.day,
    illustrativeHistoricalDailyRateFrom1997: false,
    note:
      "Bank of Canada Valet CORRA_WEIGHTED_MEAN_RATE begins 2020-06-12; illustrative pre-2020 CORRA was not ingested as canonical history.",
    indexReconstructionFromPublishedRates: {
      ...gap,
      maxRelativeGap:
        gap.worstDay != null
          ? gap.maxAbsoluteGap /
            (officialIndex.find((row) => row.day === gap.worstDay)?.index ?? 1)
          : null,
      interpretation:
        "Exploratory reconstruction from CORRA_WEIGHTED_MEAN_RATE using preceding business-day rate and normalized decimal units. Official CORRA.COMPOUNDED.INDEX remains canonical.",
    },
  };
  report.classifications.methodologyReconstruction.push(
    "Exploratory CORRA index reconstruction from CORRA_WEIGHTED_MEAN_RATE (corrected rate alignment; not used for canonical monthly returns)"
  );

  const corraNorm = await readJson(
    path.join(PATHS.normalized, "boc-corra-monthly-compounded-return.json")
  );
  const corraParent = await readJson(
    path.join(PATHS.normalized, "boc-corra-compounded-index-daily.json")
  );
  const canonicalDaily = (corraParent.data || []).map((row) => ({ day: row.day, index: row.index }));
  const seriesLastDay = canonicalDaily[canonicalDaily.length - 1]?.day;
  const monthEnds = monthEndCorraIndexLevels(canonicalDaily);
  const { monthlyReturns: corraMonthly } = monthlyReturnsFromCorraIndex(monthEnds, { seriesLastDay });
  let corraMismatch = 0;
  for (const row of corraNorm.data || []) {
    const src = corraMonthly.find((item) => item.month === row.month);
    if (!src || Math.abs(src.return - row.return) > 1e-12) corraMismatch += 1;
  }
  report.corra.normalizedMonthlyMatchesIndexDerivation = {
    ok: corraMismatch === 0,
    mismatches: corraMismatch,
    firstReturnMonth: corraMonthly[0]?.month,
    lastReturnMonth: corraMonthly[corraMonthly.length - 1]?.month,
  };

  const libraByMonth = new Map(parsed.monthlyReturns.map((row) => [row.month, row.return]));
  const corraOverlap = [];
  for (const row of corraMonthly) {
    const libra = libraByMonth.get(row.month);
    if (libra == null) continue;
    corraOverlap.push({
      month: row.month,
      libra3mTbillMonthlyReturn: libra,
      corraOvernightCompoundedMonthlyReturn: row.return,
    });
  }
  report.overlap.libraVsCorraMonthlyReturns = {
    note:
      "Different instruments: rolling 3-month T-bill hold-to-maturity vs overnight repo compounded index.",
    months: corraOverlap.length,
    sample: corraOverlap.slice(0, 6).concat(corraOverlap.slice(-6)),
  };
  report.classifications.externalReturnComparison.push(
    "Libra 3-month T-bill monthly returns vs CORRA compounded monthly returns over 2020-07 onward"
  );

  const outDir = path.join(PATHS.reports);
  await mkdir(outDir, { recursive: true });
  const outPath = path.join(outDir, "canadian-cash-returns-validation.json");
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ ok: true, outPath }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});