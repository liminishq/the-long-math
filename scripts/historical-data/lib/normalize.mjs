import path from "node:path";
import { readFile, access } from "node:fs/promises";
import { DATASET_DEFINITIONS, FRENCH_BASE, getDatasetById } from "../config/datasets.mjs";
import { PATHS, normalizedDirForOptions, refreshPaths } from "./paths.mjs";
import { writeJsonAtomic, sha256File, readJson } from "./io.mjs";
import { downloadToBuffer } from "./http.mjs";
import {
  extractZipCsvEntries,
  parseFrenchFactorTable,
  buildMarketAndRiskFreeSeries,
  portfolioColumnsToSeries,
} from "./french.mjs";
import {
  compoundDailyToMonthly,
  groupReturnsByCalendarYear,
  compoundMonthlyToAnnual,
} from "./returns.mjs";
import {
  fetchBocSeries,
  deriveFxAggregates,
  deriveYieldMonthly,
  deriveYieldAnnualSummaries,
  inferObservationCadence,
} from "./boc-valet.mjs";
import {
  ensureStatCanInterestZip,
  loadStatCanInterestCsvText,
  parseStatCanInterestRows,
  statcanInterestSourceMeta,
  DEFAULT_STATCAN_INTEREST_ZIP,
} from "./statcan-interest-ingest.mjs";
import { fetchFredCsv } from "./fred.mjs";
import {
  fetchBlsCpiMonthly,
  fetchStatCanCpiMonthly,
  loadStatCanCpiFromLocalZip,
  rederiveCpiFromIndexLevels,
} from "./cpi-ingest.mjs";
import { attachValidationStamp } from "./publication-gate.mjs";
import { parseStatCanFxSeries, STATCAN_FX_SERIES_LABELS } from "./statcan-fx-ingest.mjs";
import { mergeStatCanWithBocDaily } from "./fx-extended.mjs";
import {
  defaultLibraTbillSourcePath,
  loadLibraTbillIndexFromFile,
  reconcileReturnsToIndexLevels,
  LIBRA_TBILL_SOURCE_URL,
} from "./libra-tbill-ingest.mjs";
import {
  CORRA_SOURCE_HISTORY,
  fetchCorraCompoundedIndexDaily,
  monthEndCorraIndexLevels,
  monthlyReturnsFromCorraIndex,
  corraMonthCompletionStatus,
} from "./corra-ingest.mjs";

function periodFieldForFrequency(frequency) {
  return frequency === "daily" ? "day" : "month";
}

function observationRange(data, frequency) {
  const periodField = periodFieldForFrequency(frequency);
  let rows = [];
  if (Array.isArray(data)) {
    rows = data;
  } else if (data && typeof data === "object") {
    const firstKey = Object.keys(data).find((key) => Array.isArray(data[key]) && data[key].length);
    if (firstKey) rows = data[firstKey];
  }
  if (!rows.length) return { first: null, last: null, count: bodyCount(data) };
  return {
    first: rows[0],
    last: rows[rows.length - 1],
    count: bodyCount(data),
  };
}

function bodyCount(data) {
  if (Array.isArray(data)) return data.length;
  if (data && typeof data === "object") {
    const lengths = Object.values(data)
      .filter(Array.isArray)
      .map((rows) => rows.length);
    return lengths.length ? Math.min(...lengths) : 0;
  }
  return 0;
}

function wrapEnvelope(dataset, body) {
  const { first, last, count } = observationRange(body.data, dataset.frequency);
  const periodField = periodFieldForFrequency(dataset.frequency);
  return {
    schemaVersion: 1,
    datasetId: dataset.id,
    category: dataset.category,
    assetClass: dataset.assetClass,
    type: dataset.type,
    frequency: dataset.frequency,
    currency: dataset.currency,
    returnType: body.returnType,
    nameEn: dataset.nameEn,
    nameFr: dataset.nameFr,
    financialClassification: dataset.financialClassification ?? body.financialClassification ?? null,
    source: dataset.source,
    orientation: dataset.orientation,
    quote: dataset.quote,
    notCommercialIndex: dataset.notCommercialIndex,
    retrievalTimestamp: new Date().toISOString(),
    firstObservation: first?.[periodField] || first?.period || first?.month || first?.day || null,
    lastObservation: last?.[periodField] || last?.period || last?.month || last?.day || null,
    observationCount: body.observationCount ?? count,
    nativeSourceFrequency:
      dataset.nativeSourceFrequency ??
      dataset.expectedSourceCadence ??
      (dataset.frequency === "daily" ? "daily" : dataset.frequency),
    canonicalStorageFrequency: dataset.frequency,
    ...body,
  };
}

