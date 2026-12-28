/**
 * RRSP Withdrawal Calculator — simulation and target-income optimizer.
 *
 * Objective (not undiscounted lifetime tax):
 *   Minimize the present value of incremental tax caused by extracting the
 *   RRSP/RRIF over the modeled lifetime, discounted at the assumed nominal
 *   registered-account return.
 *
 *   incrementalRegisteredTax_t
 *     = tax(other income + registered withdrawal [+ terminal inclusion])
 *     − tax(other income only)
 *
 *   PV = Σ incrementalRegisteredTax_t / (1 + r)^t
 *
 * Annual account order (end-of-year withdrawal, matching the RRSP Meltdown
 * article's worked example):
 *   opening → investment growth → withdrawal → ending
 *
 * RRIF minimums use the beginning-of-year (opening) balance × CRA prescribed
 * factor. No minimum in the year the RRIF is established.
 *
 * V1 is a single-person educational model. It does not model a spouse,
 * pension splitting, GIS, TFSA, or reinvestment of after-tax proceeds.
 */

import { getTaxDataBundle } from "../canada-income-tax/js/tax.data.js";
import { computePersonalTax } from "../canada-income-tax/js/tax.engine.js";
import {
  OFFICIAL_TAX_YEARS,
  isOfficialTaxYear,
  latestOfficialTaxYear,
  resolveTaxDataForYear
} from "../canada-income-tax/js/tax.projection.js";
import { getTaxBreakpoints } from "../canada-income-tax/js/tax.kinks.js";
import {
  RRSP_MATURITY_AGE,
  accountTypeAtAge,
  isRrifMinimumYear,
  rrifMinimumWithdrawal,
  rrifPrescribedFactor
} from "./rrif.js";

export {
  RRSP_MATURITY_AGE,
  accountTypeAtAge,
  isRrifMinimumYear,
  rrifMinimumWithdrawal,
  rrifPrescribedFactor
};

export const SUPPORTED_TAX_YEARS = OFFICIAL_TAX_YEARS.slice();
export const DEFAULT_TAX_YEAR = latestOfficialTaxYear();
export const TAX_DATA_BASE_PATH = "/calculators/canada-income-tax/data";

/** Prefer baseline when the PV improvement is within this many dollars. */
export const OPTIMIZER_TIE_DOLLARS = 50;
/** UI: treat smaller PV gaps as effectively equivalent (same threshold as the optimizer). */
export const DISPLAY_MATERIALITY_DOLLARS = OPTIMIZER_TIE_DOLLARS;

export const DEFAULTS = Object.freeze({
  rrspBalance: 500000,
  startAge: 62,
  planningAge: 95,
  annualReturn: 0.05,
  province: "ON",
  taxYear: DEFAULT_TAX_YEAR,
  inflation: 0.02,
  cppAmount: 0,
  cppStartAge: 65,
  cppIndexation: 0.02,
  oasAmount: 0,
  oasStartAge: 65,
  oasIndexation: 0.02,
  pensionAmount: 0,
  pensionStartAge: 65,
  pensionEndAge: null,
  pensionIndexation: 0.02,
  otherAmount: 0,
  otherStartAge: null,
  otherEndAge: null,
  otherIndexation: 0.02
});

const OFFICIAL_LOADS = new Map();
const MIN_AGE = 18;
const MAX_AGE = 110;
const MAX_MONEY = 1e9;
const COARSE_GRID_STEP = 2500;
const LOCAL_STEP_1 = 250;
const LOCAL_STEP_2 = 25;
const LOCAL_STEP_3 = 1;

function parseMoney(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (value == null || String(value).trim() === "") return NaN;
  const cleaned = String(value).replace(/[$,%\s]/g, "");
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function parsePercent(value) {
  return parseMoney(value) / 100;
}

function parseOptionalInteger(value) {
  if (value == null || String(value).trim() === "") return { present: false, value: null };
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(n) || !Number.isInteger(n)) return { present: true, value: null, invalid: true };
  return { present: true, value: n };
}

function emptyIncomeStream() {
  return { amount: 0, startAge: null, endAge: null, indexation: 0 };
}

