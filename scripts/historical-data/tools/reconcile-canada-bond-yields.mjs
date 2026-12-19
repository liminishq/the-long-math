#!/usr/bin/env node
/**
 * Compare business-daily BoC benchmark yields with Statistics Canada monthly selected benchmarks.
 * Writes audit-export/evidence/bond-yield-reconciliation.json and saves Valet responses.
 */
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { PATHS } from "../lib/paths.mjs";
import { readJson } from "../lib/io.mjs";
import { downloadToBuffer } from "../lib/http.mjs";
import { loadStatCanInterestCsvText, parseStatCanInterestRows } from "../lib/statcan-interest-ingest.mjs";

const SERIES = [
  {
    maturity: "2-year",
    datasetId: "boc-canada-bond-2y-yield-daily",
    valetSeriesId: "BD.CDN.2YR.DQ.YLD",
    discontinuedDailyVector: "V39051",
    discontinuedWeeklyVector: "V80691322",
    monthlyVector: "V122538",
    statcanLabel: "Selected Government of Canada benchmark bond yields: 2 year",
    statcanVector: "v122538",
  },
  {
    maturity: "5-year",
    datasetId: "boc-canada-bond-5y-yield-daily",
    valetSeriesId: "BD.CDN.5YR.DQ.YLD",
    discontinuedDailyVector: "V39053",
    discontinuedWeeklyVector: "V80691324",
    monthlyVector: "V122540",
    statcanLabel: "Selected Government of Canada benchmark bond yields: 5 year",
    statcanVector: "v122540",
  },
  {
    maturity: "10-year",
    datasetId: "boc-canada-bond-10y-yield-daily",
    valetSeriesId: "BD.CDN.10YR.DQ.YLD",
    discontinuedDailyVector: "V39055",
    discontinuedWeeklyVector: "V80691326",
    monthlyVector: "V122543",
    statcanLabel: "Selected Government of Canada benchmark bond yields: 10 years",
    statcanVector: "v122543",
  },
  {
    maturity: "long-term",
    datasetId: "boc-canada-bond-long-yield-daily",
    valetSeriesId: "BD.CDN.LONG.DQ.YLD",
    discontinuedDailyVector: "V39056",
    discontinuedWeeklyVector: "V80691327",
    monthlyVector: "V122544",
    statcanLabel: "Selected Government of Canada benchmark bond yields: long term",
    statcanVector: "v122544",
  },
];

function lastWednesday(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  const cursor = new Date(Date.UTC(year, monthNumber, 0));
  while (cursor.getUTCDay() !== 3) cursor.setUTCDate(cursor.getUTCDate() - 1);
  return cursor.toISOString().slice(0, 10);
}

async function valetStatus(seriesId) {
  const url = `https://www.bankofcanada.ca/valet/series/${encodeURIComponent(seriesId)}/json`;
  try {
    const buffer = await downloadToBuffer(url);
    const payload = JSON.parse(buffer.toString("utf8"));
    const detail = payload.seriesDetails?.[seriesId] || payload.seriesDetail?.[seriesId] || null;
    return { seriesId, available: true, label: detail?.label ?? null, description: detail?.description ?? null };
  } catch (error) {
    return { seriesId, available: false, error: error.message };
  }
}

const evidenceDir = path.join(PATHS.repoRoot, "audit-export", "evidence", "boc-valet-bonds");
await mkdir(evidenceDir, { recursive: true });
const csvText = await loadStatCanInterestCsvText();
const results = [];

