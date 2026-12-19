import path from "node:path";
import { access, stat } from "node:fs/promises";
import { PATHS } from "./paths.mjs";
import { readJson } from "./io.mjs";
import { compoundReturns } from "./returns.mjs";
import { monthToOrdinal, ordinalToMonth } from "./dates.mjs";
import {
  assessExportEligibility,
  payloadContentFingerprint,
  calculatorExportContentFingerprint,
  assertDerivedParentConsistency,
} from "./publication-gate.mjs";
import { validateCalculatorFacingExport } from "./validation.mjs";

const COMPLETE_FX = new Set(["complete"]);

function slimProvenance(parent) {
  return {
    source: parent.source,
    sourceHistory: parent.sourceHistory ?? null,
    sourceFileChecksum: parent.sourceFileChecksum ?? null,
    retrievalTimestamp: parent.retrievalTimestamp ?? null,
    orientation: parent.orientation ?? null,
    notCommercialIndex: parent.notCommercialIndex ?? null,
    fxTransitionMonth: parent.fxTransitionMonth ?? null,
    mixedFrequencyCanonical: parent.mixedFrequencyCanonical ?? null,
    dataFrequencyProfile: parent.dataFrequencyProfile ?? null,
    parentTransition: parent.parentTransition ?? null,
    derivedFromDataset: parent.derivedFromDataset ?? null,
  };
}

function monthlyReturnRows(parent) {
  return (parent.data || []).map((row) => ({
    month: row.month,
    return: row.return,
  }));
}

function buildAnnualReturnsFromMonthly(monthlyRows, options = {}) {
  const byYear = new Map();
  for (const row of monthlyRows) {
    const year = row.month.slice(0, 4);
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push(row);
  }
  const completed = [];
  const partialCalendarYears = [];
  for (const year of [...byYear.keys()].sort()) {
    const rows = byYear.get(year).sort((a, b) => (a.month < b.month ? -1 : 1));
    const firstOrd = monthToOrdinal(rows[0].month);
    const lastOrd = monthToOrdinal(rows[rows.length - 1].month);
    const expectedMonths = lastOrd - firstOrd + 1;
    const isFullCalendarYear =
      rows.length === 12 &&
      rows[0].month.endsWith("-01") &&
      rows[rows.length - 1].month.endsWith("-12");
    const contiguous = rows.length === expectedMonths;
    const ret = compoundReturns(rows.map((r) => r.return));
    if (isFullCalendarYear && contiguous) {
      completed.push({ year, return: ret, completeness: "complete_calendar_year", monthCount: 12 });
    } else {
      partialCalendarYears.push({
        year,
        return: ret,
        completeness: "partial_calendar_year",
        monthCount: rows.length,
        firstMonth: rows[0].month,
        lastMonth: rows[rows.length - 1].month,
      });
    }
  }
  if (options.completedOnly) {
    return { data: completed, partialCalendarYears };
  }
  return {
    data: [...completed, ...partialCalendarYears],
    partialCalendarYears,
  };
}

function filterCompletedFxRows(rows) {
  return (rows || []).filter((row) => {
    if (row.completeness === "complete") return true;
    if (row.includeInHistoricalBacktests === true && row.completeness !== "month_to_date") {
      return true;
    }
    return false;
  });
}

function filterIncompleteFxRows(rows) {
  return (rows || []).filter(
    (row) =>
      row.completeness === "month_to_date" ||
      row.completeness === "year_to_date" ||
      row.includeInHistoricalBacktests === false
  );
}

const OFFICIAL_PARTIAL_ANNUAL_CPI = "incomplete_calendar_year_official_11_month_average";

export function splitAnnualCpiForCalculator(rows) {
  const data = [];
  const partialCalendarYears = [];
  for (const row of rows || []) {
    const exported = {
      year: row.year,
      index: row.index ?? row.value,
      completeness: row.completeness ?? null,
      monthsIncluded: row.monthsIncluded ?? undefined,
      monthCount: row.monthCount ?? row.monthsIncluded?.length ?? undefined,
      method: row.method ?? undefined,
      note: row.note ?? undefined,
      reference: row.reference ?? undefined,
    };
    if (row.completeness === "complete_calendar_year" || row.completeness === OFFICIAL_PARTIAL_ANNUAL_CPI) {
      data.push(exported);
    } else {
      partialCalendarYears.push(exported);
    }
  }
  return { data, partialCalendarYears };
}