export function normalizeInputs(raw = {}) {
  const startAge = parseOptionalInteger(raw.startAge ?? DEFAULTS.startAge);
  return {
    rrspBalance: parseMoney(raw.rrspBalance ?? DEFAULTS.rrspBalance),
    startAge: startAge.value,
    planningAge: parseOptionalInteger(raw.planningAge ?? DEFAULTS.planningAge).value,
    annualReturn: raw.annualReturn == null || raw.annualReturn === ""
      ? DEFAULTS.annualReturn
      : (Math.abs(Number(raw.annualReturn)) > 1 ? parsePercent(raw.annualReturn) : Number(raw.annualReturn)),
    province: String(raw.province || DEFAULTS.province).toUpperCase(),
    taxYear: Number.parseInt(raw.taxYear ?? DEFAULTS.taxYear, 10),
    inflation: raw.inflation == null || raw.inflation === ""
      ? DEFAULTS.inflation
      : (Math.abs(Number(raw.inflation)) > 1 ? parsePercent(raw.inflation) : Number(raw.inflation)),
    cpp: {
      amount: parseMoney(raw.cppAmount ?? DEFAULTS.cppAmount) || 0,
      startAge: parseOptionalInteger(raw.cppStartAge ?? DEFAULTS.cppStartAge).value,
      endAge: null,
      indexation: raw.cppIndexation == null || raw.cppIndexation === ""
        ? DEFAULTS.cppIndexation
        : (Math.abs(Number(raw.cppIndexation)) > 1 ? parsePercent(raw.cppIndexation) : Number(raw.cppIndexation))
    },
    oas: {
      amount: parseMoney(raw.oasAmount ?? DEFAULTS.oasAmount) || 0,
      startAge: parseOptionalInteger(raw.oasStartAge ?? DEFAULTS.oasStartAge).value,
      endAge: null,
      indexation: raw.oasIndexation == null || raw.oasIndexation === ""
        ? DEFAULTS.oasIndexation
        : (Math.abs(Number(raw.oasIndexation)) > 1 ? parsePercent(raw.oasIndexation) : Number(raw.oasIndexation))
    },
    pension: {
      amount: parseMoney(raw.pensionAmount ?? DEFAULTS.pensionAmount) || 0,
      startAge: parseOptionalInteger(raw.pensionStartAge ?? DEFAULTS.pensionStartAge).value,
      endAge: parseOptionalInteger(raw.pensionEndAge).present
        ? parseOptionalInteger(raw.pensionEndAge).value
        : null,
      indexation: raw.pensionIndexation == null || raw.pensionIndexation === ""
        ? DEFAULTS.pensionIndexation
        : (Math.abs(Number(raw.pensionIndexation)) > 1 ? parsePercent(raw.pensionIndexation) : Number(raw.pensionIndexation))
    },
    other: {
      amount: parseMoney(raw.otherAmount ?? DEFAULTS.otherAmount) || 0,
      startAge: parseOptionalInteger(raw.otherStartAge).present
        ? parseOptionalInteger(raw.otherStartAge).value
        : (startAge.value ?? DEFAULTS.startAge),
      endAge: parseOptionalInteger(raw.otherEndAge).present
        ? parseOptionalInteger(raw.otherEndAge).value
        : null,
      indexation: raw.otherIndexation == null || raw.otherIndexation === ""
        ? DEFAULTS.otherIndexation
        : (Math.abs(Number(raw.otherIndexation)) > 1 ? parsePercent(raw.otherIndexation) : Number(raw.otherIndexation))
    }
  };
}

export function validateInputs(raw = {}) {
  const errors = [];
  const n = normalizeInputs(raw);

  const requireAge = (value, code) => {
    if (value == null || !Number.isInteger(value)) errors.push(code);
    else if (value < MIN_AGE || value > MAX_AGE) errors.push("age_out_of_range");
  };

  if (!(n.rrspBalance >= 0) || n.rrspBalance > MAX_MONEY) errors.push("rrsp_balance");
  requireAge(n.startAge, "start_age");
  requireAge(n.planningAge, "planning_age");
  if (Number.isInteger(n.startAge) && Number.isInteger(n.planningAge) && n.planningAge <= n.startAge) {
    errors.push("planning_age_order");
  }
  if (!(n.annualReturn > -1) || n.annualReturn > 1) errors.push("return_rate");
  if (!(n.inflation > -1) || n.inflation > 1) errors.push("inflation_rate");
  if (!n.province) errors.push("province");
  if (!Number.isInteger(n.taxYear)) errors.push("tax_year");

  for (const [stream, prefix] of [
    [n.cpp, "cpp"],
    [n.oas, "oas"],
    [n.pension, "pension"],
    [n.other, "other"]
  ]) {
    if (!(stream.amount >= 0) || stream.amount > MAX_MONEY) errors.push(`${prefix}_amount`);
    if (!(stream.indexation > -1) || stream.indexation > 1) errors.push(`${prefix}_indexation`);
    if (stream.amount > 0 && (stream.startAge == null || !Number.isInteger(stream.startAge))) {
      errors.push(`${prefix}_start_age`);
    }
    if (stream.endAge != null && !Number.isInteger(stream.endAge)) errors.push(`${prefix}_end_age`);
    if (
      Number.isInteger(stream.startAge) &&
      Number.isInteger(stream.endAge) &&
      stream.endAge < stream.startAge
    ) {
      errors.push(`${prefix}_age_order`);
    }
  }

  return { ok: errors.length === 0, errors, inputs: n };
}