async function loadFrenchZip(dataset, options = {}) {
  const localPath = path.join(PATHS.sources, "kenneth_french", dataset.zipFile);
  let buffer;
  try {
    buffer = await readFile(localPath);
  } catch (error) {
    if (options.localOnly) {
      throw new Error(`Retained French source missing: ${localPath}`);
    }
    const url = `${FRENCH_BASE}${dataset.zipFile}`;
    buffer = await downloadToBuffer(url);
  }
  const entries = await extractZipCsvEntries(buffer);
  const preferred = entries.find((entry) => /\.csv$/i.test(entry.name));
  if (!preferred) throw new Error(`No CSV in ${dataset.zipFile}`);
  return { text: preferred.text, sourcePath: localPath };
}

async function normalizeFrenchFactors(dataset, options = {}) {
  const { text } = await loadFrenchZip(dataset, options);
  const parsed = parseFrenchFactorTable(text, { frequency: dataset.frequency });
  if (parsed.duplicatePeriods?.length) {
    throw new Error(
      `French factor table contains duplicate periods (example: ${parsed.duplicatePeriods[0].column} ${parsed.duplicatePeriods[0].period})`
    );
  }
  const { marketTotalReturn, riskFree, mktRf } = buildMarketAndRiskFreeSeries(parsed.columnSeries);
  const periodField = periodFieldForFrequency(dataset.frequency);

  const marketRows = marketTotalReturn.map((row) => ({
    [periodField]: row.period,
    period: row.period,
    return: row.return,
  }));
  const rfRows = riskFree.map((row) => ({
    [periodField]: row.period,
    period: row.period,
    return: row.return,
  }));

  let annualFromMonthly = null;
  if (dataset.frequency === "monthly" && marketRows.length) {
    const byYear = groupReturnsByCalendarYear(
      marketRows.map((row) => ({ month: row.month, return: row.return }))
    );
    annualFromMonthly = compoundMonthlyToAnnual(byYear);
  }

  return wrapEnvelope(dataset, {
    returnType: "total_return",
    seriesType: "factor_bundle",
    methodology:
      "Market total return = (Mkt-RF + RF), each expressed in percentage points in source and stored as decimals.",
    data: {
      marketTotalReturn: marketRows,
      riskFree: rfRows,
      mktRf: mktRf.map((row) => ({ [periodField]: row.period, return: row.return })),
      factors: portfolioColumnsToSeries(
        Object.fromEntries(
          Object.entries(parsed.columnSeries).filter(([key]) => !["Mkt-RF", "RF"].includes(key.trim()))
        )
      ),
    },
    derived: annualFromMonthly ? { calendarYearMarketReturns: annualFromMonthly } : undefined,
    observationCount: marketRows.length,
  });
}

async function normalizeFrenchPortfolios(dataset, options = {}) {
  const { text } = await loadFrenchZip(dataset, options);
  const parsed = parseFrenchFactorTable(text, { frequency: dataset.frequency });
  const periodField = periodFieldForFrequency(dataset.frequency);
  const portfolios = portfolioColumnsToSeries(parsed.columnSeries);
  const mapped = {};
  for (const [name, rows] of Object.entries(portfolios)) {
    mapped[name] = rows.map((row) => ({
      [periodField]: row.period,
      return: row.return,
    }));
  }
  const counts = Object.values(mapped).map((rows) => rows.length);
  return wrapEnvelope(dataset, {
    returnType: "total_return",
    seriesType: "research_portfolios",
    data: mapped,
    observationCount: counts.length ? Math.min(...counts) : 0,
  });
}

function currencyCodeFromFxDataset(dataset) {
  const match = /^fx-([a-z]{3})-cad-daily$/i.exec(dataset.id);
  return match ? match[1].toUpperCase() : null;
}

/**
 * A currency with no StatCan mapping may use Bank of Canada observations alone.
 * A mapped currency whose historical file cannot be read must not be replaced by that shorter series.
 */
export function resolveStatCanFxMergePlan({ currencyCode, readError = null, statcanResult = null }) {
  const mapped = Boolean(currencyCode && STATCAN_FX_SERIES_LABELS[currencyCode]);
  if (!mapped) {
    return { action: "modern_only", reason: "not_mapped_in_statcan_table" };
  }
  if (readError) {
    return {
      action: "fail",
      reason: "historical_source_unreadable",
      message: `Required historical StatCan FX source for ${currencyCode} could not be read (${readError.message || readError}). Refusing to replace extended history with a shorter Bank of Canada-only series. Last-known-good canonical history is left unchanged.`,
    };
  }
  const historicalRows = (statcanResult?.monthlyAvg?.length || 0) + (statcanResult?.monthEnd?.length || 0);
  if (!statcanResult?.available || historicalRows === 0) {
    return {
      action: "fail",
      reason: statcanResult?.reason || "historical_source_unavailable",
      message: `Required historical StatCan FX source for ${currencyCode} did not yield historical observations (${statcanResult?.reason || "empty"}). Refusing to discard historical coverage.`,
    };
  }
  return { action: "merge", reason: "historical_source_loaded" };
}

