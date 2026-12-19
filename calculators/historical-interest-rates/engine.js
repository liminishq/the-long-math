/**
 * Historical Interest Rates reference tool — comparison engine.
 * Nominal annualized yields only; no returns, CPI, or FX series.
 */

import {
  DEFAULT_SERIES_IDS,
  RATE_SERIES_CATALOG,
  seriesById,
  withheldSeriesRequest,
} from "./rate-catalog.js";
import { seriesAttribution, sourceParagraphs } from "./source-notices.js";

export const SLUG = "historical-interest-rates";
export const MAX_SERIES = 4;
export const MIN_SERIES = 1;

export const VIEW_MODES = ["monthly", "annual"];
export const ANNUAL_AGGREGATIONS = ["avg", "dec", "min", "max"];

export const LEGACY_MONTHLY_EXPORT_ID = {
  "boc-tbill-3m-yield-daily": "calc-boc-tbill-3m-month-end-yield",
  "fred-us-treasury-10y-yield-daily": "calc-fred-us-treasury-10y-month-end-yield",
};

const ANNUAL_EXPORT_SUFFIX = {
  avg: "annual-avg-yield",
  dec: "year-end-yield",
  min: "annual-min-yield",
  max: "annual-max-yield",
};

export const DEFAULTS = Object.freeze({
  seriesIds: [...DEFAULT_SERIES_IDS],
  view: "annual",
  aggregation: "avg",
  startPeriod: null,
  endPeriod: null,
  showChart: true,
  showDifference: false,
});

export const DATE_PRESETS = [
  { id: "all", start: null, end: null },
  { id: "1990", start: "1990", end: null },
  { id: "2000", start: "2000", end: null },
  { id: "2010", start: "2010", end: null },
];

export function monthlyExportId(parentDatasetId) {
  const legacy = LEGACY_MONTHLY_EXPORT_ID[parentDatasetId];
  if (legacy) return legacy;
  if (/-monthly$/.test(parentDatasetId) || /-monthly-historical$/.test(parentDatasetId)) {
    return `calc-${parentDatasetId}`;
  }
  return `calc-${parentDatasetId}-monthly`;
}

export function annualExportId(parentDatasetId, aggregation) {
  const suffix = ANNUAL_EXPORT_SUFFIX[aggregation];
  if (!suffix) throw new RangeError(`Unknown annual aggregation: ${aggregation}`);
  return `calc-${parentDatasetId}-${suffix}`;
}

export function exportIdForSeries(spec, view, aggregation) {
  if (!spec?.parentDatasetId) throw new TypeError("series spec required");
  if (view === "monthly") return monthlyExportId(spec.parentDatasetId);
  if (view === "annual") return annualExportId(spec.parentDatasetId, aggregation);
  throw new RangeError(`Unknown view: ${view}`);
}

export function requiredExportIds(inputs) {
  const view = inputs.view ?? DEFAULTS.view;
  const aggregation = inputs.aggregation ?? DEFAULTS.aggregation;
  const ids = new Set();
  for (const seriesId of inputs.seriesIds ?? DEFAULTS.seriesIds) {
    const spec = seriesById(seriesId);
    if (!spec) continue;
    ids.add(exportIdForSeries(spec, view, aggregation));
  }
  return [...ids];
}

export function partitionSeriesRequest(rawIds, withheldHint = []) {
  if (!Array.isArray(rawIds)) {
    return { seriesIds: [...DEFAULT_SERIES_IDS], withheldSeriesIds: [], substitutedDefaults: true };
  }
  const seriesIds = [];
  const withheldSeriesIds = [];
  const seen = new Set();
  const rememberWithheld = (id) => {
    const withheld = withheldSeriesRequest(id);
    if (withheld && !withheldSeriesIds.includes(withheld.id)) withheldSeriesIds.push(withheld.id);
  };
  for (const id of rawIds) {
    if (typeof id !== "string") continue;
    if (withheldSeriesRequest(id)) {
      rememberWithheld(id);
      continue;
    }
    if (!seriesById(id) || seen.has(id)) continue;
    seen.add(id);
    seriesIds.push(id);
    if (seriesIds.length >= MAX_SERIES) break;
  }
  if (Array.isArray(withheldHint)) {
    for (const id of withheldHint) rememberWithheld(id);
  }
  if (seriesIds.length < MIN_SERIES) {
    if (withheldSeriesIds.length) {
      return { seriesIds: [], withheldSeriesIds, substitutedDefaults: false };
    }
    return { seriesIds: [...DEFAULT_SERIES_IDS], withheldSeriesIds, substitutedDefaults: true };
  }
  return { seriesIds, withheldSeriesIds, substitutedDefaults: false };
}

