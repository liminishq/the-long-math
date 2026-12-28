/**
 * Vehicle ownership cost — golden and reference tests (independent expected values).
 */

import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { test } from "node:test";

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

require(join(__dirname, "..", "calculators", "vehicle-ownership-cost", "engine.js"));

const VOE = globalThis.VehicleOwnershipEngine;
assert.ok(VOE, "VehicleOwnershipEngine must load");

function approx(actual, expected, tol = 0.02, msg) {
  assert.ok(
    Number.isFinite(actual),
    msg || `expected finite number, got ${actual}`,
  );
  assert.ok(
    Math.abs(actual - expected) <= tol,
    msg || `expected ${actual} within ${tol} of ${expected}`,
  );
}

const global36 = {
  comparisonHorizonMonths: 36,
  annualInsurance: 0,
  annualMaintenance: 0,
  annualOtherOperating: 0,
  discountRateAnnual: 0,
};

test("Example A — cash purchase net ownership cost", () => {
  const r = VOE.computeScenario(
    {
      id: "a",
      transactionType: "cash",
      entryMode: "quick",
      purchasePrice: 30_000,
      resaleValue: 18_000,
      taxesIncludedInQuotes: true,
      tradeInAllowance: 0,
      tradeInDebt: 0,
      // No separate quote total: all purchase cash is derived from price.
    },
    global36,
  );
  assert.equal(r.valid, true);
  approx(r.totalNetOwnershipCost, 12_000);
  approx(r.effectiveMonthlyOwnershipCost, 12_000 / 36);
});

test("Example B — zero-interest financing matches Example A total cost", () => {
  const r = VOE.computeScenario(
    {
      id: "b",
      transactionType: "finance",
      entryMode: "quick",
      purchasePrice: 30_000,
      financingRatePct: 0,
      contractTermMonths: 60,
      paymentFrequency: "monthly",
      quotedPayment: 500,
      resaleValue: 18_000,
      taxesIncludedInQuotes: true,
      tradeInAllowance: 0,
      tradeInDebt: 0,
      cashDown: 0,
      cashDueUpfront: 0,
    },
    global36,
  );
  assert.equal(r.valid, true);
  approx(r.contractualPayment, 500);
  approx(r.totalPaymentsInHorizon, 18_000);
  approx(r.remainingLoanBalance, 12_000);
  approx(r.endingNetVehicleEquity, 6_000);
  approx(r.totalNetOwnershipCost, 12_000);
});

test("Example C — lease return at maturity", () => {
  const r = VOE.computeScenario(
    {
      id: "c",
      transactionType: "lease",
      entryMode: "quick",
      contractTermMonths: 36,
      paymentFrequency: "monthly",
      quotedPayment: 400,
      leaseUpfrontNonRefundable: 1000,
      leaseRefundableDeposits: 0,
      leaseReturnCharges: 0,
      firstPaymentIncludedInUpfront: false,
      tradeInAllowance: 0,
      tradeInDebt: 0,
      taxesIncludedInQuotes: true,
    },
    global36,
  );
  assert.equal(r.valid, true);
  approx(r.totalNetOwnershipCost, 15_400);
  approx(r.effectiveMonthlyOwnershipCost, 15_400 / 36, 0.05);
});

test("Example D — biweekly payment normalization", () => {
  approx(VOE.averageMonthlyEquivalent(450, "biweekly"), 975);
  approx(VOE.annualPaymentEquivalent(450, "biweekly"), 11_700);
});

test("biweekly differs from semi-monthly equivalent", () => {
  const bi = VOE.averageMonthlyEquivalent(450, "biweekly");
  const sm = VOE.averageMonthlyEquivalent(450, "semi_monthly");
  assert.notEqual(bi, sm);
});