export async function buildExtendedBocFxPayload(dataset, bocDailyRows, options = {}) {
  const currencyCode = currencyCodeFromFxDataset(dataset);
  const loadStatCan = options.loadStatCanFxSeries || parseStatCanFxSeries;
  const planPreview = resolveStatCanFxMergePlan({ currencyCode });
  let merged = null;
  if (planPreview.action !== "modern_only") {
    let statcanResult = null;
    let readError = null;
    try {
      statcanResult = await loadStatCan(currencyCode);
    } catch (error) {
      readError = error;
    }
    const plan = resolveStatCanFxMergePlan({ currencyCode, readError, statcanResult });
    if (plan.action === "fail") {
      throw new Error(plan.message);
    }
    if (plan.action === "merge") {
      merged = mergeStatCanWithBocDaily(statcanResult, bocDailyRows, { currencyCode });
    }
  }
  if (!merged) {
    const observationCadence = bocDailyRows.observationCadence ?? "daily";
    const aggregates = deriveFxAggregates(bocDailyRows);
    return {
      observationCadence,
      data: bocDailyRows.map((row) => ({
        day: row.day,
        value: row.value,
        sourceSegment: "bank_of_canada_valet",
        observationKind: "indicative_spot_daily",
        originalFrequency: "daily",
      })),
      derived: aggregates,
      sourceHistory: [
        {
          segment: "bank_of_canada_valet",
          organization: "Bank of Canada",
          url: "https://www.bankofcanada.ca/valet/",
        },
      ],
    };
  }
  const observationCadence = inferObservationCadence(merged.daily.map((row) => row.day));
  const monthlyPlaceholders = merged.daily.filter((row) => row.originalFrequency === "monthly").length;
  const dailyObservations = merged.daily.filter((row) => row.originalFrequency === "daily").length;
  return {
    observationCadence,
    mixedFrequencyCanonical: monthlyPlaceholders > 0 && dailyObservations > 0,
    dataFrequencyProfile: {
      canonicalDatasetIdSuffix: "daily",
      storedDailyRowCount: merged.daily.length,
      trueDailyObservationCount: dailyObservations,
      monthlyDerivedDailyPlaceholderCount: monthlyPlaceholders,
      note:
        "Identifier ends in -daily but rows include StatCan monthly month-end placeholders before BoC Valet daily coverage. Use calculator fx_* exports for frequency-specific series.",
    },
    data: merged.daily,
    derived: merged.derived,
    sourceHistory: merged.sourceHistory,
    fxTransitionMonth: merged.transitionMonth,
  };
}

async function normalizeBocFx(dataset, options = {}) {
  let bocDaily;
  if (options.localOnly) {
    const existing = await readCanonicalPayload(dataset.id);
    bocDaily = (existing.data || []).filter(
      (row) => row.sourceSegment === "bank_of_canada_valet" || row.sourceSegment == null
    );
    if (!bocDaily.length) {
      bocDaily = existing.data || [];
    }
    bocDaily = bocDaily.map((row) => ({ day: row.day, value: row.value }));
    bocDaily.sort((a, b) => (a.day < b.day ? -1 : 1));
  } else {
    bocDaily = await fetchBocSeries(dataset.seriesId, { seriesKind: "fx" });
  }
  const body = await buildExtendedBocFxPayload(dataset, bocDaily);
  return wrapEnvelope(dataset, {
    type: "exchange_rate",
    orientation: "CAD_per_unit_foreign",
    observationCadence: body.observationCadence,
    mixedFrequencyCanonical: body.mixedFrequencyCanonical ?? false,
    dataFrequencyProfile: body.dataFrequencyProfile ?? null,
    sourceHistory: body.sourceHistory,
    fxTransitionMonth: body.fxTransitionMonth,
    data: body.data,
    derived: body.derived,
    observationCount: body.data.length,
  });
}

function yieldDerivedFromMonthEnd(monthEndYield) {
  const annual = deriveYieldAnnualSummaries(monthEndYield);
  return {
    monthEndYield,
    yearEndYield: annual.yearEnd,
    yearAverageYield: annual.yearAvg,
    yearMinimumYield: annual.yearMin,
    yearMaximumYield: annual.yearMax,
    partialCalendarYears: annual.partialCalendarYears,
  };
}