/**
 * End-of-year withdrawal: growth on the opening balance, then withdrawal.
 * Ending balance is never negative.
 */
export function stepAccount(openingBalance, annualReturn, requestedWithdrawal) {
  const opening = Math.max(0, Number(openingBalance) || 0);
  const r = Number(annualReturn) || 0;
  const growth = opening * r;
  const afterGrowth = opening + growth;
  const requested = Math.max(0, Number(requestedWithdrawal) || 0);
  const withdrawal = Math.min(requested, Math.max(0, afterGrowth));
  const ending = afterGrowth - withdrawal;
  return { opening, growth, afterGrowth, withdrawal, ending };
}

export function indexedAmount(stream, age, yearIndex) {
  const amount = Math.max(0, Number(stream?.amount) || 0);
  if (!(amount > 0)) return 0;
  const start = stream.startAge;
  if (start != null && age < start) return 0;
  if (stream.endAge != null && age > stream.endAge) return 0;
  const g = Number(stream.indexation) || 0;
  return amount * Math.pow(1 + g, yearIndex);
}

export function otherIncomeAtAge(inputs, age, yearIndex) {
  return {
    cpp: indexedAmount(inputs.cpp, age, yearIndex),
    oas: indexedAmount(inputs.oas, age, yearIndex),
    pension: indexedAmount(inputs.pension, age, yearIndex),
    other: indexedAmount(inputs.other, age, yearIndex)
  };
}

function eligiblePensionForYear(age, pensionIncome, rrifWithdrawal) {
  const pension = Math.max(0, Number(pensionIncome) || 0);
  const rrif = age >= 65 ? Math.max(0, Number(rrifWithdrawal) || 0) : 0;
  return pension + rrif;
}

async function fsDataRootFromImportMeta() {
  try {
    if (typeof process === "undefined" || !process.versions?.node) return null;
    const [{ fileURLToPath }, { dirname, join }] = await Promise.all([
      import("node:url"),
      import("node:path")
    ]);
    return join(dirname(fileURLToPath(import.meta.url)), "../canada-income-tax/data");
  } catch {
    return null;
  }
}

async function loadOfficialYear(year, opts = {}) {
  const taxYear = isOfficialTaxYear(year) ? Number(year) : DEFAULT_TAX_YEAR;
  const cacheKey = `${taxYear}|${opts.fsDataRoot || opts.basePath || TAX_DATA_BASE_PATH}`;
  if (!OFFICIAL_LOADS.has(cacheKey)) {
    OFFICIAL_LOADS.set(
      cacheKey,
      (async () => {
        const loadOpts = opts.fsDataRoot
          ? { fsDataRoot: opts.fsDataRoot }
          : { basePath: opts.basePath || TAX_DATA_BASE_PATH };
        if (!opts.fsDataRoot && !opts.basePath) {
          const fsRoot = await fsDataRootFromImportMeta();
          if (fsRoot) {
            loadOpts.fsDataRoot = fsRoot;
            delete loadOpts.basePath;
          }
        }
        return getTaxDataBundle(taxYear, loadOpts);
      })()
    );
  }
  return OFFICIAL_LOADS.get(cacheKey);
}

async function resolveYearBundle(calendarYear, inflation, opts = {}) {
  return resolveTaxDataForYear(calendarYear, {
    loadOfficialYear: (y) => loadOfficialYear(y, opts),
    federalInflationRate: inflation,
    defaultProvincialInflationRate: inflation
  });
}

