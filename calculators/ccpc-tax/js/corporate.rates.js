/**
 * Shared corporate rate-resolution pathway.
 *
 * Fiscal-year model
 * -----------------
 * A taxation year is assumed to be a full 12-month period beginning on the
 * supplied start date and ending on the day before the first anniversary of
 * that start date. Calendar dates are used throughout; leap days are counted.
 * Short taxation years are not supported: business-limit proration and other
 * short-year rules are not implemented.
 *
 * Conventions
 * -----------
 * - day-count: CRA / provincial rule that a rate change during the taxation
 *   year is weighted by the number of days each rate is in effect.
 * - taxation-year-start: the rate is selected solely from the taxation-year
 *   start date (Quebec 2026 small-business rate).
 * - fixed: a single stored rate applies for the loaded table.
 * - disclosed-full-year-post-change: previously disclosed 2025 Nova Scotia and
 *   Prince Edward Island convention. Statutory day-count is recorded for owner
 *   review and is not applied silently.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86400000;

/**
 * Official corporate datasets currently exist only for 2025 and 2026.
 * A supported taxation-year start date is any calendar date in those years.
 * The corporate table year is the calendar year of the start date, independent
 * of the selected personal tax year.
 */
export const SUPPORTED_CORPORATE_TABLE_YEARS = Object.freeze([2025, 2026]);
export const SUPPORTED_CORPORATE_START_MIN = "2025-01-01";
export const SUPPORTED_CORPORATE_START_MAX = "2026-12-31";

export function parseIsoDate(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!ISO_DATE.test(trimmed)) return null;
  const startDate = trimmed;
  const year = Number(startDate.slice(0, 4));
  const month = Number(startDate.slice(5, 7));
  const day = Number(startDate.slice(8, 10));
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt;
}

