import { assertMonthlyReturnRows, monthToOrdinal } from "../../../lib/market-index-data.js";

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const YEAR_PATTERN = /^\d{4}$/;

function isValidCalendarMonth(month) {
  if (!MONTH_PATTERN.test(month)) return false;
  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));
  return year >= 1700 && year <= 2200 && mon >= 1 && mon <= 12;
}

function isValidCalendarDay(day) {
  if (!DAY_PATTERN.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return false;
  return date.toISOString().slice(0, 10) === day;
}

function valueRulesForPayload(payload) {
  const type = payload.type;
  const seriesType = payload.seriesType;
  return {
    isReturnSeries:
      payload.returnType === "total_return" ||
      payload.returnType === "risk_free_return" ||
      seriesType === "return",
    isCpi: type === "cpi_index" || seriesType === "cpi",
    isFx: type === "exchange_rate",
    isYield:
      type === "yield" ||
      type === "policy_rate" ||
      type === "prime_rate" ||
      type === "bank_rate" ||
      type === "posted_mortgage_rate" ||
      type === "posted_deposit_rate" ||
      type === "contracted_lending_rate" ||
      type === "overnight_reference_rate" ||
      type === "effective_policy_rate" ||
      type === "survey_mortgage_rate" ||
      type === "reference_rate" ||
      payload.assetClass === "bond_yield" ||
      payload.assetClass === "cash" ||
      payload.assetClass === "policy_rate" ||
      payload.assetClass === "lending_rate" ||
      payload.assetClass === "deposit_rate" ||
      payload.assetClass === "money_market_rate",
  };
}

const LONG_SHORT_FACTOR_KEYS = new Set([
  "SMB",
  "HML",
  "RMW",
  "CMA",
  "Mom",
  "WML",
  "mktRf",
  "Mkt-RF",
]);

/**
 * Conventional total returns and risk-free returns cannot be below -100%.
 * Long-short research factors are not unlevered portfolio returns and are not held to that bound.
 */
export function usesUnleveredReturnFloor(payload, label = "data") {
  const leaf = String(label).split(".").pop();
  if (LONG_SHORT_FACTOR_KEYS.has(leaf)) return false;
  if (String(label).includes("factors.")) return false;
  if (payload?.seriesType === "factor_bundle" && leaf !== "marketTotalReturn" && leaf !== "riskFree" && leaf !== "data") {
    return false;
  }
  return true;
}

function periodFieldForRows(rows) {
  const sample = rows[0] || {};
  if (sample.day) return "day";
  if (sample.month) return "month";
  if (sample.year) return "year";
  return "period";
}

function validateDataTree(node, label, payload, errors, warnings) {
  if (Array.isArray(node)) {
    checkOrderedSeries(node, periodFieldForRows(node), payload, errors, warnings, label);
    return;
  }
  if (!node || typeof node !== "object") {
    errors.push(`Unexpected data node (${label})`);
    return;
  }
  const keys = Object.keys(node);
  if (keys.length === 0) {
    errors.push(`Empty data structure (${label})`);
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    const next = label === "data" ? key : `${label}.${key}`;
    if (key === "marketTotalReturn") {
      warnings.push("marketTotalReturn is a research portfolio, not a commercial index");
    }
    if (key === "factors" || key === "mktRf") {
      warnings.push(`${key} may contain long-short research factors, not investable total-return portfolios`);
    }
    if (Array.isArray(value) || (value && typeof value === "object")) {
      validateDataTree(value, next, payload, errors, warnings);
    } else {
      errors.push(`Unexpected data node (${next})`);
    }
    if (errors.length > 40) return;
  }
}

function checkOrderedSeries(rows, periodField, payload, errors, warnings, label = periodField) {
  if (!Array.isArray(rows)) {
    errors.push(`Series ${label} is not an array`);
    return;
  }
  if (rows.length === 0) {
    errors.push(`Empty series (${label})`);
    return;
  }

  const rules = valueRulesForPayload(payload);
  let prev = null;
  let prevOrdinal = null;
  const seen = new Set();

  for (const row of rows) {
    const period = row[periodField] || row.period || row.month || row.day || row.year;
    if (!period) {
      errors.push(`Row missing period (${label})`);
      continue;
    }
    if (periodField === "month") {
      if (!isValidCalendarMonth(period)) errors.push(`Invalid calendar month: ${period}`);
    } else if (periodField === "day") {
      if (!isValidCalendarDay(period)) errors.push(`Invalid calendar day: ${period}`);
    } else if (periodField === "year") {
      if (!YEAR_PATTERN.test(String(period))) errors.push(`Invalid year: ${period}`);
    }
    if (seen.has(period)) errors.push(`Duplicate period: ${period} (${label})`);
    seen.add(period);
    if (prev != null && period <= prev) {
      errors.push(`Non-increasing period: ${period} after ${prev} (${label})`);
    }
    prev = period;

    if ((periodField === "month" || row.month != null) && isValidCalendarMonth(String(period))) {
      let ordinal;
      try {
        ordinal = monthToOrdinal(String(period));
      } catch (error) {
        errors.push(`Invalid calendar month: ${period} (${error.message})`);
        continue;
      }
      if (prevOrdinal != null && ordinal !== prevOrdinal + 1) {
        warnings.push(`Missing calendar month(s) before ${period} in ${label}`);
      }
      prevOrdinal = ordinal;
    }

    const value = row.return ?? row.value ?? row.index;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      errors.push(`Non-finite value at ${period} (${label})`);
      continue;
    }

    if (row.return != null && row.return < -1 && usesUnleveredReturnFloor(payload, label)) {
      errors.push(`Return below -100% at ${period} (${label})`);
    }
    if (row.index != null && rules.isCpi && row.index <= 0) {
      errors.push(`Non-positive CPI at ${period}`);
    }
    if (row.value != null && rules.isFx && row.value <= 0) {
      errors.push(`Non-positive FX at ${period}`);
    }
    if (row.value != null && rules.isYield && payload.normalizedUnits === "decimal_annualized_yield") {
      if (Math.abs(row.value) > 2) {
        warnings.push(`Unusually large annualized yield at ${period} (${label}): ${row.value}`);
      }
    }
  }

  if (payload.frequency === "monthly" && rows.length >= 2 && periodField === "month") {
    const first = rows[0].month || rows[0].period;
    const last = rows[rows.length - 1].month || rows[rows.length - 1].period;
    const expected =
      monthToOrdinal(last) - monthToOrdinal(first) + 1;
    if (expected !== rows.length) {
      warnings.push(
        `Declared monthly frequency but ${label} spans ${expected} calendar months with ${rows.length} observations (${first} to ${last})`
      );
    }
  }
}