test("loan paid off before comparison horizon — zero remaining balance", () => {
  const r = VOE.computeScenario(
    {
      id: "paid",
      transactionType: "finance",
      entryMode: "quick",
      purchasePrice: 12_000,
      financingRatePct: 0,
      contractTermMonths: 24,
      paymentFrequency: "monthly",
      quotedPayment: 500,
      resaleValue: 8_000,
      taxesIncludedInQuotes: true,
    },
    { ...global36, comparisonHorizonMonths: 36 },
  );
  assert.equal(r.valid, true);
  approx(r.remainingLoanBalance, 0);
  approx(r.totalPaymentsInHorizon, 12_000);
});

test("loan extends beyond horizon — positive remaining balance", () => {
  const r = VOE.computeScenario(
    {
      id: "ext",
      transactionType: "finance",
      purchasePrice: 30_000,
      financingRatePct: 5,
      contractTermMonths: 72,
      paymentFrequency: "monthly",
      resaleValue: 15_000,
      taxesIncludedInQuotes: true,
    },
    global36,
  );
  assert.equal(r.valid, true);
  assert.ok(r.remainingLoanBalance > 0);
});

test("positive and negative trade-in equity", () => {
  const pos = VOE.tradeInEquity(10_000, 3_000);
  assert.equal(pos, 7_000);
  const neg = VOE.tradeInEquity(8_000, 12_000);
  assert.equal(neg, -4_000);
});

test("manual tax override replaces calculated tax", () => {
  const t = VOE.resolveTax({ taxAmountManual: 2500, taxRatePct: 13, taxableBase: 10000 });
  assert.equal(t.source, "manual");
  assert.equal(t.taxAmount, 2500);
});

test("lease term mismatch blocks definitive comparison", () => {
  const r = VOE.computeScenario(
    {
      id: "lease_bad",
      transactionType: "lease",
      contractTermMonths: 48,
      quotedPayment: 400,
      leaseUpfrontNonRefundable: 0,
      taxesIncludedInQuotes: true,
    },
    global36,
  );
  assert.equal(r.valid, false);
  assert.ok(r.blocking.some((b) => b.code === "lease_term_mismatch"));
});

test("refundable lease deposit does not change zero-discount net cost", () => {
  const base = VOE.computeScenario(
    {
      id: "l1",
      transactionType: "lease",
      contractTermMonths: 36,
      quotedPayment: 300,
      taxesIncludedInQuotes: true,
      leaseUpfrontNonRefundable: 0,
      leaseRefundableDeposits: 500,
    },
    global36,
  );
  const noDep = VOE.computeScenario(
    {
      id: "l2",
      transactionType: "lease",
      contractTermMonths: 36,
      quotedPayment: 300,
      taxesIncludedInQuotes: true,
      leaseUpfrontNonRefundable: 0,
      leaseRefundableDeposits: 0,
    },
    global36,
  );
  assert.equal(base.valid, true);
  assert.equal(noDep.valid, true);
  approx(base.totalNetOwnershipCost, noDep.totalNetOwnershipCost);
});

test("first lease payment in upfront avoids double count", () => {
  const separate = VOE.computeScenario(
    {
      id: "l1",
      transactionType: "lease",
      contractTermMonths: 36,
      quotedPayment: 400,
      cashDueUpfront: 1400,
      leaseUpfrontNonRefundable: 1000,
      firstPaymentIncludedInUpfront: true,
      taxesIncludedInQuotes: true,
    },
    global36,
  );
  const stacked = VOE.computeScenario(
    {
      id: "l2",
      transactionType: "lease",
      contractTermMonths: 36,
      quotedPayment: 400,
      leaseUpfrontNonRefundable: 1000,
      firstPaymentIncludedInUpfront: false,
      taxesIncludedInQuotes: true,
    },
    global36,
  );
  approx(separate.totalNetOwnershipCost, stacked.totalNetOwnershipCost);
});

