/**
 * Shareable scenario encoding for the Canada personal income tax calculator.
 * Query parameters hold inputs only — never calculated outputs.
 */

import { isOfficialTaxYear } from './tax.indexation.js';
import { normalizeProvince } from './tax.data.js';

export const TAX_SHARE_VERSION = '1';

function paramGet(params, key) {
  if (!params) return null;
  if (typeof params.get === 'function') {
    return typeof params.has === 'function' && !params.has(key) ? null : params.get(key);
  }
  if (Object.prototype.hasOwnProperty.call(params, key) && params[key] != null && params[key] !== '') {
    return String(params[key]);
  }
  return null;
}

function numOrNull(raw) {
  if (raw == null || String(raw).trim() === '') return null;
  const n = Number(String(raw).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

const LEGACY_KEYS = {
  employmentIncome: 'emp',
  selfEmploymentIncome: 'se',
  otherIncome: 'other',
  eligibleDividends: 'elig',
  nonEligibleDividends: 'nelig',
  capitalGains: 'cg',
  rrspDeduction: 'rrsp',
  fhsaDeduction: 'fhsa',
  estimatedDeductions: 'ded',
  taxPaid: 'paid',
  province: 'prov',
  year: 'year',
};

const SHORT_TO_FIELD = Object.fromEntries(
  Object.entries(LEGACY_KEYS).map(([field, short]) => [short, field])
);

/**
 * @param {object} inputs - parsed calculator inputs (numeric fields as numbers)
 */
export function buildTaxShareScenario(inputs) {
  const scenario = { v: TAX_SHARE_VERSION };
  if (inputs.year != null && isOfficialTaxYear(inputs.year)) {
    scenario.year = inputs.year;
  }
  const prov = normalizeProvince(inputs.province);
  if (prov) scenario.prov = prov;

  const numeric = [
    ['emp', inputs.employmentIncome],
    ['se', inputs.selfEmploymentIncome],
    ['other', inputs.otherIncome],
    ['elig', inputs.eligibleDividends],
    ['nelig', inputs.nonEligibleDividends],
    ['cg', inputs.capitalGains],
    ['rrsp', inputs.rrspDeduction],
    ['fhsa', inputs.fhsaDeduction],
    ['ded', inputs.estimatedDeductions],
    ['paid', inputs.taxPaid],
  ];
  numeric.forEach(([key, val]) => {
    if (val != null && Number.isFinite(val)) scenario[key] = val;
  });

  const hh = inputs.household;
  if (hh) {
    if (hh.maritalStatus === 'married') scenario.ms = 'm';
    if (hh.maritalStatus === 'married' && hh.spouseNetIncome > 0) scenario.spNI = hh.spouseNetIncome;
    if (hh.maritalStatus === 'married' && hh.spouseEmploymentIncome > 0) scenario.spWI = hh.spouseEmploymentIncome;
    const nKids = Number(hh.numberOfChildren) || 0;
    if (nKids > 0) {
      scenario.kids = nKids;
      if (Array.isArray(hh.childAges) && hh.childAges.length) {
        scenario.ages = hh.childAges.slice(0, nKids).join(',');
      }
    }
  }
  return scenario;
}

/**
 * Parse URL or object params. Returns null when no recognized share keys are present.
 */
export function parseTaxShareQuery(params) {
  const hasShort = ['v', 'year', 'prov', 'emp', 'se', 'other'].some((k) => paramGet(params, k) != null);
  const hasLegacy = Object.keys(LEGACY_KEYS).some((k) => paramGet(params, k) != null);
  if (!hasShort && !hasLegacy) return null;

  const out = {};
  const yearRaw = Number.parseInt(
    paramGet(params, 'year') || paramGet(params, 'taxYear') || '',
    10
  );
  if (Number.isFinite(yearRaw) && isOfficialTaxYear(yearRaw)) out.year = yearRaw;

  const provRaw = paramGet(params, 'prov') || paramGet(params, 'province');
  if (provRaw) {
    const code = normalizeProvince(String(provRaw).trim());
    if (code) out.province = code;
  }

  const fieldKeys = [
    'employmentIncome',
    'selfEmploymentIncome',
    'otherIncome',
    'eligibleDividends',
    'nonEligibleDividends',
    'capitalGains',
    'rrspDeduction',
    'fhsaDeduction',
    'estimatedDeductions',
    'taxPaid',
  ];
  fieldKeys.forEach((field) => {
    const short = LEGACY_KEYS[field];
    const raw = paramGet(params, short) ?? paramGet(params, field);
    const n = numOrNull(raw);
    if (n != null) out[field] = n;
  });

  const ms = paramGet(params, 'ms');
  out.maritalStatus = ms === 'm' || ms === 'married' ? 'married' : 'single';
  const spNI = numOrNull(paramGet(params, 'spNI'));
  const spWI = numOrNull(paramGet(params, 'spWI'));
  if (spNI != null) out.spouseNetIncome = spNI;
  if (spWI != null) out.spouseEmploymentIncome = spWI;
  const kids = Number.parseInt(paramGet(params, 'kids') || '', 10);
  if (Number.isFinite(kids) && kids > 0) {
    out.numberOfChildren = Math.min(12, kids);
    const agesRaw = paramGet(params, 'ages');
    if (agesRaw) {
      out.childAges = String(agesRaw)
        .split(',')
        .map((a) => Math.max(0, Math.min(18, parseInt(a, 10) || 0)));
    }
  }

  return out;
}