function coverageFromData(data, periodField) {
  if (!data?.length) {
    return {
      firstObservation: null,
      lastObservation: null,
      lastCompletedObservation: null,
      observationCount: 0,
    };
  }
  const first = data[0][periodField];
  const last = data[data.length - 1][periodField];
  const completed = data.filter((row) => row.completeness !== "partial_calendar_year");
  const lastCompleted =
    completed.length > 0 ? completed[completed.length - 1][periodField] : last;
  return {
    firstObservation: first,
    lastObservation: last,
    lastCompletedObservation: lastCompleted,
    observationCount: data.length,
  };
}

export async function buildCalculatorExportPayload(definition) {
  if (definition.kind === "external_market_index") {
    const absPath = path.join(PATHS.repoRoot, definition.externalAssetPath);
    await access(absPath);
    const external = await readJson(absPath);
    const metadataPath = path.join(
      PATHS.repoRoot,
      "assets/data/market-indexes",
      definition.externalRegistryId,
      "metadata.json"
    );
    const metadata = await readJson(metadataPath);
    if (!metadata?.dataVersion || !metadata?.source?.sha256) {
      throw new Error(
        `Commercial index ${definition.externalRegistryId} is missing an identifiable source content version`
      );
    }
    if (metadata.validation?.status !== "validated") {
      throw new Error(`Commercial index ${definition.externalRegistryId} metadata is not validated`);
    }
    if (external.version && metadata.dataVersion && external.version !== metadata.dataVersion) {
      throw new Error(
        `Commercial series version ${external.version} does not match metadata dataVersion ${metadata.dataVersion}`
      );
    }
    const sourceContentVersion = {
      indexId: metadata.indexId,
      dataVersion: metadata.dataVersion,
      sourceSha256: metadata.source.sha256,
      sourceIdentifier: metadata.source.identifier ?? null,
      retrievalDate: metadata.source.retrievalDate ?? null,
      seriesVersion: external.version ?? metadata.dataVersion,
      seriesStatus: external.status ?? null,
    };
    const isAnnual = definition.id.endsWith("-annual");
    const rows = Array.isArray(external?.data) ? external.data : [];
    const data = isAnnual
      ? rows.map((row) => ({ year: row.year, return: row.return }))
      : rows.map((row) => ({ month: row.month, return: row.return }));
    return wrapExport(definition, null, {
      frequency: isAnnual ? "annual" : "monthly",
      units: "decimal_total_return",
      currency: metadata.currency ?? "USD",
      classification: "commercial_total_return_index",
      data,
      partialCalendarYears: [],
      coverage: coverageFromData(data, isAnnual ? "year" : "month"),
      provenance: {
        externalAssetPath: definition.externalAssetPath,
        externalRegistryId: definition.externalRegistryId,
        sourceStatus: external.status ?? null,
        sourceContentVersion,
      },
      parentContentFingerprint: metadata.source.sha256,
    });
  }

  const parentPath = path.join(PATHS.normalized, `${definition.parentDatasetId}.json`);
  const parent = await readJson(parentPath);
  const gate = await assessExportEligibility(parent, { normalizedDir: PATHS.normalized });
  if (!gate.eligible) {
    throw new Error(
      `Parent ${definition.parentDatasetId} not export-eligible: ${gate.reason}`
    );
  }
  const parentCheck = await assertDerivedParentConsistency(parent, PATHS.normalized);
  if (!parentCheck.ok) {
    throw new Error(`Parent consistency failed: ${parentCheck.reason}`);
  }
  const parentFp = parent.validation.contentFingerprint;
  const nativeSourceFrequency =
    parent.nativeSourceFrequency ?? parent.expectedSourceCadence ?? parent.observationCadence ?? null;

  let frequency = "monthly";
  let units = "decimal";
  let classification = null;
  let data = [];
  let partialCalendarYears = [];
  let incompletePeriods = [];
  let documentedGaps = [];

  switch (definition.kind) {
    case "monthly_returns": {
      frequency = "monthly";
      units = "decimal_total_return";
      classification =
        definition.researchNotCommercial ? "research_total_return" : "total_return";
      data = monthlyReturnRows(parent);
      break;
    }
    case "annual_returns": {
      frequency = "annual";
      units = "decimal_total_return";
      classification =
        definition.researchNotCommercial ? "research_total_return" : "total_return";
      const annual = buildAnnualReturnsFromMonthly(monthlyReturnRows(parent), {
        completedOnly: true,
      });
      data = annual.data;
      partialCalendarYears = annual.partialCalendarYears;
      break;
    }
    case "monthly_index": {
      frequency = "monthly";
      units = "cpi_index_level";
      classification = "cpi_index";
      data = (parent.data || []).map((row) => ({
        month: row.month,
        index: row.index,
        observationStatus: row.observationStatus ?? "published",
      }));
      documentedGaps = parent.derived?.missingSourceMonths ?? [];
      break;
    }
    case "annual_index": {
      frequency = "annual";
      units = "cpi_index_level";
      classification = "cpi_index";
      const annualCpi = splitAnnualCpiForCalculator(parent.derived?.annualAverageIndex);
      data = annualCpi.data;
      partialCalendarYears = annualCpi.partialCalendarYears;
      break;
    }
    case "monthly_inflation": {
      frequency = "monthly";
      units = "decimal_inflation_rate";
      classification = "cpi_inflation";
      data = (parent.derived?.monthlyInflation || []).map((row) => ({
        month: row.month,
        return: row.return,
      }));
      documentedGaps = parent.derived?.missingSourceMonths ?? [];
      break;
    }
    case "fx_month_end": {
      frequency = "monthly";
      units = "cad_per_unit_foreign";
      classification = "exchange_rate_month_end";
      data = filterCompletedFxRows(parent.derived?.monthEnd).map((row) => ({
        month: row.month,
        value: row.value,
        method: row.method,
        sourceSegment: row.sourceSegment ?? null,
      }));
      incompletePeriods = filterIncompleteFxRows(parent.derived?.monthEnd);
      break;
    }
    case "fx_month_avg": {
      frequency = "monthly";
      units = "cad_per_unit_foreign";
      classification = "exchange_rate_monthly_average";
      data = filterCompletedFxRows(parent.derived?.monthAvg).map((row) => ({
        month: row.month,
        value: row.value,
        method: row.method,
        sourceSegment: row.sourceSegment ?? null,
      }));
      incompletePeriods = filterIncompleteFxRows(parent.derived?.monthAvg);
      break;
    }
    case "fx_year_end": {
      frequency = "annual";
      units = "cad_per_unit_foreign";
      classification = "exchange_rate_year_end";
      data = filterCompletedFxRows(parent.derived?.yearEnd).map((row) => ({
        year: row.year,
        value: row.value,
        method: row.method,
      }));
      incompletePeriods = filterIncompleteFxRows(parent.derived?.yearEnd);
      break;
    }
    case "fx_year_avg": {
      frequency = "annual";
      units = "cad_per_unit_foreign";
      classification = "exchange_rate_annual_average";
      data = filterCompletedFxRows(parent.derived?.yearAvg).map((row) => ({
        year: row.year,
        value: row.value,
        method: row.method,
      }));
      incompletePeriods = filterIncompleteFxRows(parent.derived?.yearAvg);
      break;
    }
    case "fx_daily": {
      frequency = "daily";
      units = "cad_per_unit_foreign";
      classification = "exchange_rate_daily";
      data = (parent.data || [])
        .filter((row) => row.originalFrequency === "daily")
        .map((row) => ({
          day: row.day,
          value: row.value,
          sourceSegment: row.sourceSegment ?? null,
          observationKind: row.observationKind ?? null,
        }));
      break;
    }
    case "monthly_yield":
    case "monthly_yield_published_average":
    case "monthly_yield_official_reference": {
      frequency = "monthly";
      units = "decimal_annualized_yield";
      classification =
        definition.kind === "monthly_yield_published_average"
          ? "published_monthly_average_not_return"
          : definition.kind === "monthly_yield_official_reference"
            ? "official_monthly_reference_not_return"
            : "last_in_month_reference_yield_not_return";
      const sourceRows =
        definition.kind === "monthly_yield_published_average" ||
        definition.kind === "monthly_yield_official_reference"
          ? parent.data || []
          : parent.derived?.monthEndYield || [];
      data = sourceRows
        .filter((row) => row.completeness == null || row.completeness === "complete")
        .map((row) => ({
          month: row.month,
          value: row.value,
          completeness: row.completeness ?? "complete",
          method: row.method ?? null,
          observationConvention: row.observationConvention ?? row.method ?? null,
          lastObservationDay: row.lastObservationDay ?? row.referenceDay ?? null,
          samplingCadence: row.samplingCadence ?? parent.expectedSourceCadence ?? null,
          notHoldingPeriodReturn: true,
        }));
      incompletePeriods =
        definition.kind === "monthly_yield"
          ? (parent.derived?.monthEndYield || []).filter((row) => row.completeness !== "complete")
          : [];
      break;
    }
    case "annual_yield_average": {
      frequency = "annual";
      units = "decimal_annualized_yield";
      classification = "annualized_yield_not_return";
      data = (parent.derived?.yearAverageYield || [])
        .filter((row) => row.completeness === "complete_calendar_year")
        .map((row) => ({
          year: row.year,
          value: row.value,
          method: row.method,
          monthCount: row.monthCount ?? null,
          note: row.note ?? null,
          completeness: row.completeness,
          notHoldingPeriodReturn: true,
        }));
      partialCalendarYears = parent.derived?.partialCalendarYears || [];
      break;
    }
    case "annual_yield_year_end": {
      frequency = "annual";
      units = "decimal_annualized_yield";
      classification = "annualized_yield_not_return";
      data = (parent.derived?.yearEndYield || [])
        .filter((row) => row.completeness === "complete_calendar_year")
        .map((row) => ({
          year: row.year,
          value: row.value,
          method: row.method,
          referenceMonth: row.referenceMonth ?? null,
          completeness: row.completeness,
          notHoldingPeriodReturn: true,
        }));
      partialCalendarYears = parent.derived?.partialCalendarYears || [];
      break;
    }
    case "annual_yield_minimum": {
      frequency = "annual";
      units = "decimal_annualized_yield";
      classification = "annualized_yield_not_return";
      data = (parent.derived?.yearMinimumYield || [])
        .filter((row) => row.completeness === "complete_calendar_year")
        .map((row) => ({
          year: row.year,
          value: row.value,
          method: row.method,
          monthCount: row.monthCount ?? null,
          note: row.note ?? null,
          completeness: row.completeness,
        }));
      break;
    }
    case "annual_yield_maximum": {
      frequency = "annual";
      units = "decimal_annualized_yield";
      classification = "annualized_yield_not_return";
      data = (parent.derived?.yearMaximumYield || [])
        .filter((row) => row.completeness === "complete_calendar_year")
        .map((row) => ({
          year: row.year,
          value: row.value,
          method: row.method,
          completeness: row.completeness,
        }));
      break;
    }
    default:
      throw new Error(`Unsupported calculator export kind: ${definition.kind}`);
  }

  const periodField =
    frequency === "daily" ? "day" : frequency === "annual" ? "year" : "month";
  const coverage = coverageFromData(data, periodField);
  if (partialCalendarYears.length) {
    coverage.partialCalendarYears = partialCalendarYears.map((row) => row.year);
  }
  if (definition.kind === "annual_index") {
    const fullYears = data.filter((row) => row.completeness === "complete_calendar_year");
    coverage.lastCompletedObservation = fullYears.length
      ? fullYears[fullYears.length - 1].year
      : null;
    const official = data.filter((row) => row.completeness === OFFICIAL_PARTIAL_ANNUAL_CPI);
    if (official.length) {
      coverage.officialIncompleteAnnualAverages = official.map((row) => ({
        year: row.year,
        completeness: row.completeness,
        method: row.method,
        monthCount: row.monthCount,
      }));
    }
  }
  if (incompletePeriods.length) {
    coverage.incompletePeriodsRetainedSeparately = incompletePeriods.map((row) => ({
      period: row.month || row.year,
      completeness: row.completeness,
      lastObservationDay: row.lastObservationDay ?? null,
    }));
  }
  if (documentedGaps.length) {
    coverage.documentedGaps = documentedGaps;
  }

  return wrapExport(definition, parent, {
    frequency,
    units,
    currency: parent.currency ?? definition.currencyQuote ?? null,
    classification,
    data,
    partialCalendarYears,
    incompletePeriods,
    coverage,
    provenance: slimProvenance(parent),
    parentContentFingerprint: parentFp,
    nativeSourceFrequency,
    financialClassification:
      definition.financialClassification ?? parent.financialClassification ?? null,
    preferredBrowserExport: definition.preferredBrowserExport ?? true,
  });
}