export function sanitizeSeriesIds(rawIds, withheldHint) {
  return partitionSeriesRequest(rawIds, withheldHint).seriesIds;
}

const YEAR_MIN = 1800;
const YEAR_MAX = 2100;
const YEAR_RE = /^(\d{4})$/;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

function parseView(raw) {
  return raw === "monthly" || raw === "annual" ? raw : DEFAULTS.view;
}

function parseAggregation(raw) {
  return ANNUAL_AGGREGATIONS.includes(raw) ? raw : DEFAULTS.aggregation;
}

function blankBound() {
  return { value: null, error: null };
}

/**
 * Strict YYYY or YYYY-MM. A year in monthly mode expands to January (start) or December (end).
 * Annual mode accepts only YYYY. Mixed formats are never compared as raw strings.
 */
export function canonicalizePeriodBound(view, raw, edge) {
  if (raw == null || String(raw).trim() === "") return blankBound();
  const text = String(raw).trim();
  const year = YEAR_RE.exec(text);
  const month = MONTH_RE.exec(text);
  if (!year && !month) return { value: null, error: "invalid_period" };
  const y = Number((year || month)[1]);
  if (y < YEAR_MIN || y > YEAR_MAX) return { value: null, error: "period_out_of_limits" };
  if (view === "annual") {
    if (month) return { value: null, error: "annual_requires_year" };
    return { value: String(y), error: null };
  }
  if (month) return { value: `${y}-${month[2]}`, error: null };
  return { value: edge === "end" ? `${y}-12` : `${y}-01`, error: null };
}

function yearToken(value) {
  if (value == null || String(value).trim() === "") return null;
  const text = String(value).trim();
  if (YEAR_RE.test(text)) return text;
  const month = MONTH_RE.exec(text);
  return month ? month[1] : text;
}

export function convertRangeForView(nextView, startRaw, endRaw) {
  if (nextView === "annual") return canonicalizeRange("annual", yearToken(startRaw), yearToken(endRaw));
  return canonicalizeRange("monthly", startRaw, endRaw);
}

export function canonicalizeRange(view, startRaw, endRaw) {
  const start = canonicalizePeriodBound(view, startRaw, "start");
  const end = canonicalizePeriodBound(view, endRaw, "end");
  const dateError =
    start.error ||
    end.error ||
    (start.value && end.value && start.value > end.value ? "range_order" : null);
  return {
    startPeriod: start.error ? rawBound(startRaw) : start.value,
    endPeriod: end.error ? rawBound(endRaw) : end.value,
    dateError,
  };
}

function rawBound(raw) {
  if (raw == null) return null;
  const text = String(raw).trim();
  return text === "" ? null : text;
}

const RANGE_MODES = new Set(["custom", "all", "1990", "2000", "2010"]);

export function inferRangeMode(view, range) {
  if (range.dateError) return "custom";
  if (!range.startPeriod && !range.endPeriod) return "all";
  if (!range.endPeriod && range.startPeriod) {
    const year = String(range.startPeriod).slice(0, 4);
    const presetStart = view === "monthly" ? `${year}-01` : year;
    if (["1990", "2000", "2010"].includes(year) && range.startPeriod === presetStart) return year;
  }
  return "custom";
}

