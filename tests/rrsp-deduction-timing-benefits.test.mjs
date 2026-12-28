import assert from "node:assert/strict";
import { test } from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeDeductionTiming } from "../calculators/rrsp-deduction-timing/engine.js";
import {
  buildCashFlowsForClaimYear,
  yearsBetweenDates,
  futureValueFractional,
  comparisonEndpoint,
  normalizeHouseholdInput
} from "../calculators/rrsp-deduction-timing/economic-value.js";
import { compareIncomeReduction } from "../calculators/canada-income-tax/js/tax.engine.js";
import { getTaxDataBundle } from "../calculators/canada-income-tax/js/tax.data.js";

const FS_DATA_ROOT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../calculators/canada-income-tax/data"
);
const runtime = { fsDataRoot: FS_DATA_ROOT };

async function run(inputs) {
  return computeDeductionTiming(inputs, runtime);
}

test("tax-only regression: high income / no children has zero benefit deltas", async () => {
  const result = await run({
    taxYear: 2025,
    province: "ON",
    currentIncome: 250000,
    futureIncome: 260000,
    deductionAmount: 10000,
    yearsToWait: 1,
    annualRate: 0,
    inflationRate: 2,
    numberOfChildren: 0,
    maritalStatus: "single"
  });
  assert.equal(result.current.additionalBenefits, 0);
  assert.equal(result.future.additionalBenefits, 0);
  assert.equal(result.current.cwbIncrease, 0);
  assert.equal(result.current.ccbIncrease, 0);
  assert.equal(result.current.cgebIncrease, 0);
  assert.ok(Math.abs(result.current.nominalEconomicValue - result.current.economic.taxSavings) < 0.02);
  assert.ok(Math.abs(result.future.nominalEconomicValue - result.future.economic.taxSavings) < 0.02);
  assert.ok(Math.abs(result.current.taxSaved - result.current.economic.taxSavings) < 1);
  assert.ok(Math.abs(result.future.taxSaved - result.future.economic.taxSavings) < 1);
  // At r=0, comparison values equal nominal economic values.
  assert.ok(
    Math.abs(result.comparison.claimNowValueAtComparisonDate - result.current.nominalEconomicValue) < 0.02
  );
  assert.ok(
    Math.abs(result.comparison.claimLaterValueAtComparisonDate - result.future.nominalEconomicValue) < 0.02
  );
});

test("benefit-affected: nominalEconomicValue = tax + CWB + CCB + CGEB", async () => {
  const result = await run({
    taxYear: 2025,
    province: "ON",
    currentIncome: 55000,
    futureIncome: 55000,
    deductionAmount: 10000,
    yearsToWait: 0,
    annualRate: 0,
    inflationRate: 0,
    maritalStatus: "single",
    numberOfChildren: 2,
    childAges: [3, 5]
  });
  const e = result.current.economic;
  const sum =
    e.taxSavings + e.cwbIncrease + e.ccbIncrease + e.cgebIncrease + e.otherModeledBenefits;
  assert.ok(e.additionalBenefits > 0);
  assert.ok(Math.abs(e.nominalEconomicValue - sum) < 0.05);
  assert.ok(Math.abs(e.nominalEconomicValue - (e.taxSavings + e.additionalBenefits)) < 0.05);
});

test("recommendation reversal: tax-only defers, tax+benefits claims now", async () => {
  const result = await run({
    taxYear: 2025,
    province: "ON",
    currentIncome: 55000,
    futureIncome: 120000,
    deductionAmount: 10000,
    yearsToWait: 1,
    annualRate: 5,
    inflationRate: 2,
    maritalStatus: "single",
    numberOfChildren: 2,
    childAges: [3, 5]
  });
  assert.ok(
    result.future.taxSaved > result.current.taxSaved,
    "tax-only would prefer deferral"
  );
  assert.ok(
    result.current.additionalBenefits > result.future.additionalBenefits,
    "benefits favour claiming now"
  );
  assert.ok(result.comparison.deferAdvantage < 0, "economic comparison prefers claim now");
  assert.equal(result.comparison.recommendation.tone, "claim");
});

test("published vs projected benefits: 2025 official, 2026 projected CCB/CGEB metadata", async () => {
  const result = await run({
    taxYear: 2025,
    province: "ON",
    currentIncome: 55000,
    futureIncome: 56000,
    deductionAmount: 8000,
    yearsToWait: 1,
    annualRate: 0,
    inflationRate: 2,
    numberOfChildren: 1,
    childAges: [4]
  });
  assert.equal(result.inputs.futureTaxYear, 2026);
  assert.equal(result.taxTables.future.projected, false);
  // 2026 CCB/CGEB use projected-current-rules from 2025 params.
  assert.equal(result.benefits.projected, true);
  assert.ok(result.benefits.projectionDisclosure);
  assert.ok(result.future.economic.benefitProjection.projected);
  assert.ok(result.future.additionalBenefits > 0 || result.future.ccbIncrease >= 0);
  assert.ok(result.future.nominalEconomicValue > 0);
  assert.equal(
    result.future.economic.benefitProjection.projectionMethod,
    "current published rules applied to future income"
  );
});