export function buildYieldDerivedFromDailyRows(dailyPercentRows, cadence) {
  if (typeof cadence !== "string" || cadence.length === 0) {
    throw new TypeError(
      "buildYieldDerivedFromDailyRows expects a cadence string such as 'daily' or 'weekly'"
    );
  }
  const monthly = deriveYieldMonthly(dailyPercentRows, { cadence });
  return yieldDerivedFromMonthEnd(monthly);
}

async function normalizeBocYield(dataset) {
  const daily = await fetchBocSeries(dataset.seriesId, { seriesKind: "yield" });
  const observationCadence =
    dataset.expectedSourceCadence ||
    daily.observationCadence ||
    inferObservationCadence(daily.map((row) => row.day));
  const derived = buildYieldDerivedFromDailyRows(daily, observationCadence);
  return wrapEnvelope(dataset, {
    observationCadence,
    expectedSourceCadence: dataset.expectedSourceCadence ?? observationCadence,
    frequencyNote: dataset.frequencyNote ?? null,
    data: daily.map((row) => ({
      day: row.day,
      value: row.value / 100,
      originalUnits: "percent_annualized",
      normalizedUnits: "decimal_annualized_yield",
      notHoldingPeriodReturn: true,
    })),
    derived,
    observationCount: daily.length,
    sourceSeriesId: dataset.seriesId,
    discontinuedValetSeriesId: dataset.discontinuedValetSeriesId ?? null,
  });
}

async function normalizeBocMonthlyReferenceRate(dataset) {
  const rows = await fetchBocSeries(dataset.seriesId, { seriesKind: "yield" });
  const rowMethod = dataset.lendingFundsAdvanced
    ? "boc_month_end_volume_weighted_lending_rate"
    : "boc_monthly_reference_observation";
  const data = rows.map((row) => ({
    month: row.day.slice(0, 7),
    referenceDay: row.day,
    value: row.value / 100,
    originalUnits: "percent_annualized",
    normalizedUnits: "decimal_annualized_yield",
    notHoldingPeriodReturn: true,
    method: rowMethod,
  }));
  const monthEndYield = data.map((row) => ({
    month: row.month,
    value: row.value,
    completeness: "complete",
    lastObservationDay: row.referenceDay,
    samplingCadence: "monthly",
    originalUnits: row.originalUnits,
    normalizedUnits: row.normalizedUnits,
    notHoldingPeriodReturn: true,
    method: row.method,
  }));
  return wrapEnvelope(dataset, {
    data,
    derived: yieldDerivedFromMonthEnd(monthEndYield),
    observationCount: data.length,
    sourceSeriesId: dataset.seriesId,
    frequencyNote: dataset.frequencyNote ?? null,
  });
}

async function normalizeStatCanMonthlyInterest(dataset, options = {}) {
  const zipPath = options.sourcePath || (await ensureStatCanInterestZip());
  const text = await loadStatCanInterestCsvText(zipPath);
  const parsed = parseStatCanInterestRows(text, dataset.statcanRateLabel);
  const monthEndYield = parsed.map((row) => ({
    month: row.month,
    value: row.value,
    completeness: "complete",
    samplingCadence: "monthly",
    originalUnits: row.originalUnits,
    normalizedUnits: row.normalizedUnits,
    notHoldingPeriodReturn: true,
    method: row.method,
  }));
  return wrapEnvelope(dataset, {
    data: parsed,
    derived: yieldDerivedFromMonthEnd(monthEndYield),
    observationCount: parsed.length,
    sourceHistory: [statcanInterestSourceMeta()],
    statcanTableId: dataset.statcanTableId,
    statcanRateLabel: dataset.statcanRateLabel,
    frequencyNote: dataset.frequencyNote ?? null,
  });
}

async function normalizeFredMonthlyYield(dataset) {
  const rows = await fetchFredCsv(dataset.fredSeriesId);
  const rowMethod =
    dataset.fredPublishedMonthlyMethod === "observation"
      ? "fred_published_monthly_observation"
      : "fred_published_monthly_average";
  const data = rows.map((row) => ({
    month: row.day.slice(0, 7),
    value: row.value / 100,
    originalUnits: row.originalUnits,
    normalizedUnits: row.normalizedUnits,
    notHoldingPeriodReturn: true,
    samplingCadence: "monthly",
    method: rowMethod,
    observationConvention:
      rowMethod === "fred_published_monthly_average"
        ? "fred_published_monthly_average"
        : "fred_published_monthly_observation",
  }));
  const monthEndYield = data.map((row) => ({
    month: row.month,
    value: row.value,
    completeness: "complete",
    samplingCadence: "monthly",
    originalUnits: row.originalUnits,
    normalizedUnits: row.normalizedUnits,
    notHoldingPeriodReturn: true,
    method: row.method,
  }));
  return wrapEnvelope(dataset, {
    data,
    derived: yieldDerivedFromMonthEnd(monthEndYield),
    observationCount: data.length,
    fredSeriesId: dataset.fredSeriesId,
    frequencyNote: dataset.frequencyNote ?? null,
  });
}