test("discounted cash flows with zero rate equals undiscounted", () => {
  const flows = [
    { month: 0, amount: 1000 },
    { month: 12, amount: 500 },
  ];
  assert.equal(VOE.npvOfCashFlows(flows, 0), 1500);
});

test("break-even resale for cash vs lease (Example A vs C)", () => {
  const state = VOE.defaultState();
  state.scenarios[0] = {
    id: "cash",
    transactionType: "cash",
    purchasePrice: 30_000,
    resaleValue: 18_000,
    taxesIncludedInQuotes: true,
  };
  state.scenarios[1] = {
    id: "lease",
    transactionType: "lease",
    contractTermMonths: 36,
    quotedPayment: 400,
    leaseUpfrontNonRefundable: 1000,
    taxesIncludedInQuotes: true,
  };
  const be = VOE.breakEvenResale(state, "cash", "lease");
  assert.equal(be.error, undefined);
  // Raise cash resale until cash net cost equals lease 15400: 30000 - S = 15400 => S = 14600? 
  // cash net = 30000 - S = 15400 => S = 14600
  approx(be.breakEvenResaleValue, 14_600);
});

test("identical financed scenarios produce equivalent costs", () => {
  const sc = {
    id: "x",
    transactionType: "finance",
    purchasePrice: 25_000,
    financingRatePct: 4.99,
    contractTermMonths: 60,
    paymentFrequency: "biweekly",
    resaleValue: 12_000,
    taxesIncludedInQuotes: true,
  };
  const a = VOE.computeScenario(sc, { ...global36, comparisonHorizonMonths: 48 });
  const b = VOE.computeScenario({ ...sc, id: "y" }, { ...global36, comparisonHorizonMonths: 48 });
  assert.equal(a.totalNetOwnershipCost, b.totalNetOwnershipCost);
});

test("quoted payment mismatch requires manual remaining balance", () => {
  const r = VOE.computeScenario(
    {
      id: "bad",
      transactionType: "finance",
      purchasePrice: 30_000,
      financingRatePct: 0,
      contractTermMonths: 60,
      quotedPayment: 600,
      resaleValue: 10_000,
      taxesIncludedInQuotes: true,
    },
    global36,
  );
  assert.equal(r.valid, false);
  assert.ok(r.blocking.some((b) => b.code === "manual_balance_required"));
});

test("compareScenarios marks lowest cost without negative reference percent", () => {
  const state = VOE.defaultState();
  state.scenarios[0].transactionType = "cash";
  state.scenarios[0].purchasePrice = 30_000;
  state.scenarios[0].resaleValue = 18_000;
  state.scenarios[1].transactionType = "lease";
  state.scenarios[1].contractTermMonths = 36;
  state.scenarios[1].quotedPayment = 400;
  state.scenarios[1].leaseUpfrontNonRefundable = 1000;
  state.scenarios[1].taxesIncludedInQuotes = true;
  const cmp = VOE.compareScenarios(state);
  assert.ok(cmp.hasDefinitiveLowest);
  const low = cmp.results.find((r) => r.isLowestCost);
  assert.ok(low);
  cmp.results.forEach((r) => {
    if (!r.isLowestCost && r.valid) {
      assert.ok(r.vsLowest.totalDollar >= 0);
    }
  });
});

/** Independent amortization: 30k, 0%, 60mo → 500/mo; 36 payments → 18k; balance 12k */
test("independent reference amortization for Example B", () => {
  const principal = 30_000;
  const payment = principal / 60;
  const paid36 = payment * 36;
  const balance = principal - paid36;
  assert.equal(payment, 500);
  assert.equal(paid36, 18_000);
  assert.equal(balance, 12_000);
  const engine = VOE.amortizeWithinHorizon({
    principal,
    annualRatePct: 0,
    termMonths: 60,
    frequency: "monthly",
    horizonMonths: 36,
  });
  approx(engine.totalPaidInHorizon, paid36);
  approx(engine.remainingBalance, balance);
});