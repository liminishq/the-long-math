import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  loadLibraTbillIndexFromFile,
  defaultLibraTbillSourcePath,
  reconcileReturnsToIndexLevels,
  parseOdsCellFromAttributes,
} from "../scripts/historical-data/lib/libra-tbill-ingest.mjs";
import {
  monthEndCorraIndexLevels,
  monthlyReturnsFromCorraIndex,
  reconstructCorraIndexFromRates,
  corraMonthCompletionStatus,
  corraRateAnnualizedDecimal,
  lastCalendarDayOfMonth,
} from "../scripts/historical-data/lib/corra-ingest.mjs";
import { validateNormalizedDataset } from "../scripts/historical-data/lib/validation.mjs";
import { compoundReturns } from "../lib/market-index-data.js";
import {
  calculatorExportContentFingerprint,
  payloadContentFingerprint,
} from "../scripts/historical-data/lib/publication-gate.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcesDir = path.join(projectRoot, "data/historical/sources");
const normalizedDir = path.join(projectRoot, "data/historical/normalized");
const calculatorDir = path.join(projectRoot, "assets/data/historical/calculator");

test("ODS float cells use office:value not displayed text", () => {
  const attrs = ' office:value-type="float" office:value="12.271" calcext:value-type="float"';
  assert.equal(parseOdsCellFromAttributes(attrs, "12.27"), "12.271");
  const parsed = parseOdsCellFromAttributes(
    ' office:value-type="float" office:value="12.267"',
  );
  assert.equal(Number(parsed), 12.267);
});

test("Libra ODS April 1947 return uses underlying numeric precision", async () => {
  const sourcePath = defaultLibraTbillSourcePath(sourcesDir);
  const parsed = await loadLibraTbillIndexFromFile(sourcePath);
  const apr1947 = parsed.monthlyReturns.find((row) => row.month === "1947-04");
  assert.ok(apr1947);
  assert.ok(Math.abs(apr1947.return - 0.0003260780957039522) < 1e-15);
  assert.notEqual(apr1947.return, 0);
});

test("Libra coverage, nonconsecutive month-ends and excluded periods", async () => {
  const parsed = await loadLibraTbillIndexFromFile(defaultLibraTbillSourcePath(sourcesDir));
  assert.equal(parsed.indexLevels.length, 945);
  assert.equal(parsed.monthlyReturns.length, 943);
  assert.equal(parsed.monthlyReturns[0].month, "1947-04");
  assert.equal(parsed.monthlyReturns.at(-1).month, "2025-12");
  assert.deepEqual(parsed.missingIndexMonths, ["2024-12"]);
  assert.ok(parsed.excludedSingleMonthReturnPeriods.includes("2024-12"));
  assert.ok(parsed.excludedSingleMonthReturnPeriods.includes("2025-01"));
  assert.equal(parsed.multiMonthCumulativeReturns.length, 1);
  const span = parsed.multiMonthCumulativeReturns[0];
  assert.equal(span.fromMonth, "2024-11");
  assert.equal(span.toMonth, "2025-01");
  assert.ok(Math.abs(span.return - 0.00600444934) < 1e-8);
  const recon = reconcileReturnsToIndexLevels(parsed.indexLevels, parsed.monthlyReturns);
  assert.equal(recon.ok, true);
});

test("CORRA completed monthly returns exclude incomplete December 2026", () => {
  const daily = [
    { day: "2026-10-30", index: 117.3 },
    { day: "2026-11-30", index: 117.5 },
    { day: "2026-12-16", index: 117.9 },
  ];
  const monthEnds = monthEndCorraIndexLevels(daily);
  const dec = monthEnds.find((row) => row.day.startsWith("2026-12"));
  assert.equal(corraMonthCompletionStatus(dec, { seriesLastDay: "2026-12-16" }).complete, false);
  const { monthlyReturns } = monthlyReturnsFromCorraIndex(monthEnds, { seriesLastDay: "2026-12-16" });
  assert.equal(monthlyReturns.at(-1)?.month, "2026-11");
  assert.equal(daily.filter((row) => row.day.startsWith("2026-12")).length, 1);
  assert.equal(lastCalendarDayOfMonth("2026-12"), "2026-12-31");
});