export function normalizeInputs(raw = {}) {
  const partition = partitionSeriesRequest(raw.seriesIds, raw.withheldSeriesIds);
  const seriesIds = partition.seriesIds;
  const withheldSeriesIds = partition.withheldSeriesIds;
  const view = parseView(raw.view);
  let aggregation = parseAggregation(raw.aggregation);
  if (view === "monthly") aggregation = DEFAULTS.aggregation;
  const range = canonicalizeRange(view, raw.startPeriod, raw.endPeriod);
  let showChart = raw.showChart !== false;
  if (raw.showChart === "0" || raw.showChart === 0) showChart = false;
  let rangeMode = RANGE_MODES.has(raw.rangeMode) ? raw.rangeMode : inferRangeMode(view, range);
  if (range.dateError) rangeMode = "custom";
  return {
    seriesIds,
    withheldSeriesIds,
    view,
    aggregation,
    startPeriod: range.startPeriod,
    endPeriod: range.endPeriod,
    dateError: range.dateError,
    rangeMode,
    showChart,
    showDifference: Boolean(raw.showDifference),
  };
}

export function applySeriesToggle(orderedIds, seriesId, checked) {
  // An empty picker after a withheld-only link is an intentional selection.
  const current = Array.isArray(orderedIds) && orderedIds.length === 0
    ? []
    : sanitizeSeriesIds(orderedIds);
  if (!seriesById(seriesId)) return { seriesIds: current, error: "unknown_series" };
  const has = current.includes(seriesId);
  if (checked) {
    if (has) return { seriesIds: current, error: null };
    if (current.length >= MAX_SERIES) return { seriesIds: current, error: "max_series" };
    return { seriesIds: [...current, seriesId], error: null };
  }
  if (!has) return { seriesIds: current, error: null };
  if (current.length <= MIN_SERIES) return { seriesIds: current, error: "min_series" };
  return { seriesIds: current.filter((id) => id !== seriesId), error: null };
}

export function swapSeriesOrder(seriesIds) {
  const ids = sanitizeSeriesIds(seriesIds);
  if (ids.length !== 2) return ids;
  return [ids[1], ids[0]];
}

const SHARE_PARAM_SERIES = "s";
const SHARE_PARAM_VIEW = "v";
const SHARE_PARAM_AGG = "a";
const SHARE_PARAM_START = "from";
const SHARE_PARAM_END = "to";
const SHARE_PARAM_DIFF = "diff";
const SHARE_PARAM_CHART = "chart";

export function comparisonIsShareable(inputs) {
  const normalized = normalizeInputs(inputs);
  return !normalized.dateError && normalized.seriesIds.length > 0;
}

export function serializeShareQuery(inputs) {
  const n = normalizeInputs(inputs);
  if (n.dateError) return null;
  const params = new URLSearchParams();
  params.set(SHARE_PARAM_SERIES, n.seriesIds.join(","));
  params.set(SHARE_PARAM_VIEW, n.view);
  if (n.view === "annual") params.set(SHARE_PARAM_AGG, n.aggregation);
  if (n.startPeriod) params.set(SHARE_PARAM_START, n.startPeriod);
  if (n.endPeriod) params.set(SHARE_PARAM_END, n.endPeriod);
  if (n.showDifference) params.set(SHARE_PARAM_DIFF, "1");
  if (!n.showChart) params.set(SHARE_PARAM_CHART, "0");
  if (n.rangeMode === "custom") params.set("range", "custom");
  return params.toString();
}

export function parseShareQuery(search) {
  const params = new URLSearchParams(typeof search === "string" ? search.replace(/^\?/, "") : "");
  const seriesRaw = params.get(SHARE_PARAM_SERIES);
  const seriesIds = seriesRaw ? seriesRaw.split(",").map((s) => s.trim()).filter(Boolean) : null;
  const chartRaw = params.get(SHARE_PARAM_CHART);
  return {
    raw: Object.fromEntries(params.entries()),
    normalized: normalizeInputs({
      seriesIds: seriesIds ?? undefined,
      view: params.get(SHARE_PARAM_VIEW) ?? undefined,
      aggregation: params.get(SHARE_PARAM_AGG) ?? undefined,
      startPeriod: params.get(SHARE_PARAM_START) ?? undefined,
      endPeriod: params.get(SHARE_PARAM_END) ?? undefined,
      // The original comparison no longer exists. A reader can opt in again.
      showDifference: params.get(SHARE_PARAM_DIFF) === "1" && !seriesIds?.some(withheldSeriesRequest),
      showChart: chartRaw == null ? undefined : chartRaw !== "0",
      rangeMode: params.get("range") === "custom" ? "custom" : undefined,
    }),
  };
}