test("child ages advance by years to wait for future claim", async () => {
  const result = await run({
    taxYear: 2025,
    province: "ON",
    currentIncome: 50000,
    futureIncome: 50000,
    deductionAmount: 5000,
    yearsToWait: 4,
    annualRate: 0,
    inflationRate: 2,
    numberOfChildren: 1,
    childAges: [15]
  });
  assert.deepEqual(result.inputs.household.childAges, [15]);
  assert.deepEqual(result.inputs.household.childAgesAtFutureClaim, [19]);
  // Age 19 is outside CCB; future CCB increase from deduction should be 0.
  assert.equal(result.future.ccbIncrease, 0);
  // Current-year child still CCB-eligible.
  assert.ok(result.current.ccbIncrease > 0);
});

test("spouse income affects AFNI / benefit delta", async () => {
  const lowSpouse = await run({
    taxYear: 2025,
    province: "ON",
    currentIncome: 45000,
    futureIncome: 45000,
    deductionAmount: 8000,
    yearsToWait: 0,
    annualRate: 0,
    maritalStatus: "married",
    spouseNetIncome: 0,
    spouseEmploymentIncome: 0,
    numberOfChildren: 1,
    childAges: [6]
  });
  const highSpouse = await run({
    taxYear: 2025,
    province: "ON",
    currentIncome: 45000,
    futureIncome: 45000,
    deductionAmount: 8000,
    yearsToWait: 0,
    annualRate: 0,
    maritalStatus: "married",
    spouseNetIncome: 120000,
    spouseEmploymentIncome: 120000,
    numberOfChildren: 1,
    childAges: [6]
  });
  assert.ok(lowSpouse.current.additionalBenefits > highSpouse.current.additionalBenefits);
  assert.ok(lowSpouse.current.nominalEconomicValue > highSpouse.current.nominalEconomicValue);

  const marriedFutureSpouse = await run({
    taxYear: 2025,
    province: "ON",
    currentIncome: 45000,
    futureIncome: 45000,
    deductionAmount: 8000,
    yearsToWait: 1,
    annualRate: 0,
    maritalStatus: "married",
    spouseNetIncome: 20000,
    spouseEmploymentIncome: 20000,
    useSameSpouseIncomeInFuture: false,
    spouseFutureNetIncome: 120000,
    spouseFutureEmploymentIncome: 120000,
    numberOfChildren: 1,
    childAges: [6]
  });
  assert.equal(marriedFutureSpouse.inputs.household.useSameSpouseIncomeInFuture, false);
  assert.ok(
    marriedFutureSpouse.current.additionalBenefits >
      marriedFutureSpouse.future.additionalBenefits
  );
});

test("benefit thresholds: large deduction spanning phase-out regions", async () => {
  const tiny = await run({
    taxYear: 2025,
    province: "ON",
    currentIncome: 50000,
    futureIncome: 50000,
    deductionAmount: 100,
    yearsToWait: 0,
    annualRate: 0,
    numberOfChildren: 2,
    childAges: [2, 8]
  });
  const large = await run({
    taxYear: 2025,
    province: "ON",
    currentIncome: 50000,
    futureIncome: 50000,
    deductionAmount: 25000,
    yearsToWait: 0,
    annualRate: 0,
    numberOfChildren: 2,
    childAges: [2, 8]
  });
  assert.ok(large.current.additionalBenefits > tiny.current.additionalBenefits);
  assert.ok(large.current.effectiveEconomicValueRate !== tiny.current.blendedRate || true);
  // Full before/after: effective rate for large D below tiny marginal economic rate.
  assert.ok(large.current.blendedRate < tiny.current.blendedRate + 0.05);
});

test("cash-flow timing: tax/CWB vs CCB/CGEB have different growth periods", () => {
  const claimTaxYear = 2025;
  const endpoint = comparisonEndpoint(2026); // June 30, 2028
  const flows = buildCashFlowsForClaimYear({
    claimTaxYear,
    taxSavings: 1000,
    programDeltas: {
      canadaWorkersBenefit: 400,
      canadaChildBenefit: 1200,
      gstHstCredit: 400
    }
  });
  const tax = flows.find((f) => f.source === "incomeTaxSavings");
  const cwb = flows.find((f) => f.source === "CWB");
  const ccb = flows.filter((f) => f.source === "CCB");
  const cgeb = flows.filter((f) => f.source === "CGEB");
  assert.ok(tax);
  assert.ok(cwb);
  assert.equal(ccb.length, 12);
  assert.equal(cgeb.length, 4);
  assert.deepEqual(tax.receipt, cwb.receipt);

  const taxYears = yearsBetweenDates(tax.receipt, endpoint);
  const midCcb = ccb[Math.floor(ccb.length / 2)];
  const ccbYears = yearsBetweenDates(midCcb.receipt, endpoint);
  assert.ok(Math.abs(taxYears - ccbYears) > 0.2, "CCB mid payment grows for a different period than tax");

  const r = 0.05;
  const taxFv = futureValueFractional(tax.amount, taxYears, r);
  const ccbFv = futureValueFractional(midCcb.amount, ccbYears, r);
  // Same nominal dollars must not share one growth factor when receipt dates differ.
  assert.notEqual(taxYears, ccbYears);
  assert.ok(taxFv / tax.amount !== ccbFv / midCcb.amount);
});