async function normalizeFredYield(dataset) {
  const daily = await fetchFredCsv(dataset.fredSeriesId);
  const derived = buildYieldDerivedFromDailyRows(
    daily.map((row) => ({ day: row.day, value: row.value })),
    dataset.expectedSourceCadence || "daily"
  );
  return wrapEnvelope(dataset, {
    data: daily.map((row) => ({
      day: row.day,
      value: row.value / 100,
      originalUnits: row.originalUnits,
      normalizedUnits: row.normalizedUnits,
      notHoldingPeriodReturn: true,
    })),
    derived,
    observationCount: daily.length,
    fredSeriesId: dataset.fredSeriesId,
    expectedSourceCadence: dataset.expectedSourceCadence ?? "daily",
    frequencyNote: dataset.frequencyNote ?? null,
  });
}

export async function resolveParentDatasetPath(parentId, options = {}) {
  if (options.parentSource !== "canonical" && options.staging) {
    const stagingPath = path.join(PATHS.stagingNormalized, `${parentId}.json`);
    try {
      await access(stagingPath);
      return stagingPath;
    } catch {
      // Staging parent is not present; use the promoted canonical file.
    }
  }
  return path.join(PATHS.normalized, `${parentId}.json`);
}

async function normalizeLibraTbillTotalReturn(dataset, options = {}) {
  const sourcePath = options.sourcePath || defaultLibraTbillSourcePath(PATHS.sources);
  const parsed = await loadLibraTbillIndexFromFile(sourcePath);
  const reconciliation = reconcileReturnsToIndexLevels(parsed.indexLevels, parsed.monthlyReturns);
  if (!reconciliation.ok) {
    throw new Error(`Libra return reconciliation failed: ${reconciliation.errors.slice(0, 3).join("; ")}`);
  }
  const data = parsed.monthlyReturns.map((row) => ({
    month: row.month,
    return: row.return,
  }));
  return wrapEnvelope(dataset, {
    returnType: "risk_free_return",
    seriesType: "return",
    methodology:
      "Monthly holding-period return = current month-end total-return index / prior consecutive calendar month-end index − 1. ODS numeric cells use office:value precision. Nonconsecutive source month-ends do not produce single-month returns. Underlying index assumes equal allocation across outstanding 3-month Canada T-bills held to maturity, normalized to 100 at 1985-12-31.",
    sourceUrl: dataset.sourceUrl || LIBRA_TBILL_SOURCE_URL,
    sourceHistory: [
      {
        organization: "Libra Investment Management Inc.",
        url: LIBRA_TBILL_SOURCE_URL,
        researchPage: "https://libra-investments.com/re01.htm",
        inputSeries: [
          "Statistics Canada CANSIM V121760 (1947-03-13 through 1992-11-17)",
          "Statistics Canada CANSIM V121799 (1992-11-24 through 1993-12-28)",
          "Bank of Canada (1994-01-04 through present)",
        ],
        redistribution:
          "Public download is offered for research; explicit redistribution permission for third-party republication has not been confirmed.",
      },
    ],
    data,
    derived: {
      indexLevels: parsed.indexLevels.map((row) => ({ day: row.day, index: row.level })),
      methodologyNotes: parsed.methodologyParagraphs,
      indexNormalizationDate: "1985-12-31",
      indexNormalizationLevel: 100,
      firstIndexObservationDay: parsed.indexLevels[0]?.day ?? null,
      missingIndexMonths: parsed.missingIndexMonths,
      excludedSingleMonthReturnPeriods: parsed.excludedSingleMonthReturnPeriods,
      multiMonthCumulativeReturns: parsed.multiMonthCumulativeReturns,
      missingIndexNote:
        parsed.missingIndexMonths?.length > 0
          ? "Source index rows skip one or more calendar month-ends; no single-month return is assigned across missing months."
          : null,
    },
    observationCount: data.length,
  });
}