export function validateNormalizedDataset(payload) {
  const errors = [];
  const warnings = [];

  if (!payload || typeof payload !== "object") {
    return { ok: false, errors: ["Payload is not an object"], warnings };
  }
  if (!payload.datasetId) errors.push("Missing datasetId");
  if (!payload.frequency) errors.push("Missing frequency");
  if (payload.datasetId && payload.datasetId !== payload.id && payload.id) {
    warnings.push("datasetId differs from legacy id field");
  }

  if (!payload.data) {
    errors.push("Missing data");
  }

  if (payload.data) {
    validateDataTree(payload.data, "data", payload, errors, warnings);
    if (
      Array.isArray(payload.data) &&
      (payload.returnType === "total_return" ||
        payload.returnType === "risk_free_return" ||
        payload.seriesType === "return")
    ) {
      try {
        assertMonthlyReturnRows(
          payload.data
            .map((row) => ({
              month: row.month || row.period,
              return: row.return,
            }))
            .filter((row) => row.month && row.return != null)
        );
      } catch (error) {
        if (
          payload.derived?.missingIndexMonths?.length ||
          payload.derived?.excludedSingleMonthReturnPeriods?.length
        ) {
          warnings.push(
            `Monthly return continuity documents source gap(s) or excluded single-month periods: ${[
              ...(payload.derived.missingIndexMonths || []),
              ...(payload.derived.excludedSingleMonthReturnPeriods || []),
            ].join(", ")} (${error.message})`
          );
        } else if (
          payload.datasetId === "boc-corra-monthly-compounded-return" &&
          payload.derived?.incompleteMonthToDate?.length
        ) {
          warnings.push(
            `Monthly return continuity excludes incomplete month-to-date period(s): ${payload.derived.incompleteMonthToDate
              .map((row) => row.month)
              .join(", ")} (${error.message})`
          );
        } else {
          errors.push(error.message);
        }
      }
    }
  }

  if (payload.derived && typeof payload.derived === "object") {
    for (const [key, rows] of Object.entries(payload.derived)) {
      if (
        key === "sourceGaps" ||
        key === "backtestDefault" ||
        key === "skippedNonConsecutiveMonths" ||
        key === "partialCalendarYears"
      ) {
        continue;
      }
      if (!Array.isArray(rows)) continue;
      if (rows.length === 0) continue;
      if (typeof rows[0] !== "object" || rows[0] === null) continue;
      const sample = rows[0] || {};
      const periodField = sample.month
        ? "month"
        : sample.endMonth
          ? "endMonth"
          : sample.year
            ? "year"
            : sample.day
              ? "day"
              : "period";
      checkOrderedSeries(rows, periodField, payload, errors, warnings, `derived.${key}`);
    }
    if (payload.derived.missingSourceMonths?.length) {
      warnings.push(
        `Documented CPI source gaps: ${payload.derived.missingSourceMonths.join(", ")}`
      );
    }
    if (payload.derived.missingIndexMonths?.length) {
      warnings.push(
        `Documented missing source index month(s): ${payload.derived.missingIndexMonths.join(", ")}`
      );
    }
    if (payload.derived.excludedSingleMonthReturnPeriods?.length) {
      warnings.push(
        `Excluded single-month return period(s): ${payload.derived.excludedSingleMonthReturnPeriods.join(", ")}`
      );
    }
    if (payload.derived.multiMonthInflation?.length) {
      warnings.push(
        `Derived CPI includes ${payload.derived.multiMonthInflation.length} multi-month inflation change(s); not single-month inflation rates`
      );
    }
  }

  if (payload.seriesType === "factor_bundle") {
    warnings.push(
      "Factor bundle includes long-short factors; only marketTotalReturn and RF are cash-like investable proxies."
    );
  }

  if (payload.observationCount != null && Array.isArray(payload.data)) {
    if (payload.observationCount !== payload.data.length) {
      warnings.push(
        `observationCount ${payload.observationCount} does not match data length ${payload.data.length}`
      );
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

function isConventionalReturnExport(payload) {
  if (payload.notHoldingPeriodReturn) return false;
  if (payload.units === "decimal_annualized_yield") return false;
  return (
    payload.units === "decimal_total_return" ||
    payload.units === "decimal_inflation_rate" ||
    payload.classification === "total_return" ||
    payload.classification === "research_total_return" ||
    payload.classification === "cpi_inflation" ||
    payload.classification === "commercial_total_return_index"
  );
}

function pushOrderedPeriodErrors(errors, period, previous, seen, label) {
  if (seen.has(period)) errors.push(`Duplicate period: ${period}`);
  seen.add(period);
  if (previous != null && String(period) <= String(previous)) {
    errors.push(`Non-increasing period: ${period} after ${previous}`);
  }
}

/**
 * Schema-aware checks for calculator-facing exports.
 * Conventional monthly total returns reject impossible months and returns below -100%.
 * Annualized yields are not holding-period returns and are not held to that bound.
 */
export function validateCalculatorFacingExport(payload) {
  const errors = [];
  const warnings = [];
  if (!payload || typeof payload !== "object") {
    return { ok: false, errors: ["Payload is not an object"], warnings };
  }
  if (!payload.exportId) errors.push("missing exportId");
  if (!payload.frequency) errors.push("missing frequency");
  if (!payload.units) errors.push("missing units");
  if (!Array.isArray(payload.data)) {
    errors.push("data must be an array");
    return { ok: false, errors, warnings };
  }
  if (payload.data.length === 0) errors.push("empty export data");

  const seen = new Set();
  let previous = null;
  const conventionalReturn = isConventionalReturnExport(payload);

  for (const row of payload.data) {
    if (!row || typeof row !== "object") {
      errors.push("Export row must be an object");
      continue;
    }
    if (payload.frequency === "monthly") {
      const month = row.month;
      if (!isValidCalendarMonth(String(month ?? ""))) {
        errors.push(`Invalid calendar month: ${month}`);
      } else {
        pushOrderedPeriodErrors(errors, month, previous, seen, "month");
        previous = month;
      }
    } else if (payload.frequency === "annual") {
      const year = row.year;
      if (!YEAR_PATTERN.test(String(year ?? ""))) errors.push(`Invalid year: ${year}`);
      else {
        pushOrderedPeriodErrors(errors, year, previous, seen, "year");
        previous = year;
      }
    } else if (payload.frequency === "daily") {
      const day = row.day;
      if (!isValidCalendarDay(String(day ?? ""))) errors.push(`Invalid calendar day: ${day}`);
      else {
        pushOrderedPeriodErrors(errors, day, previous, seen, "day");
        previous = day;
      }
    } else {
      errors.push(`Unsupported export frequency: ${payload.frequency}`);
      break;
    }

    if (conventionalReturn) {
      if (typeof row.return !== "number" || !Number.isFinite(row.return)) {
        errors.push(`Non-finite return at ${row.month || row.year || row.day}`);
      } else if (row.return < -1) {
        errors.push(`Return below -100% at ${row.month || row.year || row.day}`);
      }
    } else if (payload.units === "cpi_index_level") {
      if (typeof row.index !== "number" || !Number.isFinite(row.index) || row.index <= 0) {
        errors.push(`Non-positive CPI at ${row.month || row.year}`);
      }
    } else if (payload.units === "cad_per_unit_foreign") {
      if (typeof row.value !== "number" || !Number.isFinite(row.value) || row.value <= 0) {
        errors.push(`Non-positive FX at ${row.month || row.year || row.day}`);
      }
    } else if (payload.units === "decimal_annualized_yield") {
      if (typeof row.value !== "number" || !Number.isFinite(row.value)) {
        errors.push(`Non-finite yield at ${row.month || row.year}`);
      }
    }
  }

  if (payload.coverage && payload.coverage.observationCount !== payload.data.length) {
    errors.push("coverage.observationCount mismatch");
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function compareDatasetRevisions(previous, next) {
  const summary = {
    added: 0,
    removed: 0,
    revised: 0,
    examples: [],
  };
  if (!previous?.data || !next?.data) return summary;

  const toMap = (rows) => {
    if (Array.isArray(rows)) {
      return new Map(
        rows.map((row) => {
          const period = row.month || row.day || row.period;
          const value = row.return ?? row.value ?? row.index;
          return [period, value];
        })
      );
    }
    return new Map();
  };

  const prevMap = toMap(previous.data);
  const nextMap = toMap(next.data);
  for (const [period, value] of nextMap) {
    if (!prevMap.has(period)) {
      summary.added += 1;
      if (summary.examples.length < 5) summary.examples.push({ kind: "added", period, value });
    } else if (Math.abs(prevMap.get(period) - value) > 1e-12) {
      summary.revised += 1;
      if (summary.examples.length < 5) {
        summary.examples.push({ kind: "revised", period, previous: prevMap.get(period), value });
      }
    }
  }
  for (const period of prevMap.keys()) {
    if (!nextMap.has(period)) summary.removed += 1;
  }
  return summary;
}