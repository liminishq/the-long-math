const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function parseFrenchDateToken(token, frequency) {
  const trimmed = String(token).trim();
  if (frequency === "monthly" || frequency === "auto-monthly") {
    if (/^\d{6}$/.test(trimmed)) {
      return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}`;
    }
    if (MONTH_PATTERN.test(trimmed)) return trimmed;
  }
  if (frequency === "daily" || frequency === "auto-daily") {
    if (/^\d{8}$/.test(trimmed)) {
      return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`;
    }
    if (DAY_PATTERN.test(trimmed)) return trimmed;
  }
  if (/^\d{6}$/.test(trimmed)) {
    return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}`;
  }
  if (/^\d{8}$/.test(trimmed)) {
    return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`;
  }
  return null;
}

const FRENCH_MISSING_MARKERS = new Set([
  "-99",
  "-99.0",
  "-99.00",
  "-99.99",
  "-999",
  "-999.0",
  "-999.00",
]);

export function isMissingFrenchValue(value) {
  if (value == null) return true;
  const text = String(value).trim();
  if (text === "" || text === "." || text === "NaN") return true;
  if (FRENCH_MISSING_MARKERS.has(text)) return true;
  const numeric = Number(text);
  return !Number.isFinite(numeric);
}

export function monthToOrdinal(month) {
  const match = MONTH_PATTERN.exec(month);
  if (!match) throw new TypeError(`Invalid month: ${month}`);
  return Number(match[1]) * 12 + Number(match[2]) - 1;
}

export function ordinalToMonth(ordinal) {
  const year = Math.floor(ordinal / 12);
  const month = (ordinal % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}