async function normalizeBocCorraIndex(dataset, options = {}) {
  let daily;
  if (options.localOnly) {
    const existing = await readCanonicalPayload(dataset.id);
    daily = existing.data || [];
  } else {
    daily = await fetchCorraCompoundedIndexDaily();
  }
  return wrapEnvelope(dataset, {
    type: "corra_compounded_index",
    seriesType: "index",
    methodology:
      "Official Bank of Canada CORRA Compounded Index; base value 100 on 2020-06-12. Index for business day i compounds prior CORRA over calendar days since prior business day.",
    sourceHistory: CORRA_SOURCE_HISTORY,
    data: daily.map((row) => ({
      day: row.day,
      index: row.index,
    })),
    derived: {
      monthEndLevels: monthEndCorraIndexLevels(daily).map((row) => ({
        day: row.day,
        index: row.index,
      })),
    },
    observationCount: daily.length,
  });
}

async function normalizeDerivedCorraMonthly(dataset, options = {}) {
  const parent = getDatasetById(dataset.derivedFrom);
  const parentPath = await resolveParentDatasetPath(parent.id, options);
  const parentPayload = await readJson(parentPath);
  if (!parentPayload.validation?.ok || !parentPayload.validation?.contentFingerprint) {
    throw new Error(
      `Parent dataset ${parent.id} must be validated and stamped before deriving ${dataset.id}`
    );
  }
  const dailyRows = parentPayload.data || [];
  const seriesLastDay = dailyRows.length ? dailyRows[dailyRows.length - 1].day : null;
  const monthEndLevels =
    parentPayload.derived?.monthEndLevels ||
    monthEndCorraIndexLevels(
      dailyRows.map((row) => ({ day: row.day, index: row.index }))
    );
  const enrichedMonthEnds = monthEndLevels.map((row) => ({
    ...row,
    month: row.month || row.day.slice(0, 7),
    completion: corraMonthCompletionStatus(row, { seriesLastDay }),
  }));
  const { monthlyReturns, skippedNonConsecutive } = monthlyReturnsFromCorraIndex(enrichedMonthEnds, {
    seriesLastDay,
  });
  const incompleteMonthEnds = enrichedMonthEnds.filter((row) => !row.completion.complete);
  const rows = monthlyReturns.map((row) => ({
    month: row.month,
    return: row.return,
  }));
  return wrapEnvelope(dataset, {
    returnType: "risk_free_return",
    seriesType: "return",
    methodology:
      "Completed-calendar-month holding-period return from official CORRA Compounded Index: ratio of last published business-day index values in consecutive completed months. Month-to-date months are excluded. Not annualized; business-day valuation does not imply exact calendar-month interest accrual.",
    derivedFromDataset: {
      id: parent.id,
      contentFingerprint: parentPayload.validation?.contentFingerprint ?? null,
      retrievalTimestamp: parentPayload.retrievalTimestamp ?? null,
      sourceFileChecksum: parentPayload.sourceFileChecksum ?? null,
    },
    data: rows,
    derived: {
      monthEndIndexBoundaries: enrichedMonthEnds.map((row) => ({
        month: row.month,
        day: row.day,
        index: row.index,
        completeness: row.completion.completeness,
      })),
      incompleteMonthToDate: incompleteMonthEnds.map((row) => ({
        month: row.month,
        lastPublishedDay: row.day,
        index: row.index,
        completeness: row.completion.completeness,
        calendarMonthEnd: row.completion.calendarMonthEnd,
      })),
      skippedNonConsecutiveMonths: skippedNonConsecutive,
    },
    observationCount: rows.length,
  });
}

async function normalizeDerivedFromFrench(dataset, options = {}) {
  const parent = getDatasetById(dataset.derivedFrom);
  const parentPath = await resolveParentDatasetPath(parent.id, options);
  const parentPayload = await readJson(parentPath);
  if (!parentPayload.validation?.ok || !parentPayload.validation?.contentFingerprint) {
    throw new Error(
      `Parent dataset ${parent.id} must be validated and stamped before deriving ${dataset.id}`
    );
  }
  const periodField = "month";
  const market = parentPayload.data?.marketTotalReturn || [];
  const rf = parentPayload.data?.riskFree || [];
  const toMonthRows = (rows) =>
    rows
      .map((row) => ({
        month: row.month || (row.day ? row.day.slice(0, 7) : null),
        return: row.return,
      }))
      .filter((row) => row.month && row.return != null);

  const rows =
    dataset.parser === "derived_market" ? toMonthRows(market) : toMonthRows(rf);

  return wrapEnvelope(dataset, {
    returnType: dataset.parser === "derived_market" ? "total_return" : "risk_free_return",
    seriesType: "return",
    parentTransition: dataset.parentTransition ?? null,
    derivedFromDataset: {
      id: parent.id,
      contentFingerprint: parentPayload.validation?.contentFingerprint ?? null,
      retrievalTimestamp: parentPayload.retrievalTimestamp ?? null,
      sourceFileChecksum: parentPayload.sourceFileChecksum ?? null,
    },
    data: rows,
    observationCount: rows.length,
  });
}

