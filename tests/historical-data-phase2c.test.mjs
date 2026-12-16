import assert from "node:assert/strict";
import { test } from "node:test";
import {
  convertCadPerForeignToForeignPerCad,
  crossRateFromCadQuotes,
  convertWithCadQuote,
  cadReturnFromUsdReturn,
} from "../lib/historical-data.js";
import { mergeStatCanWithBocDaily } from "../scripts/historical-data/lib/fx-extended.mjs";
import { parseStatCanFxSeries } from "../scripts/historical-data/lib/statcan-fx-ingest.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const statcanZip = path.join(root, "data/historical/sources/statcan-fx-10100009.zip");

test("inverse CAD quote conversion", () => {
  const cadPerUsd = 1.35;
  assert.ok(Math.abs(convertCadPerForeignToForeignPerCad(cadPerUsd) - 1 / 1.35) < 1e-12);
});

test("cross-rate from CAD bilateral quotes", () => {
  const gbpPerUsd = crossRateFromCadQuotes(1.35, 1.8);
  assert.ok(Math.abs(gbpPerUsd - 1.35 / 1.8) < 1e-12);
});

test("round-trip currency conversion through CAD", () => {
  const cadPerGbp = 1.75;
  const amountGbp = 200;
  const cad = convertWithCadQuote(amountGbp, cadPerGbp, "foreign_to_cad");
  const gbpAgain = convertWithCadQuote(cad, cadPerGbp, "cad_to_foreign");
  assert.ok(Math.abs(gbpAgain - amountGbp) < 1e-9);
});

test("identity conversion rejects invalid rates", () => {
  assert.throws(() => convertWithCadQuote(100, 0, "foreign_to_cad"));
  assert.throws(() => crossRateFromCadQuotes(-1, 1.2));
});

test("CAD return from USD return worked example (21%)", () => {
  const usdReturn = 0.1;
  const cadReturn = cadReturnFromUsdReturn(usdReturn, 1.3, 1.43);
  assert.ok(Math.abs(cadReturn - 0.21) < 1e-12);
});

test("missing FX observations surface via conversion errors", () => {
  assert.throws(() => cadReturnFromUsdReturn(0.05, null, 1.3));
});

test("StatCan merge prefers BoC months when daily rows exist", async () => {
  const statcan = await parseStatCanFxSeries("USD", statcanZip);
  const bocDaily = [
    { day: "2017-01-03", value: 1.3221 },
    { day: "2017-01-31", value: 1.3012 },
    { day: "2017-02-15", value: 1.3100 },
    { day: "2017-02-28", value: 1.3288 },
  ];
  const merged = mergeStatCanWithBocDaily(statcan, bocDaily, { currencyCode: "USD" });
  const janEnd = merged.derived.monthEnd.find((row) => row.month === "2017-01");
  assert.ok(janEnd, "expected merged 2017-01 month-end row from BoC daily segment");
  assert.equal(janEnd.sourceSegment, undefined);
  assert.ok(Math.abs(janEnd.value - 1.3012) < 1e-9);
  const pre = merged.derived.monthEnd.find((row) => row.month === "1951-01");
  assert.ok(pre);
  assert.equal(pre.sourceSegment, "statcan_10100009");
});

test("historical month average is not treated as month-end observation", async () => {
  const statcan = await parseStatCanFxSeries("USD", statcanZip);
  const avg1950 = statcan.monthlyAvg.find((row) => row.month === "1950-10");
  const end1950 = statcan.monthEnd.find((row) => row.month === "1950-10");
  assert.notEqual(avg1950?.value, end1950?.value);
});