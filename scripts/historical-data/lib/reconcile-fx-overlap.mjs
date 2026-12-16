import path from "node:path";
import { PATHS } from "./paths.mjs";
import { readJson, writeJson } from "./io.mjs";
import { parseStatCanFxSeries } from "./statcan-fx-ingest.mjs";
import { DATASET_DEFINITIONS } from "../config/datasets.mjs";

function monthEndMapFromDerived(derived) {
  return new Map((derived?.monthEnd || []).map((row) => [row.month, row]));
}

export async function reconcileFxStatCanOverlap(datasetId, options = {}) {
  const dataset = DATASET_DEFINITIONS.find((d) => d.id === datasetId);
  if (!dataset || dataset.parser !== "boc_fx") {
    throw new Error(`Not a BoC FX dataset: ${datasetId}`);
  }
  const match = /^fx-([a-z]{3})-cad-daily$/i.exec(datasetId);
  const currencyCode = match[1].toUpperCase();

  const normalized = await readJson(path.join(PATHS.normalized, `${datasetId}.json`));
  const statcan = await parseStatCanFxSeries(currencyCode);

  const valetMonthEnd = monthEndMapFromDerived(normalized.derived);
  const overlapMonths = (statcan.monthEnd || [])
    .map((row) => row.month)
    .filter((month) => valetMonthEnd.has(month) && month >= "2017-01" && month <= "2017-12");

  const comparisons = [];
  for (const month of overlapMonths) {
    const statcanEnd = statcan.monthEnd.find((row) => row.month === month)?.value;
    const statcanAvg = statcan.monthlyAvg.find((row) => row.month === month)?.value;
    const merged = valetMonthEnd.get(month);
    comparisons.push({
      month,
      statcanMonthEnd: statcanEnd ?? null,
      statcanMonthlyAvg: statcanAvg ?? null,
      normalizedMonthEnd: merged?.value ?? null,
      normalizedMethod: merged?.method ?? null,
      normalizedSourceSegment: merged?.sourceSegment ?? "bank_of_canada_valet",
      absDiffVsStatcanMonthEnd:
        statcanEnd != null && merged?.value != null ? Math.abs(merged.value - statcanEnd) : null,
    });
  }

  return {
    datasetId,
    currencyCode,
    overlapMonthCount: overlapMonths.length,
    comparisons,
    transitionMonth: normalized.fxTransitionMonth ?? null,
    sourceHistory: normalized.sourceHistory ?? null,
  };
}

export async function reconcileAllFxOverlaps(options = {}) {
  const ids = DATASET_DEFINITIONS.filter((d) => d.parser === "boc_fx").map((d) => d.id);
  const results = [];
  for (const id of ids) {
    if (options.datasetId && options.datasetId !== id) continue;
    try {
      results.push(await reconcileFxStatCanOverlap(id));
    } catch (error) {
      results.push({ datasetId: id, error: error.message });
    }
  }
  const outPath = options.outPath || path.join(PATHS.reports, "phase2c-fx-overlap.json");
  await writeJson(outPath, { generatedAt: new Date().toISOString(), results });
  return results;
}