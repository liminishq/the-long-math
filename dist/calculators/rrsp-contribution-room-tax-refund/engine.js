// RRSP Contribution Room & Tax Refund Calculator - arithmetic engine
// Contribution-room arithmetic stays local. Income-tax reduction uses the
// approved shared personal tax engine.

import {
  RRSP_LIMITS,
  parseRrspNumber as parseNumber,
  computeRrspContributionRoom as computeContributionRoom
} from "../canada-income-tax/js/rrsp-room.js";
import { computePersonalTax } from "../canada-income-tax/js/tax.engine.js";
import { getTaxDataBundle } from "../canada-income-tax/js/tax.data.js";

const TAX_DATA_BASE_PATH = "/calculators/canada-income-tax/data";

function resolveTaxYear(taxYear) {
  const year = typeof taxYear === "string" ? parseInt(taxYear, 10) : Number(taxYear);
  return year === 2026 ? 2026 : 2025;
}

function nonNegativeAmount(value) {
  const n = parseNumber(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function taxInput({ year, province, taxableIncomeBefore, rrspDeduction }) {
  // The calculator collects taxable income before this RRSP deduction, not
  // employment income. Map that amount to other income so the deduction cannot
  // change CPP or EI, and so Canada Employment Amount is not silently assumed.
  return {
    year,
    province,
    employmentIncome: 0,
    selfEmploymentIncome: 0,
    otherIncome: taxableIncomeBefore,
    eligibleDividends: 0,
    nonEligibleDividends: 0,
    capitalGains: 0,
    rrspDeduction,
    fhsaDeduction: 0,
    estimatedDeductions: 0,
    taxPaid: 0
  };
}

async function loadBundle(year, opts = {}) {
  if (opts.taxData) return opts.taxData;
  return getTaxDataBundle(year, {
    basePath: opts.basePath || TAX_DATA_BASE_PATH,
    fsDataRoot: opts.fsDataRoot
  });
}

function computeTaxSnapshot(input, taxData) {
  return computePersonalTax(input, {
    taxData,
    roundToDollar: false,
    skipBenefits: true
  });
}

async function computeIncomeTaxReduction({
  year,
  province,
  taxableIncomeBefore,
  deductibleContribution,
  opts
}) {
  if (!province) {
    return {
      available: false,
      reason: "province-required",
      taxBefore: null,
      taxAfter: null,
      incomeTaxReduction: 0,
      marginalRate: 0,
      federalReduction: 0,
      provincialReduction: 0
    };
  }

  const taxData = await loadBundle(year, opts);
  const before = computeTaxSnapshot(
    taxInput({
      year,
      province,
      taxableIncomeBefore,
      rrspDeduction: 0
    }),
    taxData
  );
  const after = computeTaxSnapshot(
    taxInput({
      year,
      province,
      taxableIncomeBefore,
      rrspDeduction: deductibleContribution
    }),
    taxData
  );

  const taxBefore = before.totals.totalIncomeTax;
  const taxAfter = after.totals.totalIncomeTax;
  const incomeTaxReduction = taxBefore - taxAfter;
  const marginalRate =
    before.breakdown?.marginalRates?.otherIncome ??
    before.totals.marginalRate ??
    0;

  return {
    available: true,
    reason: null,
    taxBefore,
    taxAfter,
    taxableIncomeBeforeEngine: before.totals.taxableIncome,
    taxableIncomeAfterEngine: after.totals.taxableIncome,
    incomeTaxReduction,
    marginalRate,
    federalTaxBefore: before.totals.federalTax,
    federalTaxAfter: after.totals.federalTax,
    provincialTaxBefore: before.totals.provTax,
    provincialTaxAfter: after.totals.provTax,
    federalReduction: before.totals.federalTax - after.totals.federalTax,
    provincialReduction: before.totals.provTax - after.totals.provTax,
    cppBefore: before.totals.cpp,
    cppAfter: after.totals.cpp,
    eiBefore: before.totals.ei,
    eiAfter: after.totals.ei
  };
}

async function computeScenario(rawInputs, opts = {}) {
  const taxYear = resolveTaxYear(rawInputs.taxYear || 2025);
  const province = rawInputs.province || "";
  const plannedContribution = nonNegativeAmount(rawInputs.plannedContribution);
  const taxableBefore = nonNegativeAmount(rawInputs.taxableBefore);

  const room = computeContributionRoom({
    taxYear,
    priorEarnedIncome: rawInputs.priorEarnedIncome,
    unusedRoom: rawInputs.unusedRoom,
    pa: rawInputs.pa,
    par: rawInputs.par,
    pspa: rawInputs.pspa,
    craOverrideEnabled: rawInputs.craOverrideEnabled,
    craLimitOverride: rawInputs.craLimit
  });

  const availableRoom = room.availableRoomForDeduction;
  const usableRoom =
    room.usableRoomForContribution != null
      ? room.usableRoomForContribution
      : Math.max(0, availableRoom);
  const deductibleContribution = Math.max(0, Math.min(plannedContribution, usableRoom));
  const newTaxable = Math.max(0, taxableBefore - deductibleContribution);

  const tax = await computeIncomeTaxReduction({
    year: taxYear,
    province,
    taxableIncomeBefore: taxableBefore,
    deductibleContribution,
    opts
  });

  const incomeTaxReduction = tax.available ? tax.incomeTaxReduction : null;
  const afterTaxCost =
    incomeTaxReduction == null ? null : plannedContribution - incomeTaxReduction;
  const remainingRoom = Math.max(0, usableRoom - deductibleContribution);
  const excessContribution = Math.max(0, plannedContribution - usableRoom);
  const effectiveRefundRate =
    incomeTaxReduction != null && plannedContribution > 0
      ? incomeTaxReduction / plannedContribution
      : 0;

  return {
    taxYear: room.year,
    rrspLimits: RRSP_LIMITS,
    inputs: {
      plannedContribution,
      taxableBefore,
      province
    },
    room: {
      newRoom: room.newRoom,
      estimatedAvailableRoom: room.estimatedAvailableRoom,
      availableRoomForDeduction: availableRoom
    },
    deduction: {
      deductibleContribution,
      newTaxableIncome: newTaxable
    },
    tax: {
      available: tax.available,
      unavailableReason: tax.reason,
      incomeTaxReduction,
      marginalRate: tax.marginalRate,
      taxBefore: tax.taxBefore,
      taxAfter: tax.taxAfter,
      federalReduction: tax.federalReduction,
      provincialReduction: tax.provincialReduction,
      cppBefore: tax.cppBefore,
      cppAfter: tax.cppAfter,
      eiBefore: tax.eiBefore,
      eiAfter: tax.eiAfter
    },
    outputs: {
      incomeTaxReduction,
      // Legacy export field retained for existing test harnesses.
      chosenRefund: incomeTaxReduction,
      afterTaxCost,
      remainingRoom,
      excessContribution,
      effectiveRefundRate
    }
  };
}

export {
  RRSP_LIMITS,
  parseNumber,
  computeContributionRoom,
  computeScenario,
  computeIncomeTaxReduction
};