function isCompleteObservation(row, view) {
  if (!row || typeof row !== "object") return false;
  if (typeof row.value !== "number" || !Number.isFinite(row.value)) return false;
  const completeness = row.completeness;
  if (view === "annual") {
    return completeness === "complete_calendar_year";
  }
  if (completeness == null) return true;
  return completeness === "complete";
}

function periodKey(row, view) {
  return view === "monthly" ? row.month : row.year;
}

function enumeratePeriods(view, start, end) {
  if (!start || !end || start > end) return [];
  if (view === "annual") {
    const out = [];
    for (let year = Number(start); year <= Number(end); year += 1) out.push(String(year));
    return out;
  }
  const out = [];
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  const endYear = Number(end.slice(0, 4));
  const endMonth = Number(end.slice(5, 7));
  while (year < endYear || (year === endYear && month <= endMonth)) {
    out.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month === 13) {
      month = 1;
      year += 1;
    }
  }
  return out;
}

export function differenceAvailability(specs, view, aggregation) {
  if (!Array.isArray(specs) || specs.length !== 2) {
    return { available: false, reason: "need_exactly_two" };
  }
  if (view === "annual" && (aggregation === "min" || aggregation === "max")) {
    return { available: false, reason: "annual_extrema" };
  }
  const [a, b] = specs;
  if (!a || !b || a.samplingClass !== b.samplingClass) {
    return { available: false, reason: "incompatible_sampling" };
  }
  if (a.quoteConvention !== b.quoteConvention) {
    return { available: false, reason: "incompatible_quote" };
  }
  return { available: true, reason: null };
}

/**
 * @param {Record<string, object>} datasetsByExportId exportId -> payload
 */
function cellFor(series, period) {
  if (series.loadError) {
    return {
      seriesId: series.seriesId,
      value: null,
      missing: true,
      state: "failed",
      fetchMissing: true,
    };
  }
  if (series.valuesByPeriod.has(period)) {
    const value = series.valuesByPeriod.get(period);
    return {
      seriesId: series.seriesId,
      value,
      missing: false,
      state: value === 0 ? "zero" : "value",
      fetchMissing: false,
    };
  }
  if (series.incompletePeriods.has(period)) {
    return {
      seriesId: series.seriesId,
      value: null,
      missing: true,
      state: "incomplete",
      fetchMissing: false,
    };
  }
  return {
    seriesId: series.seriesId,
    value: null,
    missing: true,
    state: "missing",
    fetchMissing: false,
  };
}