function taxFromEngine(input, bundle) {
  const result = computePersonalTax(input, {
    dataOverride: {
      federal: bundle.federal,
      provinces: bundle.provinces,
      payroll: bundle.payroll,
      dividends: bundle.dividends
    },
    roundToDollar: false
  });
  return {
    totalIncomeTax: result.totals.totalIncomeTax,
    federalTax: result.totals.federalTax,
    provincialTax: result.totals.provTax,
    oasRecoveryTax: result.totals.oasRecoveryTax || 0,
    taxableIncome: result.totals.taxableIncome,
    netIncome: result.totals.netIncome
  };
}

async function buildTaxContext(inputs, opts = {}) {
  const cache = new Map();
  const bundleCache = new Map();

  async function bundleFor(calendarYear) {
    if (opts.taxDataByYear?.[calendarYear]) return opts.taxDataByYear[calendarYear];
    if (opts.taxData) return opts.taxData;
    if (!bundleCache.has(calendarYear)) {
      bundleCache.set(
        calendarYear,
        resolveYearBundle(calendarYear, inputs.inflation, opts)
      );
    }
    return bundleCache.get(calendarYear);
  }

  async function computeTax(query) {
    if (typeof opts.taxFn === "function") {
      return opts.taxFn(query);
    }
    const key = [
      query.calendarYear,
      query.age,
      query.otherIncome,
      query.withdrawal,
      query.terminalInclusion || 0,
      query.eligiblePensionIncome,
      query.oasBenefits
    ].join("|");
    if (cache.has(key)) return cache.get(key);
    const bundle = await bundleFor(query.calendarYear);
    const otherIncome =
      Number(query.otherIncome) + Number(query.withdrawal) + Number(query.terminalInclusion || 0);
    const result = taxFromEngine(
      {
        year: query.calendarYear,
        province: inputs.province,
        otherIncome,
        age: query.age,
        eligiblePensionIncome: query.eligiblePensionIncome,
        oasBenefits: query.oasBenefits
      },
      bundle
    );
    cache.set(key, result);
    return result;
  }

  async function breakpoints(calendarYear) {
    if (typeof opts.getBreakpoints === "function") return opts.getBreakpoints(calendarYear);
    const bundle = await bundleFor(calendarYear);
    const probe = (income) =>
      computePersonalTax(
        {
          year: calendarYear,
          province: inputs.province,
          otherIncome: Math.max(0, income),
          age: inputs.startAge,
          eligiblePensionIncome: 0,
          oasBenefits: 0
        },
        { dataOverride: bundle, roundToDollar: false }
      );
    return getTaxBreakpoints(bundle, inputs.province, {
      computeTaxAfterCredits: (income) => probe(income).breakdown?.provincial?.taxAfterCredits ?? 0,
      computeTaxBeforeReduction: (income) => {
        const p = probe(income).breakdown?.provincial || {};
        return p.taxAfterDividendCredits ?? p.taxAfterSurtax ?? p.taxAfterCredits ?? 0;
      },
      searchUpTo: 400000
    }).map((row) => row.income);
  }

  return { computeTax, breakpoints, bundleFor };
}

function withdrawalTowardTarget(otherTaxable, target, rrifMin, available) {
  const floor = Math.max(0, Math.min(rrifMin, available));
  if (otherTaxable >= target) return floor;
  const needed = target - otherTaxable;
  return Math.max(floor, Math.min(available, Math.max(0, needed)));
}

export function discountFactor(annualReturn, yearIndex) {
  const r = Number(annualReturn) || 0;
  if (yearIndex === 0) return 1;
  const base = 1 + r;
  if (base <= 0) return 0;
  return 1 / Math.pow(base, yearIndex);
}

/**
 * @param {object} inputs normalized inputs
 * @param {{ type: 'minimum-only' } | { type: 'target-income', targetStartYearDollars: number }} policy
 */
