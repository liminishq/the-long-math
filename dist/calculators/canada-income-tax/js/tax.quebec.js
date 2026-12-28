/**
 * Quebec personal-tax helpers for the shared annual-return engine.
 *
 * Annual-return methodology is primary:
 * - Federal T1 / Schedule 1 / Schedule 8 / Schedule 10 / line 44000
 * - Revenu Québec TP-1, Schedule U, Schedule R, Schedule F, Work Chart 201
 *
 * Payroll rates and ceilings are used only as the annual statutory parameters.
 * This module does not implement periodic withholding formulas.
 */

function roundCents(amount) {
  return Math.round((Number(amount) + Number.EPSILON * Math.max(1, Math.abs(Number(amount) || 0))) * 100) / 100;
}

function nonNeg(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function quebecPayrollAvailable(payroll) {
  return Boolean(payroll?.qpp && payroll?.eiQuebec && payroll?.qpip);
}

/**
 * QPP months of contribution.
 * Schedule 8: under 18, 73+, or missing age → documented assumptions.
 * If age is omitted, the calculator assumes a full-year contributor aged 18–72.
 */
export function qppContributionMonths(age) {
  if (age == null || age === "") return 12;
  const years = Number(age);
  if (!Number.isFinite(years)) return 12;
  if (years < 18 || years >= 73) return 0;
  return 12;
}

function qppParams(payroll) {
  const qpp = payroll.qpp;
  const qpp2 = payroll.qpp2 || {};
  return {
    rate: qpp.rate,
    baseRate: qpp.baseRate,
    firstAdditionalRate: qpp.firstAdditionalRate,
    basicExemption: qpp.basicExemption,
    ympe: qpp.maxPensionableEarnings,
    maxBase: qpp.maxBaseContribution,
    maxFirstAdditional: qpp.maxFirstAdditionalContribution,
    maxQpp1: qpp.maxContribution,
    yampe: qpp.maxPensionableEarnings + (qpp2.maxAdditionalEarnings || 0),
    qpp2Rate: qpp2.rate || 0,
    maxQpp2: qpp2.maxAdditionalContribution || 0,
    maxAdditionalEarnings: qpp2.maxAdditionalEarnings || 0,
  };
}

/**
 * Employee QPP on T4 employment income. Mirrors federal Schedule 8 Part 2
 * using annual rates rather than slip actuals.
 */
export function calculateQppEmployment(employmentIncome, payroll, opts = {}) {
  const p = qppParams(payroll);
  const months = qppContributionMonths(opts.age);
  if (months <= 0) {
    return emptyQpp(employmentIncome, p, months);
  }

  const income = nonNeg(employmentIncome);
  const ympe = p.ympe * (months / 12);
  const exemption = p.basicExemption * (months / 12);
  const yampe = p.yampe * (months / 12);
  const pensionable = Math.max(0, Math.min(income, ympe) - exemption);
  const qppBase = Math.min(pensionable * p.baseRate, p.maxBase * (months / 12));
  const qppFirstAdditional = Math.min(
    pensionable * p.firstAdditionalRate,
    p.maxFirstAdditional * (months / 12)
  );
  const qpp1 = Math.min(qppBase + qppFirstAdditional, p.maxQpp1 * (months / 12));

  let qpp2 = 0;
  if (income > ympe && p.qpp2Rate > 0) {
    const additionalEarnings = Math.min(income, yampe) - ympe;
    qpp2 = Math.min(additionalEarnings * p.qpp2Rate, p.maxQpp2 * (months / 12));
  }

  return {
    cpp: qpp1 + qpp2,
    cpp1: qpp1,
    cpp2: qpp2,
    cppBaseCreditable: qppBase,
    cppFirstAdditionalDeductible: qppFirstAdditional,
    cpp2Deductible: qpp2,
    cppDeductible: qppFirstAdditional + qpp2,
    quebecDeductionEmployment: qppFirstAdditional + qpp2,
    pensionableEarnings: pensionable,
    plan: "QPP",
    months,
    inputs: {
      employmentIncome: income,
      maxPensionableEarnings: p.ympe,
      basicExemption: p.basicExemption,
      baseRate: p.baseRate,
      firstAdditionalRate: p.firstAdditionalRate,
      combinedRate: p.rate,
      maxContribution: p.maxQpp1,
      qpp2Rate: p.qpp2Rate,
      qpp2MaxContribution: p.maxQpp2,
    },
  };
}

function emptyQpp(employmentIncome, p, months) {
  return {
    cpp: 0,
    cpp1: 0,
    cpp2: 0,
    cppBaseCreditable: 0,
    cppFirstAdditionalDeductible: 0,
    cpp2Deductible: 0,
    cppDeductible: 0,
    quebecDeductionEmployment: 0,
    pensionableEarnings: 0,
    plan: "QPP",
    months,
    inputs: {
      employmentIncome: nonNeg(employmentIncome),
      maxPensionableEarnings: p.ympe,
      basicExemption: p.basicExemption,
      baseRate: p.baseRate,
      firstAdditionalRate: p.firstAdditionalRate,
      combinedRate: p.rate,
      maxContribution: p.maxQpp1,
      qpp2Rate: p.qpp2Rate,
      qpp2MaxContribution: p.maxQpp2,
    },
  };
}

/**
 * QPP with mixed employment and self-employment.
 * Self-employed cash is both shares. Federal credit is employee-equivalent base;
 * federal deduction is the remainder. Quebec line 248 deducts the enhanced
 * amounts plus the employer-equivalent base, and does not grant a QPP credit.
 */
export function calculateQppForIncomeSources(employmentIncome, selfEmploymentIncome, payroll, opts = {}) {
  const employment = nonNeg(employmentIncome);
  const selfEmployment = nonNeg(selfEmploymentIncome);
  const employeeCalc = calculateQppEmployment(employment, payroll, opts);
  if (!(selfEmployment > 0) || employeeCalc.months <= 0) {
    return {
      ...employeeCalc,
      quebecDeduction: employeeCalc.quebecDeductionEmployment,
    };
  }

  const combined = calculateQppEmployment(employment + selfEmployment, payroll, opts);
  const rawSelfBase = Math.max(0, combined.cppBaseCreditable - employeeCalc.cppBaseCreditable);
  const rawSelfFirst = Math.max(
    0,
    combined.cppFirstAdditionalDeductible - employeeCalc.cppFirstAdditionalDeductible
  );
  const rawSelfQpp2 = Math.max(0, combined.cpp2Deductible - employeeCalc.cpp2Deductible);
  const selfCash = roundCents(2 * (rawSelfBase + rawSelfFirst + rawSelfQpp2));
  const selfBaseCreditable = roundCents(rawSelfBase);
  const selfFirstDeductible = roundCents(2 * rawSelfFirst);
  const selfQpp2Deductible = roundCents(2 * rawSelfQpp2);
  const selfBaseDeductible = roundCents(
    selfCash - selfBaseCreditable - selfFirstDeductible - selfQpp2Deductible
  );

  const cppFirstAdditionalDeductible =
    employeeCalc.cppFirstAdditionalDeductible + selfFirstDeductible;
  const cpp2Deductible = employeeCalc.cpp2Deductible + selfQpp2Deductible;
  const cppDeductible = cppFirstAdditionalDeductible + cpp2Deductible + selfBaseDeductible;
  const quebecDeduction =
    employeeCalc.quebecDeductionEmployment +
    selfBaseDeductible +
    selfFirstDeductible +
    selfQpp2Deductible;

  return {
    cpp: employeeCalc.cpp + selfCash,
    cpp1: employeeCalc.cpp1 + selfCash - selfQpp2Deductible,
    cpp2: employeeCalc.cpp2 + selfQpp2Deductible,
    cppBaseCreditable: employeeCalc.cppBaseCreditable + selfBaseCreditable,
    cppFirstAdditionalDeductible,
    cpp2Deductible,
    cppDeductible,
    quebecDeduction,
    quebecDeductionEmployment: employeeCalc.quebecDeductionEmployment,
    selfEmploymentBaseDeductible: selfBaseDeductible,
    selfEmploymentCashContribution: selfCash,
    selfEmploymentEmployeeEquivalent: roundCents(selfCash / 2),
    pensionableEarnings: combined.pensionableEarnings,
    plan: "QPP",
    months: employeeCalc.months,
    employment,
    selfEmployment: {
      baseCreditable: selfBaseCreditable,
      baseDeductible: selfBaseDeductible,
      firstAdditionalDeductible: selfFirstDeductible,
      cpp2Deductible: selfQpp2Deductible,
      cashContribution: selfCash,
    },
    inputs: {
      ...combined.inputs,
      employmentIncome: employment,
      selfEmploymentIncome: selfEmployment,
    },
  };
}

export function employerQppForT4Employment(employmentIncome, payroll, opts = {}) {
  return calculateQppEmployment(employmentIncome, payroll, opts).cpp;
}

export function calculateEiQuebec(employmentIncome, payroll) {
  const ei = payroll.eiQuebec;
  const income = nonNeg(employmentIncome);
  const insurableEarnings = Math.min(income, ei.maxInsurableEarnings);
  const grossPremium = Math.min(insurableEarnings * ei.rate, ei.maxPremium);
  // CRA T1 line 31200 / line 45000: annual EI premium overpayment when total insurable
  // earnings are $2,000 or less (Quebec reduced EI follows the same annual rule).
  const lowIncomeRefundThreshold = ei.lowIncomeInsurableRefundThreshold ?? 2000;
  const overpaymentRefund =
    insurableEarnings <= lowIncomeRefundThreshold ? grossPremium : 0;
  const netPremium = grossPremium - overpaymentRefund;
  return {
    ei: netPremium,
    grossPremium,
    overpaymentRefund,
    insurableEarnings,
    plan: "EI-QC",
    inputs: {
      employmentIncome: income,
      maxInsurableEarnings: ei.maxInsurableEarnings,
      rate: ei.rate,
      maxPremium: ei.maxPremium,
      lowIncomeRefundThreshold,
    },
  };
}

/**
 * QPIP annual premiums.
 * Employee: employment income up to MIE.
 * Self-employed: remaining room after employment insurable earnings, rate from Schedule R.
 * Floor: if employment + self-employment income < $2,000, no premium is payable.
 */
export function calculateQpip(employmentIncome, selfEmploymentIncome, payroll) {
  const qpip = payroll.qpip;
  const employment = nonNeg(employmentIncome);
  const selfEmployment = nonNeg(selfEmploymentIncome);
  const floor = qpip.earningsFloor ?? 2000;
  const mie = qpip.maxInsurableEarnings;

  if (employment + selfEmployment < floor) {
    return emptyQpip(employment, selfEmployment, qpip);
  }

  const employeeInsurable = Math.min(employment, mie);
  const employeePremium = Math.min(employeeInsurable * qpip.employeeRate, qpip.maxEmployeePremium);
  const remainingRoom = Math.max(0, mie - employeeInsurable);
  const selfInsurable = Math.min(selfEmployment, remainingRoom);
  const selfPremium =
    selfEmployment > 0
      ? Math.min(selfInsurable * qpip.selfEmployedRate, qpip.maxSelfEmployedPremium)
      : 0;
  const deductibleShare =
    qpip.selfEmployedDeductibleShare ??
    (qpip.selfEmployedRate > 0
      ? (qpip.selfEmployedRate - qpip.employeeRate) / qpip.selfEmployedRate
      : 0);
  const selfDeductible = selfPremium * deductibleShare;
  const selfCreditable = selfPremium - selfDeductible;

  return {
    employeePremium,
    selfEmployedPremium: selfPremium,
    totalPremium: employeePremium + selfPremium,
    employeeCreditable: employeePremium,
    selfEmployedDeductible: selfDeductible,
    selfEmployedCreditable: selfCreditable,
    federalCreditable: employeePremium + selfCreditable,
    federalDeductible: selfDeductible,
    quebecDeductible: selfDeductible,
    employmentInsurable: employeeInsurable,
    selfEmploymentInsurable: selfInsurable,
    inputs: { ...qpip, employmentIncome: employment, selfEmploymentIncome: selfEmployment },
  };
}

function emptyQpip(employment, selfEmployment, qpip) {
  return {
    employeePremium: 0,
    selfEmployedPremium: 0,
    totalPremium: 0,
    employeeCreditable: 0,
    selfEmployedDeductible: 0,
    selfEmployedCreditable: 0,
    federalCreditable: 0,
    federalDeductible: 0,
    quebecDeductible: 0,
    employmentInsurable: 0,
    selfEmploymentInsurable: 0,
    inputs: { ...qpip, employmentIncome: employment, selfEmploymentIncome: selfEmployment },
  };
}

export function quebecWorkerDeduction(employmentIncome, selfEmploymentIncome, prov) {
  const cfg = prov?.workerDeduction;
  if (!cfg) return 0;
  const workIncome = nonNeg(employmentIncome) + nonNeg(selfEmploymentIncome);
  return Math.min(workIncome * (cfg.rate ?? 0.06), cfg.maximum ?? 0);
}

/**
 * Individual contribution to the Health Services Fund (Schedule F).
 * Employment income is removed from the contribution base.
 * Dividend gross-up is removed so only the actual dividend is included.
 */
export function quebecHealthServicesFundContribution({
  totalIncome,
  employmentIncome,
  dividendGrossUp,
  oasBenefits,
  quebecQppDeduction,
  quebecQpipDeduction,
  hsf,
}) {
  if (!hsf) return { contribution: 0, incomeSubject: 0 };
  const line10 = nonNeg(totalIncome);
  if (line10 <= hsf.firstThreshold) {
    return { contribution: 0, incomeSubject: 0, line10 };
  }
  const afterEmployment = line10 - nonNeg(employmentIncome);
  if (afterEmployment <= hsf.firstThreshold) {
    return { contribution: 0, incomeSubject: 0, line10, afterEmployment };
  }
  const afterExclusions =
    afterEmployment - nonNeg(dividendGrossUp) - nonNeg(oasBenefits);
  // Schedule F line 43.1 deducts Schedule U self-employment QPP amounts.
  // Employment income is already removed on line 16, so the employment QPP
  // deduction is not subtracted again. RRSP/FHSA deductions are not listed.
  const incomeSubject = Math.max(
    0,
    afterExclusions - nonNeg(quebecQppDeduction) - nonNeg(quebecQpipDeduction)
  );
  if (incomeSubject <= hsf.firstThreshold) {
    return { contribution: 0, incomeSubject, line10 };
  }

  let contribution;
  if (incomeSubject <= hsf.secondThreshold) {
    contribution = Math.min(hsf.firstBandMax, (incomeSubject - hsf.firstThreshold) * hsf.rate);
  } else {
    contribution = Math.min(
      hsf.maximum,
      hsf.firstBandMax + (incomeSubject - hsf.secondThreshold) * hsf.rate
    );
  }
  return { contribution, incomeSubject, line10 };
}

export function federalQuebecAbatement(basicFederalTax, rate = 0.165) {
  const base = Math.max(0, Number(basicFederalTax) || 0);
  return base * rate;
}