export function formatIsoDate(dt) {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addUtcDays(dt, days) {
  return new Date(dt.getTime() + days * MS_PER_DAY);
}

/**
 * Full 12-month taxation year ending on the day before the anniversary.
 * A 29 February start ends on 28 February of a non-leap following year,
 * because Date.UTC rolls the missing anniversary forward and the end date
 * is the day before that anniversary.
 */
export function resolveTaxationYear(startDateInput, fallbackYear) {
  let start = parseIsoDate(typeof startDateInput === 'string' ? startDateInput : '');
  let assumedDefaultStart = false;

  if (!start) {
    if (startDateInput != null && String(startDateInput).trim() !== '') {
      throw new Error(`Invalid corporate taxation-year start date: ${startDateInput}`);
    }
    const year = Number(fallbackYear);
    if (!Number.isInteger(year) || year < 1900) {
      throw new Error('Corporate taxation-year start date is missing and no table year is available.');
    }
    start = parseIsoDate(`${year}-01-01`);
    assumedDefaultStart = true;
  }

  const anniversary = new Date(Date.UTC(
    start.getUTCFullYear() + 1,
    start.getUTCMonth(),
    start.getUTCDate()
  ));
  const end = addUtcDays(anniversary, -1);
  const days = Math.round((end.getTime() - start.getTime()) / MS_PER_DAY) + 1;

  return {
    startDate: formatIsoDate(start),
    endDate: formatIsoDate(end),
    days,
    assumedDefaultStart,
    start,
    end
  };
}

export function corporateDataYearForStartDate(startDate) {
  return Number(String(startDate).slice(0, 4));
}

export function assertSupportedCorporateStartDate(taxationYear) {
  const startDate = taxationYear?.startDate;
  if (
    typeof startDate !== "string" ||
    startDate < SUPPORTED_CORPORATE_START_MIN ||
    startDate > SUPPORTED_CORPORATE_START_MAX
  ) {
    throw new Error(
      `Unsupported corporate taxation-year start date: ${startDate || "(missing)"}. ` +
        `Supported start dates are ${SUPPORTED_CORPORATE_START_MIN} through ${SUPPORTED_CORPORATE_START_MAX} inclusive.`
    );
  }
  const dataYear = corporateDataYearForStartDate(startDate);
  if (!SUPPORTED_CORPORATE_TABLE_YEARS.includes(dataYear)) {
    throw new Error(
      `No corporate tax tables are available for taxation-year start ${startDate}.`
    );
  }
  return dataYear;
}

export function resolveCorporateDataYearFromStartDate(startDateInput, fallbackYear) {
  const taxationYear = resolveTaxationYear(startDateInput, fallbackYear);
  const dataYear = assertSupportedCorporateStartDate(taxationYear);
  return { taxationYear, dataYear };
}

function scheduleRateOnDate(schedule, isoDate, fallbackRate) {
  if (!Array.isArray(schedule) || schedule.length === 0) return fallbackRate;
  let selected = fallbackRate;
  const ordered = [...schedule].sort((a, b) => String(a.effectiveFrom).localeCompare(String(b.effectiveFrom)));
  for (const entry of ordered) {
    if (entry?.effectiveFrom && entry.effectiveFrom <= isoDate && typeof entry.rate === 'number') {
      selected = entry.rate;
    }
  }
  return selected;
}

function startDateRate(entries, startDate, fallbackRate) {
  if (!Array.isArray(entries) || entries.length === 0) return fallbackRate;
  let selected = fallbackRate;
  for (const entry of entries) {
    const boundary = entry?.start || entry?.effectiveFrom;
    if (boundary && boundary <= startDate && typeof entry.rate === 'number') {
      selected = entry.rate;
    }
  }
  return selected;
}

function dayCountRate(schedule, taxationYear, fallbackRate) {
  if (!Array.isArray(schedule) || schedule.length === 0) {
    return { rate: fallbackRate, segments: [] };
  }

  const segments = [];
  let cursor = taxationYear.start;
  let currentRate = scheduleRateOnDate(schedule, formatIsoDate(cursor), fallbackRate);
  let segmentStart = formatIsoDate(cursor);
  let segmentDays = 0;
  let weighted = 0;

  while (cursor.getTime() <= taxationYear.end.getTime()) {
    const iso = formatIsoDate(cursor);
    const rate = scheduleRateOnDate(schedule, iso, fallbackRate);
    if (rate !== currentRate) {
      segments.push({
        startDate: segmentStart,
        endDate: formatIsoDate(addUtcDays(cursor, -1)),
        days: segmentDays,
        rate: currentRate
      });
      currentRate = rate;
      segmentStart = iso;
      segmentDays = 0;
    }
    weighted += rate;
    segmentDays += 1;
    cursor = addUtcDays(cursor, 1);
  }

  segments.push({
    startDate: segmentStart,
    endDate: taxationYear.endDate,
    days: segmentDays,
    rate: currentRate
  });

  const uniqueRates = [...new Set(segments.map((segment) => segment.rate))];
  if (uniqueRates.length === 1) {
    return { rate: uniqueRates[0], segments };
  }

  const weightedByDays = segments.reduce((sum, segment) => sum + segment.days * segment.rate, 0);
  return {
    rate: weightedByDays / taxationYear.days,
    segments
  };
}

function resolveLimit(config, taxationYear, fallbackLimit) {
  const schedule = Array.isArray(config?.limitSchedule) ? config.limitSchedule : [];
  if (!schedule.length) return fallbackLimit;
  const convention = config.limitConvention || config.convention || 'fixed';
  if (convention === 'day-count') {
    const resolved = dayCountRate(schedule, taxationYear, fallbackLimit);
    return resolved.rate;
  }
  if (convention === 'taxation-year-start') {
    return startDateRate(schedule, taxationYear.startDate, fallbackLimit);
  }
  return fallbackLimit;
}

/**
 * Resolve federal or provincial corporate rates for one taxation year.
 */
export function resolveCorporateRateSet(config, taxationYear, fallbacks = {}) {
  const convention = config?.convention || (Array.isArray(config?.effectiveRates) ? 'taxation-year-start' : 'fixed');
  const fallbackRate = typeof fallbacks.rate === 'number' ? fallbacks.rate : config?.rate;
  const fallbackLimit = typeof fallbacks.limit === 'number' ? fallbacks.limit : config?.limit;
  const fallbackGeneral = typeof fallbacks.generalRate === 'number'
    ? fallbacks.generalRate
    : fallbacks.general?.rate;

  let sbdRate = fallbackRate;
  let segments = [];

  if (convention === 'day-count') {
    const resolved = dayCountRate(config.rateSchedule || config.sbdSchedule, taxationYear, fallbackRate);
    sbdRate = resolved.rate;
    segments = resolved.segments;
  } else if (convention === 'taxation-year-start') {
    sbdRate = startDateRate(config.effectiveRates || config.rateSchedule, taxationYear.startDate, fallbackRate);
  } else {
    sbdRate = fallbackRate;
  }

  let generalRate = fallbackGeneral;
  const generalConvention = config?.generalConvention || 'fixed';
  if (generalConvention === 'day-count' && Array.isArray(config?.generalSchedule)) {
    generalRate = dayCountRate(config.generalSchedule, taxationYear, fallbackGeneral).rate;
  } else if (generalConvention === 'taxation-year-start') {
    generalRate = startDateRate(config.generalEffectiveRates, taxationYear.startDate, fallbackGeneral);
  }

  return {
    convention,
    sbdRate,
    sbdLimit: resolveLimit(config, taxationYear, fallbackLimit),
    generalRate,
    segments,
    taxationYearStartDate: taxationYear.startDate,
    taxationYearEndDate: taxationYear.endDate,
    taxationYearDays: taxationYear.days,
    assumedDefaultStart: taxationYear.assumedDefaultStart
  };
}

export function resolveCorporateTaxRates({
  federal,
  provincial,
  taxationYearStartDate,
  tableYear
}) {
  const taxationYear = resolveTaxationYear(
    taxationYearStartDate,
    tableYear ?? federal?.year
  );
  const requiredDataYear = assertSupportedCorporateStartDate(taxationYear);
  const loadedYear = Number(tableYear ?? federal?.year);
  if (Number.isInteger(loadedYear) && loadedYear !== requiredDataYear) {
    throw new Error(
      `Loaded corporate tax tables are for ${loadedYear}, but taxation-year start ${taxationYear.startDate} requires the ${requiredDataYear} corporate tables.`
    );
  }

  const federalResolved = resolveCorporateRateSet(
    {
      ...(federal?.sbd || {}),
      convention: federal?.sbd?.convention || 'fixed',
      generalRate: federal?.general?.rate
    },
    taxationYear,
    {
      rate: federal?.sbd?.rate,
      limit: federal?.sbd?.limit,
      generalRate: federal?.general?.rate
    }
  );

  const provincialResolved = resolveCorporateRateSet(
    {
      ...(provincial?.sbd || {}),
      generalRate: provincial?.general?.rate,
      generalConvention: provincial?.general?.convention || 'fixed',
      generalSchedule: provincial?.general?.rateSchedule
    },
    taxationYear,
    {
      rate: provincial?.sbd?.rate,
      limit: provincial?.sbd?.limit || federal?.sbd?.limit,
      generalRate: provincial?.general?.rate
    }
  );

  return {
    taxationYear,
    federal: federalResolved,
    provincial: provincialResolved
  };
}