export async function simulateStrategy(inputs, policy, taxCtx) {
  const years = [];
  let opening = inputs.rrspBalance;
  let pvIncremental = 0;
  let undiscountedIncremental = 0;
  let oasRecoveryTotal = 0;
  let firstRrifOpening = null;
  let firstRrifAge = null;

  const startAge = inputs.startAge;
  const lastAge = inputs.planningAge;

  for (let age = startAge; age <= lastAge; age += 1) {
    const yearIndex = age - startAge;
    const calendarYear = inputs.taxYear + yearIndex;
    const incomes = otherIncomeAtAge(inputs, age, yearIndex);
    const otherTaxable = incomes.cpp + incomes.oas + incomes.pension + incomes.other;
    const accountType = accountTypeAtAge(age, startAge);
    const rrifMin = rrifMinimumWithdrawal(opening, age, startAge);
    const factor = isRrifMinimumYear(age, startAge) ? rrifPrescribedFactor(age) : 0;
    if (isRrifMinimumYear(age, startAge) && firstRrifOpening == null) {
      firstRrifOpening = opening;
      firstRrifAge = age;
    }

    const grown = opening * (Number(inputs.annualReturn) || 0);
    const afterGrowth = opening + grown;
    const available = Math.max(0, afterGrowth);

    let requested;
    if (policy.type === "minimum-only") {
      requested = rrifMin;
    } else {
      const target = policy.targetStartYearDollars * Math.pow(1 + inputs.inflation, yearIndex);
      requested = withdrawalTowardTarget(otherTaxable, target, rrifMin, available);
    }

    const stepped = stepAccount(opening, inputs.annualReturn, requested);
    const isTerminal = age === lastAge;
    const terminalInclusion = isTerminal ? stepped.ending : 0;
    const rrifWithdrawalForCredit =
      accountType === "RRSP" ? 0 : stepped.withdrawal;
    const eligiblePension = eligiblePensionForYear(age, incomes.pension, rrifWithdrawalForCredit);

    const taxWith = await taxCtx.computeTax({
      calendarYear,
      age,
      otherIncome: otherTaxable,
      withdrawal: stepped.withdrawal,
      terminalInclusion,
      eligiblePensionIncome: eligiblePension,
      oasBenefits: incomes.oas
    });
    const taxWithout = await taxCtx.computeTax({
      calendarYear,
      age,
      otherIncome: otherTaxable,
      withdrawal: 0,
      terminalInclusion: 0,
      eligiblePensionIncome: eligiblePensionForYear(age, incomes.pension, 0),
      oasBenefits: incomes.oas
    });

    const incrementalTax = taxWith.totalIncomeTax - taxWithout.totalIncomeTax;
    const df = discountFactor(inputs.annualReturn, yearIndex);
    const pv = incrementalTax * df;
    pvIncremental += pv;
    undiscountedIncremental += incrementalTax;
    oasRecoveryTotal += taxWith.oasRecoveryTax || 0;

    years.push({
      age,
      calendarYear,
      openingBalance: opening,
      investmentGrowth: stepped.growth,
      accountType,
      otherTaxableIncome: incomes.other,
      cpp: incomes.cpp,
      oas: incomes.oas,
      pensionIncome: incomes.pension,
      totalIncomeBeforeRegistered: otherTaxable,
      withdrawal: stepped.withdrawal,
      rrifMinimum: rrifMin,
      rrifFactor: factor,
      terminalInclusion,
      taxableIncome: taxWith.taxableIncome,
      federalTax: taxWith.federalTax,
      provincialTax: taxWith.provincialTax,
      oasRecoveryTax: taxWith.oasRecoveryTax || 0,
      totalTax: taxWith.totalIncomeTax,
      incrementalRegisteredTax: incrementalTax,
      discountFactor: df,
      presentValueIncrementalTax: pv,
      endingBalance: isTerminal ? 0 : stepped.ending,
      endingBalanceBeforeTerminal: stepped.ending
    });

    opening = isTerminal ? 0 : stepped.ending;
  }

  const last = years[years.length - 1];
  return {
    policy,
    years,
    pvIncrementalTax: pvIncremental,
    undiscountedIncrementalTax: undiscountedIncremental,
    oasRecoveryTax: oasRecoveryTotal,
    firstRrifOpening,
    firstRrifAge,
    terminalBalanceBeforeTax: last?.endingBalanceBeforeTerminal || 0,
    firstYearWithdrawal: years[0]?.withdrawal || 0
  };
}

function uniqueSorted(values) {
  const map = new Map();
  for (const value of values) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) continue;
    const key = Math.round(n);
    map.set(key, key);
  }
  return [...map.values()].sort((a, b) => a - b);
}

function gridBetween(lo, hi, step) {
  const out = [];
  const start = Math.max(0, lo);
  const end = Math.max(start, hi);
  for (let v = start; v <= end + 1e-9; v += step) out.push(v);
  return out;
}

/**
 * Deterministic target-income search:
 * 1. Evaluate minimum-only (baseline) and kink/grid candidates.
 * 2. Local refinement around the best candidate.
 * 3. Prefer baseline when the PV improvement is within OPTIMIZER_TIE_DOLLARS.
 */