export function buildComparison(inputs, datasetsByExportId) {
  const n = normalizeInputs(inputs);
  const view = n.view;
  const series = n.seriesIds.map((id) => ({ id, spec: seriesById(id) })).filter((row) => row.spec);
  const availability = differenceAvailability(
    series.map((row) => row.spec),
    view,
    n.aggregation
  );

  const perSeries = [];
  for (const { id, spec } of series) {
    const exportId = exportIdForSeries(spec, view, n.aggregation);
    const payload = datasetsByExportId?.[exportId];
    const valuesByPeriod = new Map();
    const incompletePeriods = new Set();
    let first = null;
    let last = null;
    let count = 0;
    const failed = !payload || payload.error || payload.ok === false;
    if (!failed && Array.isArray(payload.data)) {
      for (const row of payload.data) {
        const key = periodKey(row, view);
        if (!key) continue;
        if (!isCompleteObservation(row, view)) {
          incompletePeriods.add(key);
          continue;
        }
        valuesByPeriod.set(key, row.value);
        if (first == null || key < first) first = key;
        if (last == null || key > last) last = key;
        count += 1;
      }
    }
    perSeries.push({
      seriesId: id,
      spec,
      exportId,
      valuesByPeriod,
      incompletePeriods,
      coverage: { first, last, count },
      loadError: failed ? "missing" : null,
    });
  }

  const loaded = perSeries.filter((row) => row.coverage.first && row.coverage.last);
  let rows = [];
  let emptyRange = false;
  let emptySample = loaded.length === 0 && perSeries.every((row) => !row.loadError);
  let requestFailed = loaded.length === 0 && perSeries.some((row) => row.loadError);
  if (n.dateError) {
    emptyRange = true;
  } else if (loaded.length) {
    let spanStart = loaded.reduce((min, row) => (row.coverage.first < min ? row.coverage.first : min), loaded[0].coverage.first);
    let spanEnd = loaded.reduce((max, row) => (row.coverage.last > max ? row.coverage.last : max), loaded[0].coverage.last);
    if (n.startPeriod && n.startPeriod > spanStart) spanStart = n.startPeriod;
    if (n.endPeriod && n.endPeriod < spanEnd) spanEnd = n.endPeriod;
    if (spanStart > spanEnd) {
      emptyRange = true;
    } else {
      const periods = enumeratePeriods(view, spanStart, spanEnd).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
      rows = periods.map((period) => ({
        period,
        cells: perSeries.map((seriesRow) => cellFor(seriesRow, period)),
      }));
    }
  }

  let difference = null;
  if (n.showDifference && availability.available && rows.length) {
    difference = rows.map((row) => {
      const a = row.cells[0];
      const b = row.cells[1];
      if (a.state === "failed" || b.state === "failed" || a.value == null || b.value == null) {
        return { period: row.period, value: null };
      }
      return { period: row.period, value: a.value - b.value };
    });
  }

  const differenceLabels =
    perSeries.length === 2
      ? {
          aId: perSeries[0].seriesId,
          bId: perSeries[1].seriesId,
          aEn: perSeries[0].spec.shortEn,
          bEn: perSeries[1].spec.shortEn,
          aFr: perSeries[0].spec.shortFr,
          bFr: perSeries[1].spec.shortFr,
        }
      : null;

  return {
    inputs: n,
    view,
    aggregation: n.aggregation,
    series: perSeries,
    rows,
    difference,
    differenceStatus: availability,
    differenceLabels,
    emptyRange,
    emptySample,
    requestFailed,
    basisLabel: basisLabelFor(n),
  };
}

export function basisLabelFor(inputs) {
  const n = normalizeInputs(inputs);
  if (n.view === "monthly") {
    return { en: "Monthly (complete months only)", fr: "Mensuel (mois complets seulement)" };
  }
  const map = {
    avg: {
      en: "Annual — arithmetic mean of 12 monthly observations",
      fr: "Annuel — moyenne arithmétique de 12 observations mensuelles",
    },
    dec: {
      en: "Annual — December observation, using each series' own December convention",
      fr: "Annuel — observation de décembre, selon la convention propre à chaque série",
    },
    min: {
      en: "Annual — lowest monthly observation in the calendar year",
      fr: "Annuel — observation mensuelle la plus basse de l'année civile",
    },
    max: {
      en: "Annual — highest monthly observation in the calendar year",
      fr: "Annuel — observation mensuelle la plus haute de l'année civile",
    },
  };
  return map[n.aggregation] ?? map.avg;
}

export function formatRateDecimal(value, locale = "en-CA") {
  if (value == null || !Number.isFinite(value)) return null;
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value * 100);
}

export function formatDifferencePoints(value, locale = "en-CA") {
  if (value == null || !Number.isFinite(value)) return null;
  const pct = value * 100;
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: "exceptZero",
  }).format(pct);
  return formatted;
}