for (const spec of SERIES) {
  const canonical = await readJson(path.join(PATHS.normalized, `${spec.datasetId}.json`));
  const url = `https://www.bankofcanada.ca/valet/observations/${encodeURIComponent(spec.valetSeriesId)}/json?start_date=2001-01-01`;
  const buffer = await downloadToBuffer(url);
  const rawName = `${spec.valetSeriesId}.json`;
  await writeFile(path.join(evidenceDir, rawName), buffer);
  const raw = JSON.parse(buffer.toString("utf8"));
  const observations = raw.observations || [];
  const byDay = new Map(
    observations.map((row) => [row.d, Number(row[spec.valetSeriesId]?.v) / 100])
  );
  const canonicalByDay = new Map(canonical.data.map((row) => [row.day, row.value]));
  let canonicalMatchesSource = 0;
  let canonicalDiffers = 0;
  for (const [day, value] of byDay) {
    const stored = canonicalByDay.get(day);
    if (stored == null) continue;
    if (Math.abs(stored - value) < 1e-12) canonicalMatchesSource += 1;
    else canonicalDiffers += 1;
  }
  const statcan = parseStatCanInterestRows(csvText, spec.statcanLabel);
  let wednesdayMatches = 0;
  let wednesdayDiffers = 0;
  let wednesdayMissingDaily = 0;
  const differences = [];
  for (const row of statcan) {
    if (row.month < "2001-01") continue;
    const wednesday = lastWednesday(row.month);
    const daily = byDay.get(wednesday);
    if (daily == null) {
      wednesdayMissingDaily += 1;
      continue;
    }
    const diff = Math.abs(daily - row.value);
    if (diff < 0.000000001) wednesdayMatches += 1;
    else {
      wednesdayDiffers += 1;
      if (differences.length < 12) {
        differences.push({
          month: row.month,
          lastWednesday: wednesday,
          valetDecimal: daily,
          statcanDecimal: row.value,
          absoluteDifference: diff,
        });
      }
    }
  }
  const monthlyVector = await valetStatus(spec.monthlyVector);
  const legacyDaily = await valetStatus(spec.discontinuedDailyVector);
  results.push({
    maturity: spec.maturity,
    canonicalDatasetId: spec.datasetId,
    currentValetSeriesId: spec.valetSeriesId,
    discontinuedDailyVector: spec.discontinuedDailyVector,
    discontinuedWeeklyVector: spec.discontinuedWeeklyVector,
    lookupPageMonthlyVector: spec.monthlyVector,
    statcanVector: spec.statcanVector,
    valetObservationCount: observations.length,
    canonicalObservationCount: canonical.observationCount,
    canonicalFirst: canonical.firstObservation,
    canonicalLast: canonical.lastObservation,
    canonicalMatchesFreshValet: canonicalDiffers === 0 && canonicalMatchesSource === observations.length,
    freshValetMatchesStored: canonicalMatchesSource,
    freshValetStoredDifferences: canonicalDiffers,
    statcanMonthlyCount: statcan.length,
    lastWednesdayComparison: {
      exactMatches: wednesdayMatches,
      differences: wednesdayDiffers,
      monthsWithoutThatWednesdayPrint: wednesdayMissingDaily,
      sampleDifferences: differences,
      note:
        "Compared the last Wednesday of each calendar month in the business-daily Valet series with the Statistics Canada monthly selected benchmark. This is not a last-business-day comparison.",
    },
    valetMonthlyVectorStatus: monthlyVector,
    legacyDailyVectorStatus: legacyDaily,
    november2026LastWednesday: byDay.get("2026-11-25") ?? null,
  });
  console.log(
    spec.maturity,
    "wed match",
    wednesdayMatches,
    "diff",
    wednesdayDiffers,
    "missing",
    wednesdayMissingDaily,
    "canonical",
    canonicalDiffers === 0 ? "matches valet" : "DIFFERS"
  );
}

const report = {
  generatedAt: new Date().toISOString(),
  sourcePage: "https://www.bankofcanada.ca/rates/interest-rates/lookup-bond-yields/",
  finding:
    "Legacy Valet vectors V39051, V39053, V39055 and V39056 return HTTP 404. The previously retained 10-year file was a weekly series whose November 2026 value was 0.0001 (0.01%), which does not match BD.CDN.10YR.DQ.YLD (3.65% on 2026-11-25) or Statistics Canada v122543. Canonical datasets were re-acquired from the current business-daily Valet series and were not relabeled in place.",
  maturities: results,
};

const outPath = path.join(PATHS.repoRoot, "audit-export", "evidence", "bond-yield-reconciliation.json");
await writeFile(outPath, JSON.stringify(report, null, 2));
console.log("wrote", outPath);