export async function optimizeTargetIncome(inputs, taxCtx, opts = {}) {
  const baseline = await simulateStrategy(inputs, { type: "minimum-only" }, taxCtx);
  const kinkIncomes = await taxCtx.breakpoints(inputs.taxYear);
  const maxTarget = Math.max(
    200000,
    ...kinkIncomes,
    inputs.rrspBalance * 0.2,
    (inputs.cpp.amount + inputs.oas.amount + inputs.pension.amount + inputs.other.amount) * 3
  );
  const candidates = uniqueSorted([
    0,
    ...kinkIncomes,
    ...gridBetween(0, maxTarget, opts.coarseStep || COARSE_GRID_STEP)
  ]);

  let best = {
    target: 0,
    path: baseline,
    pv: baseline.pvIncrementalTax
  };

  for (const target of candidates) {
    const path = await simulateStrategy(
      inputs,
      { type: "target-income", targetStartYearDollars: target },
      taxCtx
    );
    if (path.pvIncrementalTax < best.pv - 1e-9) {
      best = { target, path, pv: path.pvIncrementalTax };
    }
  }

  const refine = async (center, radius, step) => {
    const lo = Math.max(0, center - radius);
    const hi = center + radius;
    for (const target of uniqueSorted(gridBetween(lo, hi, step))) {
      const path = await simulateStrategy(
        inputs,
        { type: "target-income", targetStartYearDollars: target },
        taxCtx
      );
      if (path.pvIncrementalTax < best.pv - 1e-9) {
        best = { target, path, pv: path.pvIncrementalTax };
      }
    }
  };

  await refine(best.target, 5000, LOCAL_STEP_1);
  await refine(best.target, 500, LOCAL_STEP_2);
  await refine(best.target, 50, LOCAL_STEP_3);

  const improvement = baseline.pvIncrementalTax - best.pv;
  const useBaseline = improvement <= OPTIMIZER_TIE_DOLLARS;
  return {
    baseline,
    optimized: useBaseline ? baseline : best.path,
    targetStartYearDollars: useBaseline ? null : best.target,
    usedBaseline: useBaseline,
    pvImprovement: improvement,
    candidatesEvaluated: candidates.length
  };
}

function classifyResult(baseline, optimized, usedBaseline) {
  const delta = baseline.pvIncrementalTax - optimized.pvIncrementalTax;
  if (usedBaseline || Math.abs(delta) <= DISPLAY_MATERIALITY_DOLLARS) {
    return {
      kind: "baseline",
      statement:
        "Under these assumptions, deliberate early RRSP withdrawals do not improve the modeled result. Leaving the RRSP invested until required withdrawals begin produces the lower modeled tax cost."
    };
  }
  if (delta > 0) {
    return {
      kind: "smoothing",
      statement:
        "Under these assumptions, spreading RRSP withdrawals across lower-income years produces a lower modeled present-value tax cost than waiting for RRIF minimum withdrawals."
    };
  }
  return {
    kind: "baseline",
    statement:
      "Under these assumptions, deliberate early RRSP withdrawals do not improve the modeled result. Leaving the RRSP invested until required withdrawals begin produces the lower modeled tax cost."
  };
}

export async function computeRrspWithdrawal(raw = {}, opts = {}) {
  const checked = validateInputs(raw);
  if (!checked.ok) return { ok: false, errors: checked.errors };

  const inputs = checked.inputs;
  const taxCtx = await buildTaxContext(inputs, opts);
  const search = await optimizeTargetIncome(inputs, taxCtx, opts);
  const classification = classifyResult(search.baseline, search.optimized, search.usedBaseline);
  const pvDifference = search.baseline.pvIncrementalTax - search.optimized.pvIncrementalTax;

  return {
    ok: true,
    errors: [],
    inputs,
    baseline: search.baseline,
    optimized: search.optimized,
    targetStartYearDollars: search.targetStartYearDollars,
    usedBaseline: search.usedBaseline,
    classification,
    pvDifference,
    materialDifference: Math.abs(pvDifference) > DISPLAY_MATERIALITY_DOLLARS,
    firstYearSmoothingWithdrawal: search.usedBaseline ? 0 : search.optimized.firstYearWithdrawal,
    rrspMaturityAge: RRSP_MATURITY_AGE,
    taxProjectionNote:
      "Future tax rules cannot be known. The calculator projects current tax rules forward using the assumptions shown."
  };
}
