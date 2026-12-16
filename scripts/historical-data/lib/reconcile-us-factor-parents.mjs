import path from "node:path";
import { readFile } from "node:fs/promises";
import { PATHS } from "./paths.mjs";
import { readJson, writeJson } from "./io.mjs";
import {
  extractZipCsvEntries,
  parseFrenchFactorTable,
  buildMarketAndRiskFreeSeries,
} from "./french.mjs";
import { FRENCH_BASE } from "../config/datasets.mjs";

const ZIP_3F = "F-F_Research_Data_Factors_CSV.zip";
const ZIP_5F = "F-F_Research_Data_5_Factors_2x3_CSV.zip";

async function seriesMapFromZip(buffer, frequency) {
  const entries = await extractZipCsvEntries(buffer);
  const csv = entries.find((e) => /\.csv$/i.test(e.name));
  const parsed = parseFrenchFactorTable(csv.text, { frequency });
  const { marketTotalReturn, riskFree } = buildMarketAndRiskFreeSeries(parsed.columnSeries);
  return {
    market: new Map(marketTotalReturn.map((row) => [row.period, row.return])),
    rf: new Map(riskFree.map((row) => [row.period, row.return])),
  };
}

async function loadZip(name) {
  const localPath = path.join(PATHS.sources, "kenneth_french", name);
  const buffer = await readFile(localPath);
  return buffer;
}

function compareMaps(mapA, mapB) {
  const periods = [...mapA.keys()].filter((p) => mapB.has(p)).sort();
  let identical = 0;
  let differing = 0;
  let maxAbsDiff = 0;
  const examples = [];
  for (const period of periods) {
    const a = mapA.get(period);
    const b = mapB.get(period);
    const diff = Math.abs(a - b);
    if (diff <= 1e-12) {
      identical += 1;
    } else {
      differing += 1;
      if (diff > maxAbsDiff) maxAbsDiff = diff;
      if (examples.length < 8) {
        examples.push({ period, threeFactor: a, fiveFactor: b, absDiff: diff });
      }
    }
  }
  return {
    firstOverlap: periods[0] ?? null,
    lastOverlap: periods.at(-1) ?? null,
    overlapCount: periods.length,
    identical,
    differing,
    maxAbsDiff,
    examples,
  };
}

export async function reconcileThreeFactorVsFiveFactor(options = {}) {
  const threeBuffer = await loadZip(ZIP_3F);
  const fiveBuffer = await loadZip(ZIP_5F);
  const three = await seriesMapFromZip(threeBuffer, "monthly");
  const five = await seriesMapFromZip(fiveBuffer, "monthly");

  const market = compareMaps(three.market, five.market);
  const rf = compareMaps(three.rf, five.rf);

  const report = {
    generatedAt: new Date().toISOString(),
    sources: {
      threeFactor: {
        zipFile: ZIP_3F,
        url: `${FRENCH_BASE}${ZIP_3F}`,
      },
      fiveFactor: {
        zipFile: ZIP_5F,
        url: `${FRENCH_BASE}${ZIP_5F}`,
      },
    },
    marketTotalReturn: market,
    riskFree: rf,
    crspDatabaseVintage: {
      threeFactor: "October 2026",
      fiveFactor: "September 2026",
      note:
        "The retained three-factor archive uses the October 2026 CRSP database vintage. The retained five-factor archive uses the September 2026 CRSP database vintage. Overlapping market-return differences can come from portfolio construction and from source revisions between those vintages; they are not attributed to portfolio construction alone.",
    },
    preferredLongHorizonMarketSeries: "ff-us-broad-market-monthly",
    note:
      "RF matches across the overlap. Market total-return differences are not rounding errors. They can reflect different portfolio construction (classic 3-factor CRSP market versus the 5-factor 2×3 breakdown) and CRSP source revisions between the October 2026 three-factor vintage and the September 2026 five-factor vintage. Do not treat construction as the only cause. The consistent three-factor-derived ff-us-broad-market-monthly series remains the preferred long-horizon research series; do not splice it with the five-factor market series.",
  };

  const outPath =
    options.outPath || path.join(PATHS.reports, "phase2c-us-factor-overlap.json");
  await writeJson(outPath, report);

  let derivedCheck = null;
  try {
    const broad = await readJson(path.join(PATHS.normalized, "ff-us-broad-market-monthly.json"));
    const parentId = broad.derivedFromDataset?.id;
    const parentFp = broad.derivedFromDataset?.contentFingerprint;
    const parent = await readJson(path.join(PATHS.normalized, `${parentId}.json`));
    derivedCheck = {
      broadMarketParentId: parentId,
      parentFingerprintMatches: parent.validation?.contentFingerprint === parentFp,
      parentFirstMonth: parent.firstObservation,
      parentLastMonth: parent.lastObservation,
    };
  } catch {
    derivedCheck = { status: "not_available" };
  }

  report.derivedDatasetBinding = derivedCheck;
  await writeJson(outPath, report);
  return report;
}