test("CORRA rate reconstruction uses preceding rate and normalized decimals", () => {
  const rates = [
    {
      day: "2020-06-12",
      valueRaw: 0.2331,
      value: 0.002331,
      originalUnits: "percent_annualized",
      normalizedUnits: "decimal_annualized_yield",
    },
    {
      day: "2020-06-15",
      valueRaw: 0.22,
      value: 0.0022,
      originalUnits: "percent_annualized",
      normalizedUnits: "decimal_annualized_yield",
    },
  ];
  assert.equal(corraRateAnnualizedDecimal(rates[0]), 0.002331);
  const rebuilt = reconstructCorraIndexFromRates(rates, { startDay: "2020-06-12" });
  const expected = 100 * (1 + (0.002331 * 3) / 365);
  assert.ok(Math.abs(rebuilt[1].index - expected) < 1e-9);
});

test("Canadian cash normalized datasets validate when present", async () => {
  const ids = [
    "libra-ca-3m-tbill-total-return-monthly",
    "boc-corra-compounded-index-daily",
    "boc-corra-monthly-compounded-return",
  ];
  for (const id of ids) {
    const raw = await readFile(path.join(normalizedDir, `${id}.json`), "utf8");
    const payload = JSON.parse(raw);
    const validation = validateNormalizedDataset(payload);
    assert.equal(validation.ok, true, `${id}: ${validation.errors.join("; ")}`);
  }
});

test("CORRA canonical monthly export has 77 completed observations", async () => {
  const corra = JSON.parse(
    await readFile(path.join(normalizedDir, "boc-corra-monthly-compounded-return.json"), "utf8")
  );
  assert.equal(corra.data.length, 77);
  assert.equal(corra.firstObservation, "2020-07");
  assert.equal(corra.lastObservation, "2026-11");
  assert.ok(corra.derived.incompleteMonthToDate?.some((row) => row.month === "2026-12"));
});

test("Calculator export fingerprints match regenerated payloads", async () => {
  const exports = [
    {
      id: "calc-libra-ca-3m-tbill-monthly",
      parent: "libra-ca-3m-tbill-total-return-monthly",
    },
    {
      id: "calc-boc-corra-monthly-compounded-return",
      parent: "boc-corra-monthly-compounded-return",
    },
  ];
  const manifest = JSON.parse(
    await readFile(path.join(projectRoot, "assets/data/historical/calculator-manifest.json"), "utf8")
  );
  for (const spec of exports) {
    const calc = JSON.parse(await readFile(path.join(calculatorDir, `${spec.id}.json`), "utf8"));
    const parent = JSON.parse(await readFile(path.join(normalizedDir, `${spec.parent}.json`), "utf8"));
    const fp = calculatorExportContentFingerprint(calc);
    const entry = manifest.datasets.find((row) => row.exportId === spec.id);
    assert.equal(entry.contentFingerprint, fp);
    assert.equal(calc.validation.contentFingerprint, fp);
    assert.equal(calc.parentContentFingerprint, parent.validation.contentFingerprint);
    assert.equal(calc.data.length, parent.data.length);
  }
});

test("Libra annual return compounds from monthly observations for complete years", async () => {
  const libra = JSON.parse(
    await readFile(path.join(normalizedDir, "libra-ca-3m-tbill-total-return-monthly.json"), "utf8")
  );
  const year = "2019";
  const months = libra.data.filter((row) => row.month.startsWith(`${year}-`));
  assert.equal(months.length, 12);
  const firstIdx = libra.derived.indexLevels.find((row) => row.day === "2018-12-31");
  const lastIdx = libra.derived.indexLevels.find((row) => row.day === "2019-12-31");
  assert.ok(firstIdx && lastIdx);
  const fromIndex = lastIdx.index / firstIdx.index - 1;
  const fromMonthly = compoundReturns(months.map((row) => row.return));
  assert.ok(Math.abs(fromIndex - fromMonthly) < 1e-9);
});

// tableRowsFromOdsContentXml is not exported - test via inline if needed; export for test only optional
// Remove import tableRowsFromOdsContentXml if not exported