async function readCanonicalPayload(datasetId) {
  const parentPath = path.join(PATHS.normalized, `${datasetId}.json`);
  return readJson(parentPath);
}

async function renormalizeBocFxFromRetained(dataset) {
  return normalizeBocFx(dataset, { localOnly: true });
}

async function renormalizeBocYieldFromRetained(dataset) {
  const existing = await readCanonicalPayload(dataset.id);
  const daily = existing.data || [];
  const observationCadence =
    dataset.expectedSourceCadence || existing.expectedSourceCadence || existing.observationCadence || "daily";
  const derived = buildYieldDerivedFromDailyRows(
    daily.map((row) => ({
      day: row.day,
      value: row.originalUnits === "percent_annualized" ? row.value * 100 : row.value,
    })),
    dataset.expectedSourceCadence || existing.expectedSourceCadence || existing.observationCadence || "daily"
  );
  return wrapEnvelope(dataset, {
    observationCadence,
    expectedSourceCadence: dataset.expectedSourceCadence ?? existing.expectedSourceCadence ?? observationCadence,
    frequencyNote: dataset.frequencyNote ?? existing.frequencyNote ?? null,
    data: daily,
    derived,
    observationCount: daily.length,
  });
}

async function renormalizeFredYieldFromRetained(dataset) {
  const existing = await readCanonicalPayload(dataset.id);
  const daily = existing.data || [];
  const derived = buildYieldDerivedFromDailyRows(
    daily.map((row) => ({
      day: row.day,
      value:
        row.normalizedUnits === "decimal_annualized_yield" || row.originalUnits === "decimal_annualized_yield"
          ? row.value * 100
          : row.value,
    })),
    dataset.expectedSourceCadence || existing.expectedSourceCadence || "daily"
  );
  return wrapEnvelope(dataset, {
    data: daily,
    derived,
    observationCount: daily.length,
  });
}

async function renormalizeMonthlyYieldFromRetained(dataset) {
  const existing = await readCanonicalPayload(dataset.id);
  const monthEndYield =
    existing.derived?.monthEndYield ||
    (existing.data || []).map((row) => ({
      month: row.month,
      value: row.value,
      completeness: "complete",
      lastObservationDay: row.referenceDay ?? null,
      method: row.method ?? "retained_monthly",
      notHoldingPeriodReturn: true,
    }));
  return wrapEnvelope(dataset, {
    data: existing.data,
    derived: yieldDerivedFromMonthEnd(monthEndYield),
    observationCount: existing.data?.length ?? 0,
    frequencyNote: dataset.frequencyNote ?? existing.frequencyNote ?? null,
    sourceHistory: existing.sourceHistory ?? null,
  });
}

async function normalizeCpi(dataset, options = {}) {
  let payload;
  if (dataset.parser === "bls_cpi") {
    if (options.localOnly) {
      const existing = await readCanonicalPayload(dataset.id);
      payload = rederiveCpiFromIndexLevels(existing.data, {
        geography: existing.geography ?? "USA",
        sourceSeriesId: existing.sourceSeriesId ?? dataset.blsSeriesId,
        source: existing.source?.name ?? existing.source ?? "bls",
      });
    } else {
      payload = await fetchBlsCpiMonthly(dataset.blsSeriesId);
    }
  } else if (options.localOnly) {
    try {
      payload = await loadStatCanCpiFromLocalZip();
    } catch {
      const existing = await readCanonicalPayload(dataset.id);
      payload = rederiveCpiFromIndexLevels(existing.data, {
        geography: existing.geography ?? "CAN",
        sourceSeriesId: existing.sourceSeriesId ?? "1810000401",
        source: existing.source?.name ?? existing.source ?? "statistics_canada",
      });
    }
  } else {
    payload = await fetchStatCanCpiMonthly();
  }
  return wrapEnvelope(dataset, {
    type: "cpi_index",
    seriesType: "cpi",
    data: payload.data,
    derived: payload.derived,
    observationCount: payload.data.length,
    geography: payload.geography,
    sourceSeriesId: payload.sourceSeriesId,
  });
}

async function ensureParentDatasetMaterialized(dataset) {
  if (!dataset.derivedFrom) return;
  const canonicalParent = path.join(PATHS.normalized, `${dataset.derivedFrom}.json`);
  try {
    await access(canonicalParent);
  } catch {
    throw new Error(
      `Canonical parent ${dataset.derivedFrom} must exist before deriving ${dataset.id}`
    );
  }
}