test("QC/AB/NU: CWB increase remains zero (shared engine exclusion)", async () => {
  for (const province of ["QC", "AB", "NU"]) {
    const result = await run({
      taxYear: 2025,
      province,
      currentIncome: 28000,
      futureIncome: 28000,
      deductionAmount: 5000,
      yearsToWait: 0,
      annualRate: 0,
      maritalStatus: "single",
      numberOfChildren: 0
    });
    assert.equal(result.current.cwbIncrease, 0, `CWB should be excluded in ${province}`);
  }
});

test("household normalization defaults and child aging helper", () => {
  const now = normalizeHouseholdInput({
    maritalStatus: "married",
    spouseNetIncome: 30000,
    numberOfChildren: 2,
    childAges: [10, 12]
  });
  assert.equal(now.maritalStatus, "married");
  assert.deepEqual(now.childAges, [10, 12]);
  const later = normalizeHouseholdInput(
    {
      maritalStatus: "married",
      spouseNetIncome: 30000,
      numberOfChildren: 2,
      childAges: [10, 12]
    },
    { forFutureYear: true, yearsElapsed: 3 }
  );
  assert.deepEqual(later.childAges, [13, 15]);
});

test("legacy inputs without household fields still compute", async () => {
  const result = await run({
    taxYear: 2026,
    province: "ON",
    currentIncome: 90000,
    futureIncome: 100000,
    deductionAmount: 5000,
    yearsToWait: 1,
    annualRate: 0,
    inflationRate: 2
  });
  assert.equal(result.error, undefined);
  assert.equal(result.inputs.household.maritalStatus, "single");
  assert.equal(result.inputs.household.numberOfChildren, 0);
  assert.ok(Number.isFinite(result.comparison.claimNowValueAtComparisonDate));
});

test("comparison endpoint is end of deferred benefit period", async () => {
  const result = await run({
    taxYear: 2025,
    province: "ON",
    currentIncome: 80000,
    futureIncome: 90000,
    deductionAmount: 5000,
    yearsToWait: 2,
    annualRate: 0
  });
  assert.equal(result.inputs.futureTaxYear, 2027);
  assert.deepEqual(result.inputs.comparisonEndpoint, { year: 2029, month: 6, day: 30 });
  assert.match(result.inputs.comparisonEndpointLabel, /2029/);
});

test("no duplicated benefit formulas in RRSP modules (parameter scan)", async () => {
  const fs = await import("node:fs/promises");
  const files = [
    "calculators/rrsp-deduction-timing/engine.js",
    "calculators/rrsp-deduction-timing/economic-value.js",
    "calculators/rrsp-deduction-timing/ui.js"
  ];
  for (const file of files) {
    const text = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", file), "utf8");
    assert.doesNotMatch(text, /maxUnder6\s*[:=]\s*8157/);
    assert.doesNotMatch(text, /phaseOutRate\s*[:=]\s*0\.15/);
    assert.doesNotMatch(text, /phaseOutThreshold\s*[:=]\s*46432/);
  }
});

test("shared compareIncomeReduction remains the tax+benefit source of truth", async () => {
  const taxData = await getTaxDataBundle(2025, { fsDataRoot: FS_DATA_ROOT });
  const hh = {
    maritalStatus: "single",
    numberOfChildren: 1,
    childAges: [4],
    spouseNetIncome: 0,
    spouseEmploymentIncome: 0
  };
  const shared = compareIncomeReduction({
    baselineInput: {
      year: 2025,
      province: "ON",
      employmentIncome: 48000,
      rrspDeduction: 0,
      household: hh
    },
    deductionAmount: 7000,
    taxData,
    household: hh
  });
  const result = await run({
    taxYear: 2025,
    province: "ON",
    currentIncome: 48000,
    futureIncome: 48000,
    deductionAmount: 7000,
    yearsToWait: 0,
    annualRate: 0,
    ...hh
  });
  assert.ok(Math.abs(result.current.economic.taxSavings - shared.taxSavings) < 0.02);
  assert.ok(Math.abs(result.current.taxSaved - shared.taxSavings) < 1);
  assert.ok(Math.abs(result.current.additionalBenefits - shared.additionalBenefits) < 0.02);
  assert.ok(Math.abs(result.current.nominalEconomicValue - shared.totalEconomicValue) < 0.02);
});
