/**
 * Shareable scenario encoding for the CCPC tax calculator (inputs only).
 */

import { normalizeProvince } from '../../canada-income-tax/js/tax.data.js';
import { isOfficialTaxYear } from '../../canada-income-tax/js/tax.indexation.js';
import { parseIsoDate, SUPPORTED_CORPORATE_START_MIN, SUPPORTED_CORPORATE_START_MAX } from './corporate.rates.js';

export const CCPC_SHARE_VERSION = '1';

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

export function buildCcpcShareScenario(inputs) {
  const scenario = { v: CCPC_SHARE_VERSION };
  if (inputs.year != null && isOfficialTaxYear(inputs.year)) scenario.py = inputs.year;
  const prov = normalizeProvince(inputs.province);
  if (prov) scenario.prov = prov;
  if (inputs.corporateTaxYearStart) scenario.corpStart = inputs.corporateTaxYearStart;
  if (inputs.grossRevenue) scenario.rev = inputs.grossRevenue;
  if (inputs.expenses) scenario.exp = inputs.expenses;
  if (inputs.incomeSplitting) scenario.split = '1';

  if (inputs.incomeSplitting && Array.isArray(inputs.shareholders)) {
    inputs.shareholders.forEach((sh, idx) => {
      const p = idx + 1;
      if (sh.salary) scenario[`sh${p}sal`] = sh.salary;
      if (sh.eligibleDividends) scenario[`sh${p}elig`] = sh.eligibleDividends;
      if (sh.nonEligibleDividends) scenario[`sh${p}nelig`] = sh.nonEligibleDividends;
      if (sh.otherIncome) scenario[`sh${p}other`] = sh.otherIncome;
      if (sh.capitalGains) scenario[`sh${p}cg`] = sh.capitalGains;
      if (sh.rrspContribution) scenario[`sh${p}rrsp`] = sh.rrspContribution;
      if (sh.fhsaDeduction) scenario[`sh${p}fhsa`] = sh.fhsaDeduction;
      if (sh.deductions) scenario[`sh${p}ded`] = sh.deductions;
    });
    if (inputs.shareholders.length > 2) scenario.shCount = inputs.shareholders.length;
  } else {
    if (inputs.salary) scenario.sal = inputs.salary;
    if (inputs.eligibleDividends) scenario.elig = inputs.eligibleDividends;
    if (inputs.nonEligibleDividends) scenario.nelig = inputs.nonEligibleDividends;
    if (inputs.personalOtherIncome) scenario.other = inputs.personalOtherIncome;
    if (inputs.capitalGains) scenario.cg = inputs.capitalGains;
    if (inputs.rrspContribution) scenario.rrsp = inputs.rrspContribution;
    if (inputs.fhsaDeduction) scenario.fhsa = inputs.fhsaDeduction;
    if (inputs.personalDeductions) scenario.ded = inputs.personalDeductions;
  }
  return scenario;
}

export function parseCcpcShareQuery(params) {
  const keys = ['v', 'py', 'prov', 'corpStart', 'rev', 'exp', 'split', 'sal', 'sh1sal'];
  if (!keys.some((k) => paramGet(params, k) != null)) return null;

  const out = {};
  const py = Number.parseInt(paramGet(params, 'py') || paramGet(params, 'year') || '', 10);
  if (Number.isFinite(py) && isOfficialTaxYear(py)) out.year = py;

  const prov = paramGet(params, 'prov') || paramGet(params, 'province');
  if (prov) {
    const code = normalizeProvince(String(prov).trim());
    if (code) out.province = code;
  }

  const corpStart = paramGet(params, 'corpStart') || paramGet(params, 'corporateTaxYearStart');
  if (corpStart && parseIsoDate(corpStart) && corpStart >= SUPPORTED_CORPORATE_START_MIN && corpStart <= SUPPORTED_CORPORATE_START_MAX) {
    out.corporateTaxYearStart = corpStart;
  }

  const rev = numOrNull(paramGet(params, 'rev') ?? paramGet(params, 'grossRevenue'));
  const exp = numOrNull(paramGet(params, 'exp') ?? paramGet(params, 'expenses'));
  if (rev != null) out.grossRevenue = rev;
  if (exp != null) out.expenses = exp;

  out.incomeSplitting = paramGet(params, 'split') === '1';

  if (out.incomeSplitting) {
    const shCount = Number.parseInt(paramGet(params, 'shCount') || '2', 10);
    out.shareholderCount = Number.isFinite(shCount) ? Math.min(5, Math.max(2, shCount)) : 2;
    out.shareholders = [];
    for (let p = 1; p <= out.shareholderCount; p++) {
      out.shareholders.push({
        salary: numOrNull(paramGet(params, `sh${p}sal`)) ?? 0,
        eligibleDividends: numOrNull(paramGet(params, `sh${p}elig`)) ?? 0,
        nonEligibleDividends: numOrNull(paramGet(params, `sh${p}nelig`)) ?? 0,
        otherIncome: numOrNull(paramGet(params, `sh${p}other`)) ?? 0,
        capitalGains: numOrNull(paramGet(params, `sh${p}cg`)) ?? 0,
        rrspContribution: numOrNull(paramGet(params, `sh${p}rrsp`)) ?? 0,
        fhsaDeduction: numOrNull(paramGet(params, `sh${p}fhsa`)) ?? 0,
        deductions: numOrNull(paramGet(params, `sh${p}ded`)) ?? 0,
      });
    }
  } else {
    out.salary = numOrNull(paramGet(params, 'sal')) ?? 0;
    out.eligibleDividends = numOrNull(paramGet(params, 'elig')) ?? 0;
    out.nonEligibleDividends = numOrNull(paramGet(params, 'nelig')) ?? 0;
    out.personalOtherIncome = numOrNull(paramGet(params, 'other')) ?? 0;
    out.capitalGains = numOrNull(paramGet(params, 'cg')) ?? 0;
    out.rrspContribution = numOrNull(paramGet(params, 'rrsp')) ?? 0;
    out.fhsaDeduction = numOrNull(paramGet(params, 'fhsa')) ?? 0;
    out.personalDeductions = numOrNull(paramGet(params, 'ded')) ?? 0;
  }
  return out;
}