export function encodeCsvField(value) {
  const text = value == null ? "" : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function formatStoredDecimalAsPercent(value) {
  if (value == null || !Number.isFinite(value)) return "";
  if (value === 0 || Object.is(value, -0)) return "0";
  const negative = value < 0;
  const text = (Math.abs(value) * 100).toFixed(10).replace(/0+$/, "").replace(/\.$/, "");
  return negative ? `-${text}` : text;
}

function csvComment(text) {
  return `# ${String(text).replace(/\s+/g, " ").trim()}`;
}

export function buildCsv(result, options = {}) {
  const en = options.locale !== "fr-CA";
  const lines = [];
  lines.push(
    csvComment(
      en
        ? "Historical Interest Rates export — The Long Math"
        : "Exportation des taux d'intérêt historiques — The Long Math"
    )
  );
  const basis = result.basisLabel || basisLabelFor(result.inputs || {});
  lines.push(csvComment(`${en ? "Method" : "Méthode"}: ${en ? basis.en : basis.fr}`));
  const requestedStart = result.inputs?.startPeriod || "";
  const requestedEnd = result.inputs?.endPeriod || "";
  const requested =
    requestedStart || requestedEnd
      ? `${requestedStart || "—"} ${en ? "to" : "à"} ${requestedEnd || "—"}`
      : en
        ? "full available history"
        : "historique disponible";
  lines.push(csvComment(`${en ? "Requested range" : "Période demandée"}: ${requested}`));
  lines.push(
    csvComment(
      `${en ? "Order" : "Ordre"}: ${(result.series || []).map((s) => s.seriesId).join(",")}`
    )
  );
  for (const series of result.series || []) {
    lines.push(
      csvComment(
        `${en ? "Source" : "Source"}: ${series.seriesId}; ${series.spec.parentDatasetId}; ${series.spec.seriesCode}; ${seriesAttribution(series.spec, en ? "en" : "fr")}`
      )
    );
  }
  for (const paragraph of sourceParagraphs(result, en ? "en" : "fr")) {
    lines.push(csvComment(paragraph.text));
  }
  lines.push(
    csvComment(
      en
        ? "Rates are annualized percent. A difference is percentage points, A minus B, from the unrounded stored rates."
        : "Les taux sont des pourcentages annualisés. Une différence est en points de pourcentage, A moins B, à partir des taux stockés non arrondis."
    )
  );
  const headers = [en ? "period" : "période"];
  for (const series of result.series || []) {
    const label = en ? series.spec.shortEn : series.spec.shortFr;
    headers.push(`${label} (%)`);
  }
  if (result.difference && result.differenceLabels) {
    const a = en ? result.differenceLabels.aEn : result.differenceLabels.aFr;
    const b = en ? result.differenceLabels.bEn : result.differenceLabels.bFr;
    headers.push(en ? `${a} minus ${b} (percentage points)` : `${a} moins ${b} (points de pourcentage)`);
  }
  lines.push(headers.map(encodeCsvField).join(","));

  for (const row of result.rows || []) {
    const fields = [row.period];
    for (const cell of row.cells) {
      fields.push(cell.value == null ? "" : formatStoredDecimalAsPercent(cell.value));
    }
    if (result.difference && result.differenceLabels) {
      const diffRow = result.difference.find((d) => d.period === row.period);
      fields.push(diffRow?.value == null ? "" : formatStoredDecimalAsPercent(diffRow.value));
    }
    lines.push(fields.map(encodeCsvField).join(","));
  }
  return `${lines.join("\n")}\n`;
}

export function downloadableCsv(result, options = {}) {
  if (!result || result.inputs?.dateError) return null;
  if ((result.series || []).some((series) => series.loadError)) return null;
  if (!result.rows?.length) return null;
  return buildCsv(result, options);
}

/** Lookup annual summary stats for a single parent from preloaded annual export payloads. */
export function annualStatsForParent(parentDatasetId, datasetsByExportId) {
  const kinds = ["avg", "min", "max", "dec"];
  const out = {};
  for (const kind of kinds) {
    const id = annualExportId(parentDatasetId, kind);
    const payload = datasetsByExportId[id];
    out[kind] = payload?.data ?? [];
  }
  return out;
}

export {
  RATE_SERIES_CATALOG,
  RATE_CATEGORIES,
  DEFAULT_SERIES_IDS,
  seriesById,
} from "./rate-catalog.js";