function wrapExport(definition, parent, body) {
  return {
    schemaVersion: 1,
    exportKind: "calculator_facing",
    exportId: definition.id,
    parentCanonicalDatasetId: definition.parentDatasetId ?? null,
    parentContentFingerprint: body.parentContentFingerprint,
    nameEn: definition.nameEn,
    category: definition.category,
    frequency: body.frequency,
    units: body.units,
    currency: body.currency,
    classification: body.classification,
    researchNotCommercial: definition.researchNotCommercial ?? false,
    commercialIndex: definition.commercialIndex ?? false,
    notHoldingPeriodReturn: definition.notHoldingPeriodReturn ?? false,
    nativeSourceFrequency: body.nativeSourceFrequency ?? null,
    derivedFrequency: body.frequency,
    financialClassification: body.financialClassification ?? null,
    preferredBrowserExport: body.preferredBrowserExport ?? null,
    usageLimitations: [
      definition.researchNotCommercial
        ? (definition.researchNote ??
          "Research portfolio from Kenneth French data; not a commercial benchmark.")
        : null,
      definition.notHoldingPeriodReturn
        ? "Annualized yield or quoted rate series; not a realized monthly investment return."
        : null,
      body.classification === "published_monthly_average_not_return"
        ? "Source-published monthly average; not a last daily or weekly observation in the month."
        : null,
      definition.kind === "fx_daily"
        ? "Daily segment only; historical StatCan monthly placeholders excluded."
        : null,
    ].filter(Boolean),
    coverage: body.coverage,
    partialCalendarYears: body.partialCalendarYears?.length ? body.partialCalendarYears : undefined,
    incompletePeriods: body.incompletePeriods?.length ? body.incompletePeriods : undefined,
    provenance: body.provenance,
    data: body.data,
    generatedAt: new Date().toISOString(),
  };
}

export async function validateAndStampCalculatorExport(payload) {
  const schema = validateCalculatorFacingExport(payload);
  const errors = [...schema.errors];
  if (payload.parentCanonicalDatasetId && !payload.parentContentFingerprint) {
    errors.push("missing parentContentFingerprint");
  }
  if (payload.commercialIndex && !payload.provenance?.sourceContentVersion?.sourceSha256) {
    errors.push("commercial export is not bound to a source content version");
  }
  const validation = {
    ok: errors.length === 0,
    errors,
    warnings: schema.warnings ?? [],
  };
  payload.validation = {
    ...validation,
    contentFingerprint: calculatorExportContentFingerprint(payload),
    validatedAt: new Date().toISOString(),
  };
  return validation;
}

export { filterCompletedFxRows, buildAnnualReturnsFromMonthly, ordinalToMonth, monthToOrdinal };