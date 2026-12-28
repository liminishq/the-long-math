import assert from "node:assert/strict";
import { test } from "node:test";
import {
  RRIF_FACTORS_ALL_OTHER,
  RRIF_FACTOR_AGE_95_PLUS,
  rrifPrescribedFactor,
  rrifMinimumWithdrawal,
  accountTypeAtAge,
  rrifEstablishmentAge
} from "../calculators/rrsp-withdrawal/rrif.js";
import {
  stepAccount,
  indexedAmount,
  discountFactor,
  simulateStrategy,
  optimizeTargetIncome,
  computeRrspWithdrawal,
  validateInputs,
  DISPLAY_MATERIALITY_DOLLARS,
  OPTIMIZER_TIE_DOLLARS
} from "../calculators/rrsp-withdrawal/engine.js";
import { computeOasRecovery } from "../calculators/canada-income-tax/js/tax.credits.js";
import { computePersonalTax } from "../calculators/canada-income-tax/js/tax.engine.js";
import { loadTaxData } from "../calculators/canada-income-tax/js/tax.data.js";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const DATA_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../calculators/canada-income-tax/data");

function assertApprox(actual, expected, tol, label) {
  assert.ok(Number.isFinite(actual), `${label}: expected finite, got ${actual}`);
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected}, got ${actual} (tol ${tol})`
  );
}

function baseInputs(overrides = {}) {
  return {
    rrspBalance: 100000,
    startAge: 62,
    planningAge: 72,
    annualReturn: 0.05,
    province: "ON",
    taxYear: 2026,
    inflation: 0.02,
    cpp: { amount: 0, startAge: 65, endAge: null, indexation: 0.02 },
    oas: { amount: 0, startAge: 65, endAge: null, indexation: 0.02 },
    pension: { amount: 0, startAge: 65, endAge: null, indexation: 0.02 },
    other: { amount: 0, startAge: 62, endAge: null, indexation: 0.02 },
    ...overrides
  };
}

function flatTaxFn(rate, oasThreshold = 1e12) {
  return (query) => {
    const income =
      Number(query.otherIncome) + Number(query.withdrawal) + Number(query.terminalInclusion || 0);
    const oas = computeOasRecovery(income, query.oasBenefits, {
      rate: 0.15,
      threshold: oasThreshold
    });
    const tax = income * rate + oas;
    return {
      totalIncomeTax: tax,
      federalTax: income * rate,
      provincialTax: 0,
      oasRecoveryTax: oas,
      taxableIncome: income,
      netIncome: Math.max(0, income - oas)
    };
  };
}

function twoBracketTaxFn(kink, lowRate, highRate) {
  return (query) => {
    const income =
      Number(query.otherIncome) + Number(query.withdrawal) + Number(query.terminalInclusion || 0);
    const tax =
      Math.min(income, kink) * lowRate + Math.max(0, income - kink) * highRate;
    return {
      totalIncomeTax: tax,
      federalTax: tax,
      provincialTax: 0,
      oasRecoveryTax: 0,
      taxableIncome: income,
      netIncome: income
    };
  };
}

function ctxWith(taxFn, kinks = []) {
  return {
    computeTax: async (q) => taxFn(q),
    breakpoints: async () => kinks
  };
}

test("RRIF prescribed factors match the CRA all-other-RRIFs column", () => {
  assert.equal(rrifPrescribedFactor(65), 1 / 25);
  assert.equal(rrifPrescribedFactor(70), 0.05);
  assert.equal(rrifPrescribedFactor(71), 0.0528);
  assert.equal(rrifPrescribedFactor(72), 0.054);
  assert.equal(rrifPrescribedFactor(75), 0.0582);
  assert.equal(rrifPrescribedFactor(80), 0.0682);
  assert.equal(rrifPrescribedFactor(85), 0.0851);
  assert.equal(rrifPrescribedFactor(90), 0.1192);
  assert.equal(rrifPrescribedFactor(94), 0.1879);
  assert.equal(rrifPrescribedFactor(95), RRIF_FACTOR_AGE_95_PLUS);
  assert.equal(rrifPrescribedFactor(100), 0.2);
  assert.equal(RRIF_FACTORS_ALL_OTHER[73], 0.0553);
});

test("RRIF minimum uses beginning-of-year balance and is zero in the establishment year", () => {
  assert.equal(rrifEstablishmentAge(62), 71);
  assert.equal(accountTypeAtAge(70, 62), "RRSP");
  assert.equal(accountTypeAtAge(71, 62), "RRSP-to-RRIF");
  assert.equal(accountTypeAtAge(72, 62), "RRIF");
  assert.equal(rrifMinimumWithdrawal(1000000, 71, 62), 0);
  assertApprox(rrifMinimumWithdrawal(1000000, 72, 62), 54000, 1e-9, "age 72 min");
  assertApprox(rrifMinimumWithdrawal(500000, 75, 75), 500000 * 0.0582, 1e-9, "already RRIF if start after 71");
  assert.equal(rrifMinimumWithdrawal(0, 80, 62), 0);
});

test("end-of-year withdrawal never goes negative and applies growth first", () => {
  const zero = stepAccount(0, 0.05, 1000);
  assert.equal(zero.ending, 0);
  assert.equal(zero.withdrawal, 0);

  const none = stepAccount(1000, 0, 0);
  assert.equal(none.ending, 1000);

  const grown = stepAccount(1000, 0.05, 50);
  assertApprox(grown.growth, 50, 1e-12, "growth");
  assertApprox(grown.ending, 1000, 1e-12, "ending");

  const loss = stepAccount(1000, -0.1, 100);
  assertApprox(loss.afterGrowth, 900, 1e-12, "after growth");
  assertApprox(loss.ending, 800, 1e-12, "ending after loss");

  const emptied = stepAccount(100, 0.05, 100000);
  assert.equal(emptied.ending, 0);
  assertApprox(emptied.withdrawal, 105, 1e-12, "capped at after-growth");
});

test("Claire article 9-year withdrawal arithmetic still holds under the end-of-year convention", () => {
  let bal = 1100000;
  for (let i = 0; i < 9; i += 1) {
    bal = stepAccount(bal, 0.05, 55000).ending;
  }
  const fvStart = 1100000 * Math.pow(1.05, 9);
  const fvW = 55000 * ((Math.pow(1.05, 9) - 1) / 0.05);
  assertApprox(bal, fvStart - fvW, 1e-6, "ending identity");
  // The article publishes $1,706,537 and $606,485. Those are rounded illustrations;
  // exact 1.05^9 compounding is $1,706,461.04 and $606,461.04 (about $76 / $24).
  assertApprox(fvStart, 1706461.04, 0.05, "exact FV start");
  assertApprox(fvW, 606461.04, 0.05, "exact FV withdrawals");
  assert.ok(Math.abs(1706537 - fvStart) < 80, "article rounding gap on FV start");
  assert.ok(Math.abs(606485 - fvW) < 30, "article rounding gap on annuity FV");
});

test("validation rejects impossible ages, rates, and negative balances", () => {
  assert.equal(validateInputs({ rrspBalance: -1, startAge: 62, planningAge: 95 }).ok, false);
  assert.equal(validateInputs({ rrspBalance: 0, startAge: 62, planningAge: 95 }).ok, true);
  assert.equal(validateInputs({ rrspBalance: 10, startAge: 90, planningAge: 90 }).ok, false);
  assert.equal(validateInputs({ rrspBalance: 10, startAge: 62, planningAge: 95, annualReturn: -1 }).ok, false);
  assert.equal(validateInputs({ rrspBalance: 10, startAge: 62, planningAge: 95, inflation: -1 }).ok, false);
});

test("indexed income is in starting-year dollars and stays off before the start age", () => {
  const stream = { amount: 10000, startAge: 70, endAge: 72, indexation: 0.02 };
  assert.equal(indexedAmount(stream, 69, 7), 0);
  assertApprox(indexedAmount(stream, 70, 8), 10000 * Math.pow(1.02, 8), 1e-9, "start year");
  assert.equal(indexedAmount(stream, 73, 11), 0);
});

test("discount factor at t=0 is 1 and uses the investment return", () => {
  assert.equal(discountFactor(0.05, 0), 1);
  assertApprox(discountFactor(0.05, 2), 1 / (1.05 * 1.05), 1e-12, "t=2");
});

test("zero-return simulation preserves deposits minus withdrawals", async () => {
  const inputs = baseInputs({ annualReturn: 0, planningAge: 64, rrspBalance: 30000 });
  const path = await simulateStrategy(
    inputs,
    { type: "target-income", targetStartYearDollars: 10000 },
    ctxWith(flatTaxFn(0.3))
  );
  const last = path.years[path.years.length - 1];
  assert.equal(path.years[0].investmentGrowth, 0);
  assert.ok(last.endingBalanceBeforeTerminal >= 0);
  assert.equal(last.endingBalance, 0);
  assert.ok(path.years.every((row) => row.endingBalanceBeforeTerminal >= -1e-9));
});

test("RRIF minimum cannot be undercut after the establishment year", async () => {
  const inputs = baseInputs({
    startAge: 72,
    planningAge: 73,
    rrspBalance: 200000,
    annualReturn: 0,
    other: { amount: 200000, startAge: 72, endAge: null, indexation: 0 }
  });
  const path = await simulateStrategy(
    inputs,
    { type: "target-income", targetStartYearDollars: 0 },
    ctxWith(flatTaxFn(0.3))
  );
  const min = 200000 * 0.054;
  assertApprox(path.years[0].rrifMinimum, min, 1e-9, "min");
  assertApprox(path.years[0].withdrawal, min, 1e-9, "cannot undercut");
});

test("excess withdrawal above the RRIF minimum is permitted", async () => {
  const inputs = baseInputs({
    startAge: 72,
    planningAge: 72,
    rrspBalance: 200000,
    annualReturn: 0,
    other: { amount: 0, startAge: 72, endAge: null, indexation: 0 }
  });
  const path = await simulateStrategy(
    inputs,
    { type: "target-income", targetStartYearDollars: 40000 },
    ctxWith(flatTaxFn(0.3))
  );
  assert.ok(path.years[0].withdrawal > path.years[0].rrifMinimum);
  assertApprox(path.years[0].withdrawal, 40000, 1e-6, "fills to target");
});

test("terminal inclusion happens once, in the planning-age year only", async () => {
  const inputs = baseInputs({
    startAge: 60,
    planningAge: 62,
    rrspBalance: 90000,
    annualReturn: 0
  });
  const path = await simulateStrategy(
    inputs,
    { type: "minimum-only" },
    ctxWith(flatTaxFn(0.4))
  );
  const terminalYears = path.years.filter((row) => row.terminalInclusion > 0);
  assert.equal(terminalYears.length, 1);
  assert.equal(terminalYears[0].age, 62);
  assertApprox(terminalYears[0].terminalInclusion, 90000, 1e-9, "remaining included");
  assert.equal(path.years[path.years.length - 1].endingBalance, 0);
});

test("constant tax rate discounted at the portfolio return creates no timing arbitrage", async () => {
  const inputs = baseInputs({
    startAge: 60,
    planningAge: 63,
    rrspBalance: 80000,
    annualReturn: 0.05,
    inflation: 0
  });
  const taxCtx = ctxWith(flatTaxFn(0.3), [20000, 40000, 60000]);
  const result = await optimizeTargetIncome(inputs, taxCtx, { coarseStep: 20000 });
  assert.ok(
    Math.abs(result.pvImprovement) <= OPTIMIZER_TIE_DOLLARS + 1,
    `expected near-zero PV gap, got ${result.pvImprovement}`
  );
  assert.equal(result.usedBaseline, true);
});

test("bracket-smoothing: early low-rate room beats a later high-rate spike", async () => {
  const inputs = baseInputs({
    startAge: 60,
    planningAge: 61,
    rrspBalance: 100000,
    annualReturn: 0,
    inflation: 0,
    other: { amount: 0, startAge: 60, endAge: 60, indexation: 0 }
  });
  inputs.other = { amount: 0, startAge: 60, endAge: 60, indexation: 0 };
  const custom = {
    ...inputs,
    cpp: inputs.cpp,
    oas: inputs.oas,
    pension: inputs.pension
  };
  const taxFn = (query) => {
    const other = Number(query.otherIncome);
    const registered = Number(query.withdrawal) + Number(query.terminalInclusion || 0);
    const income = other + registered;
    const rate = query.age === 60 ? 0.2 : 0.45;
    const tax = income * rate;
    return {
      totalIncomeTax: tax,
      federalTax: tax,
      provincialTax: 0,
      oasRecoveryTax: 0,
      taxableIncome: income,
      netIncome: income
    };
  };
  const result = await optimizeTargetIncome(custom, ctxWith(taxFn, [50000]), { coarseStep: 10000 });
  assert.ok(result.pvImprovement > 100, `expected material smoothing benefit, got ${result.pvImprovement}`);
  assert.equal(result.usedBaseline, false);
  assert.ok(result.optimized.firstYearWithdrawal > 0);
});

test("no-benefit: early high-rate years lose to later low-rate years", async () => {
  const inputs = baseInputs({
    startAge: 60,
    planningAge: 61,
    rrspBalance: 50000,
    annualReturn: 0,
    inflation: 0
  });
  const taxFn = (query) => {
    const income =
      Number(query.otherIncome) + Number(query.withdrawal) + Number(query.terminalInclusion || 0);
    const rate = query.age === 60 ? 0.45 : 0.2;
    return {
      totalIncomeTax: income * rate,
      federalTax: income * rate,
      provincialTax: 0,
      oasRecoveryTax: 0,
      taxableIncome: income,
      netIncome: income
    };
  };
  const result = await optimizeTargetIncome(inputs, ctxWith(taxFn, [25000]), { coarseStep: 10000 });
  assert.ok(result.usedBaseline || result.pvImprovement <= OPTIMIZER_TIE_DOLLARS);
});

test("OAS recovery tax is reduced when smoothing avoids the threshold later", async () => {
  const inputs = baseInputs({
    startAge: 65,
    planningAge: 66,
    rrspBalance: 80000,
    annualReturn: 0,
    inflation: 0,
    oas: { amount: 8000, startAge: 65, endAge: null, indexation: 0 },
    other: { amount: 90000, startAge: 65, endAge: null, indexation: 0 }
  });
  const taxFn = flatTaxFn(0.2, 95000);
  const baseline = await simulateStrategy(inputs, { type: "minimum-only" }, ctxWith(taxFn));
  const smoothed = await simulateStrategy(
    inputs,
    { type: "target-income", targetStartYearDollars: 95000 },
    ctxWith(taxFn)
  );
  assert.ok(
    smoothed.oasRecoveryTax <= baseline.oasRecoveryTax + 1e-6,
    `smoothing OAS ${smoothed.oasRecoveryTax} vs baseline ${baseline.oasRecoveryTax}`
  );
});

test("large RRSP still respects the RRIF minimum after conversion", async () => {
  const inputs = baseInputs({
    startAge: 72,
    planningAge: 73,
    rrspBalance: 2000000,
    annualReturn: 0,
    inflation: 0,
    other: { amount: 0, startAge: 72, endAge: null, indexation: 0 }
  });
  const result = await optimizeTargetIncome(
    inputs,
    ctxWith(twoBracketTaxFn(60000, 0.2, 0.4), [60000]),
    { coarseStep: 50000 }
  );
  for (const row of result.optimized.years) {
    if (row.rrifMinimum > 0) {
      assert.ok(row.withdrawal + 1e-9 >= Math.min(row.rrifMinimum, row.openingBalance + row.investmentGrowth));
    }
  }
});

test("leaving a large terminal balance cannot hide the tax: remaining is included once", async () => {
  const inputs = baseInputs({
    startAge: 60,
    planningAge: 60,
    rrspBalance: 400000,
    annualReturn: 0
  });
  const path = await simulateStrategy(
    inputs,
    { type: "minimum-only" },
    ctxWith(flatTaxFn(0.4))
  );
  assertApprox(path.undiscountedIncrementalTax, 400000 * 0.4, 1e-6, "terminal tax");
  assertApprox(path.years[0].terminalInclusion, 400000, 1e-9, "inclusion");
});

test("optimizer agrees with a brute-force target grid on a short controlled case", async () => {
  const inputs = baseInputs({
    startAge: 60,
    planningAge: 62,
    rrspBalance: 60000,
    annualReturn: 0,
    inflation: 0,
    other: { amount: 20000, startAge: 60, endAge: null, indexation: 0 }
  });
  const taxFn = twoBracketTaxFn(40000, 0.2, 0.4);
  const taxCtx = ctxWith(taxFn, [40000]);
  const optimized = await optimizeTargetIncome(inputs, taxCtx, { coarseStep: 5000 });

  let bestPv = Infinity;
  let bestTarget = 0;
  for (let target = 0; target <= 80000; target += 2000) {
    const path = await simulateStrategy(
      inputs,
      { type: "target-income", targetStartYearDollars: target },
      taxCtx
    );
    if (path.pvIncrementalTax < bestPv - 1e-9) {
      bestPv = path.pvIncrementalTax;
      bestTarget = target;
    }
  }
  assertApprox(optimized.optimized.pvIncrementalTax, bestPv, 50, "brute-force PV");
  if (!optimized.usedBaseline) {
    assert.ok(
      Math.abs(optimized.targetStartYearDollars - bestTarget) <= 5000,
      `target ${optimized.targetStartYearDollars} vs brute ${bestTarget}`
    );
  }
});

test("real tax engine: age amount applies at 65 and OAS recovery uses the 2026 threshold", async () => {
  const data = await loadTaxData(2026, { fsDataRoot: DATA_ROOT });
  const young = computePersonalTax(
    { year: 2026, province: "ON", otherIncome: 40000, age: 40 },
    { dataOverride: data, roundToDollar: false }
  );
  const senior = computePersonalTax(
    { year: 2026, province: "ON", otherIncome: 40000, age: 65 },
    { dataOverride: data, roundToDollar: false }
  );
  assert.ok(senior.totals.totalIncomeTax < young.totals.totalIncomeTax);

  const below = computePersonalTax(
    { year: 2026, province: "ON", otherIncome: 95000, oasBenefits: 8000, age: 70 },
    { dataOverride: data, roundToDollar: false }
  );
  const above = computePersonalTax(
    { year: 2026, province: "ON", otherIncome: 120000, oasBenefits: 8000, age: 70 },
    { dataOverride: data, roundToDollar: false }
  );
  assert.equal(below.totals.oasRecoveryTax, 0);
  assert.ok(above.totals.oasRecoveryTax > 0);
  const expected = Math.min(8000, 0.15 * (above.totals.line23400 - 95323));
  assertApprox(above.totals.oasRecoveryTax, expected, 0.02, "OAS recovery");
});

test("real tax engine: RRIF income at 65+ can claim the pension amount; RRSP income cannot", async () => {
  const data = await loadTaxData(2026, { fsDataRoot: DATA_ROOT });
  const rrsp = computePersonalTax(
    {
      year: 2026,
      province: "ON",
      otherIncome: 30000,
      age: 66,
      eligiblePensionIncome: 0
    },
    { dataOverride: data, roundToDollar: false }
  );
  const rrif = computePersonalTax(
    {
      year: 2026,
      province: "ON",
      otherIncome: 30000,
      age: 66,
      eligiblePensionIncome: 20000
    },
    { dataOverride: data, roundToDollar: false }
  );
  assert.ok(rrif.totals.totalIncomeTax < rrsp.totals.totalIncomeTax);
});

test("real engine integration: zero RRSP and a short horizon complete without NaN", async () => {
  const result = await computeRrspWithdrawal({
    rrspBalance: 0,
    startAge: 70,
    planningAge: 73,
    annualReturn: 5,
    province: "ON",
    taxYear: 2026,
    inflation: 2
  });
  assert.equal(result.ok, true);
  assert.ok(Number.isFinite(result.baseline.pvIncrementalTax));
  assert.equal(result.usedBaseline, true);
});

test("materiality constant is documented and positive", () => {
  assert.equal(DISPLAY_MATERIALITY_DOLLARS, 50);
  assert.equal(OPTIMIZER_TIE_DOLLARS, 50);
});

test("CPP is off before the start age and indexed from the first modeled year", async () => {
  const inputs = baseInputs({
    startAge: 62,
    planningAge: 66,
    annualReturn: 0,
    rrspBalance: 0,
    cpp: { amount: 10000, startAge: 65, endAge: null, indexation: 0.02 }
  });
  const path = await simulateStrategy(inputs, { type: "minimum-only" }, ctxWith(flatTaxFn(0.3)));
  assert.equal(path.years.find((row) => row.age === 64).cpp, 0);
  assertApprox(path.years.find((row) => row.age === 65).cpp, 10000 * Math.pow(1.02, 3), 1e-9, "CPP at 65");
});

test("negative return reduces the account and never goes below zero", async () => {
  const inputs = baseInputs({
    startAge: 60,
    planningAge: 61,
    rrspBalance: 10000,
    annualReturn: -0.2
  });
  const path = await simulateStrategy(inputs, { type: "minimum-only" }, ctxWith(flatTaxFn(0.3)));
  assertApprox(path.years[0].investmentGrowth, -2000, 1e-9, "year-0 growth");
  assert.ok(path.years.every((row) => row.endingBalanceBeforeTerminal >= -1e-9));
});

test("Ontario and British Columbia produce different tax on the same withdrawal", async () => {
  const data = await loadTaxData(2026, { fsDataRoot: DATA_ROOT });
  const input = {
    year: 2026,
    otherIncome: 80000,
    age: 70,
    eligiblePensionIncome: 20000
  };
  const on = computePersonalTax({ ...input, province: "ON" }, { dataOverride: data, roundToDollar: false });
  const bc = computePersonalTax({ ...input, province: "BC" }, { dataOverride: data, roundToDollar: false });
  assert.ok(Math.abs(on.totals.totalIncomeTax - bc.totals.totalIncomeTax) > 1);
});

test("independent audit: default first baseline year and PV of a known tax path", async () => {
  const inputs = baseInputs({
    rrspBalance: 500000,
    startAge: 62,
    planningAge: 64,
    annualReturn: 0.05,
    inflation: 0
  });
  const path = await simulateStrategy(inputs, { type: "minimum-only" }, ctxWith(flatTaxFn(0.3)));
  assertApprox(path.years[0].openingBalance, 500000, 1e-9, "open");
  assertApprox(path.years[0].investmentGrowth, 25000, 1e-9, "growth");
  assert.equal(path.years[0].withdrawal, 0);
  assertApprox(path.years[0].endingBalance, 525000, 1e-9, "ending year 0");
  assertApprox(path.years[1].openingBalance, 525000, 1e-9, "open year 1");
  const last = path.years[path.years.length - 1];
  assert.ok(last.terminalInclusion > 0);
  let pv = 0;
  for (const row of path.years) {
    const expectedInc = 0.3 * (row.withdrawal + row.terminalInclusion);
    assertApprox(row.incrementalRegisteredTax, expectedInc, 1e-6, `inc tax age ${row.age}`);
    pv += row.incrementalRegisteredTax * row.discountFactor;
  }
  assertApprox(path.pvIncrementalTax, pv, 1e-6, "PV identity");
});

test("article Scenario A skips year-71 growth; the calculator does not", () => {
  // Article: 1.1e6 * 1.05^9 = 1,706,537 at 71, then * 5.40% at 72.
  // Calculator: grow through age 71 as well, so age-72 opening is 1.1e6 * 1.05^10.
  const articleAge71 = 1100000 * Math.pow(1.05, 9);
  const calcAge72Open = 1100000 * Math.pow(1.05, 10);
  const articleMin = articleAge71 * 0.054;
  const calcMin = calcAge72Open * 0.054;
  assert.ok(calcMin > articleMin + 1000, "year-71 growth raises the first RRIF minimum");
  assertApprox(articleMin, 92153, 50, "article rounded min");
});