export async function normalizeDataset(datasetId, options = {}) {
  refreshPaths();
  if (options.allowInvalid && !options.staging) {
    throw new Error(
      "allowInvalid is only permitted for diagnostic writes to staging (use --staging with --allow-invalid)"
    );
  }
  const dataset = getDatasetById(datasetId);
  if (dataset.derivedFrom) {
    await ensureParentDatasetMaterialized(dataset);
  }
  let payload;
  let sourcePath = options.sourcePath;
  switch (dataset.parser) {
    case "french_factors":
      payload = await normalizeFrenchFactors(dataset, options);
      break;
    case "french_portfolios":
      payload = await normalizeFrenchPortfolios(dataset, options);
      break;
    case "boc_fx":
      payload = await normalizeBocFx(dataset, options);
      break;
    case "boc_yield":
      payload = options.localOnly
        ? await renormalizeBocYieldFromRetained(dataset)
        : await normalizeBocYield(dataset);
      break;
    case "fred_yield":
      payload = options.localOnly
        ? await renormalizeFredYieldFromRetained(dataset)
        : await normalizeFredYield(dataset);
      break;
    case "fred_monthly_yield":
      payload = options.localOnly
        ? await renormalizeMonthlyYieldFromRetained(dataset)
        : await normalizeFredMonthlyYield(dataset);
      break;
    case "boc_monthly_reference_rate":
      payload = options.localOnly
        ? await renormalizeMonthlyYieldFromRetained(dataset)
        : await normalizeBocMonthlyReferenceRate(dataset);
      break;
    case "statcan_monthly_interest":
      payload = options.localOnly
        ? await renormalizeMonthlyYieldFromRetained(dataset)
        : await normalizeStatCanMonthlyInterest(dataset, options);
      break;
    case "statcan_cpi":
    case "bls_cpi":
      payload = await normalizeCpi(dataset, options);
      break;
    case "derived_market":
    case "derived_rf":
      payload = await normalizeDerivedFromFrench(dataset, options);
      break;
    case "libra_tbill_tr_index":
      payload = await normalizeLibraTbillTotalReturn(dataset, options);
      sourcePath = sourcePath || defaultLibraTbillSourcePath(PATHS.sources);
      break;
    case "boc_corra_index":
      payload = await normalizeBocCorraIndex(dataset, options);
      break;
    case "derived_corra_monthly":
      payload = await normalizeDerivedCorraMonthly(dataset, options);
      break;
    default:
      throw new Error(`Unsupported parser ${dataset.parser} for ${datasetId}`);
  }

  if (!sourcePath && dataset.source === "kenneth_french") {
    sourcePath = path.join(PATHS.sources, "kenneth_french", dataset.zipFile);
  }
  if (!sourcePath && dataset.parser === "boc_fx") {
    sourcePath = path.join(PATHS.sources, "statcan-fx-10100009.zip");
  }
  if (!sourcePath && dataset.parser === "statcan_monthly_interest") {
    sourcePath = DEFAULT_STATCAN_INTEREST_ZIP;
  }
  if (sourcePath) {
    try {
      payload.sourceFileChecksum = await sha256File(sourcePath);
    } catch {
      // optional when retained file unavailable
    }
  }

  const validation = attachValidationStamp(payload);
  if (!validation.ok) {
    if (options.allowInvalid && options.staging) {
      // diagnostic staging write only
    } else {
      throw new Error(`Validation failed for ${datasetId}: ${validation.errors.join("; ")}`);
    }
  }

  const outDir = normalizedDirForOptions(options);
  const outPath = path.join(outDir, `${datasetId}.json`);
  await writeJsonAtomic(outPath, payload);
  return { outPath, payload, validation };
}

export async function normalizeAll(options = {}) {
  const results = [];
  const order = topologicalSort(DATASET_DEFINITIONS);
  for (const dataset of order) {
    if (options.datasetId && dataset.id !== options.datasetId) continue;
    if (options.skipDerived && dataset.parser?.startsWith("derived")) continue;
    try {
      const result = await normalizeDataset(dataset.id, options);
      results.push({ id: dataset.id, ok: true, validation: result.validation });
    } catch (error) {
      results.push({ id: dataset.id, ok: false, error: error.message });
      if (!options.continueOnError) throw error;
    }
  }
  return results;
}

function topologicalSort(definitions) {
  const ids = new Set(definitions.map((d) => d.id));
  const remaining = [...definitions];
  const ordered = [];
  while (remaining.length) {
    const nextIndex = remaining.findIndex((d) => {
      if (!d.derivedFrom) return true;
      return ordered.some((o) => o.id === d.derivedFrom);
    });
    if (nextIndex < 0) throw new Error("Dataset dependency cycle detected");
    ordered.push(remaining.splice(nextIndex, 1)[0]);
  }
  return ordered.filter((d) => ids.has(d.id));
}