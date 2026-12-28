/**
 * Remediation regression tests (audit-driven).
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

const g = {
  comparisonHorizonMonths: 36,
  annualInsurance: 0,
  annualMaintenance: 0,
  annualOtherOperating: 0,
  discountRateAnnual: 0,
};

function approx(a, e, tol = 0.02) {
  assert.ok(Math.abs(a - e) <= tol, `${a} vs ${e}`);
}

test("blank tax manual still allows rate-based tax", () => {
  const t = VOE.resolveTax({
    taxAmountManual: "",
    taxRatePct: 13,
    taxableBase: 30_000,
  });
  assert.equal(t.source, "rate");
  approx(t.taxAmount, 3900);
});

test("explicit manual tax zero", () => {
  const t = VOE.resolveTax({ taxAmountManual: 0, taxRatePct: 13, taxableBase: 30_000 });
  assert.equal(t.source, "manual");
  assert.equal(t.taxAmount, 0);
});

test("cash $30k + 13% tax excl + $18k resale = $15,900", () => {
  const r = VOE.computeScenario(
    {
      id: "taxcash",
      transactionType: "cash",
      entryMode: "quick",
      purchasePrice: 30_000,
      taxesIncludedInQuotes: false,
      taxRatePct: 13,
      taxAmountManual: "",
      resaleValue: 18_000,
    },
    g,
  );
  assert.equal(r.valid, true);
  approx(r.totalNetOwnershipCost, 15_900);
});

test("cash $30k price with $5k down still costs $12k net (down not extra)", () => {
  const r = VOE.computeScenario(
    {
      id: "down",
      transactionType: "cash",
      purchasePrice: 30_000,
      taxesIncludedInQuotes: true,
      cashDown: 5000,
      resaleValue: 18_000,
    },
    g,
  );
  approx(r.totalNetOwnershipCost, 12_000);
});

test("$30k signing on $30k cash is $30k not $60k", () => {
  const r = VOE.computeScenario(
    {
      id: "sign",
      transactionType: "cash",
      purchasePrice: 30_000,
      taxesIncludedInQuotes: true,
      cashDueUpfront: 30_000,
      resaleValue: 18_000,
    },
    g,
  );
  approx(r.initialCashExpenditure, 30_000);
  approx(r.totalNetOwnershipCost, 12_000);
});

test("finance $5k down on $30k → $25k financed", () => {
  const blocking = [];
  const ledger = VOE.buildAcquisitionLedger(
    {
      transactionType: "finance",
      entryMode: "quick",
      purchasePrice: 30_000,
      taxesIncludedInQuotes: true,
      cashDown: 5000,
    },
    blocking,
  );
  assert.equal(blocking.length, 0);
  approx(ledger.amountFinanced, 25_000);
});

test("negative trade equity once — $17k net at 0%", () => {
  const r = VOE.computeScenario(
    {
      id: "neg",
      transactionType: "finance",
      purchasePrice: 30_000,
      financingRatePct: 0,
      contractTermMonths: 36,
      quotedPayment: 972.22,
      taxesIncludedInQuotes: true,
      tradeInAllowance: 10_000,
      tradeInDebt: 15_000,
      resaleValue: 18_000,
    },
    g,
  );
  assert.equal(r.valid, true);
  approx(r.totalNetOwnershipCost, 17_000, 50);
});

test("lease pre-tax $400 × 36 at 13% = $16,272 payments", () => {
  const r = VOE.computeScenario(
    {
      id: "ltax",
      transactionType: "lease",
      contractTermMonths: 36,
      quotedPayment: 400,
      taxesIncludedInQuotes: false,
      taxRatePct: 13,
      leaseUpfrontNonRefundable: 0,
    },
    g,
  );
  assert.equal(r.valid, true);
  approx(r.totalPaymentsInHorizon, 16_272);
});

test("break-even with manual balance $12k vs $400×36 lease", () => {
  const state = {
    global: g,
    scenarios: [
      {
        id: "fin",
        transactionType: "finance",
        purchasePrice: 30_000,
        financingRatePct: 0,
        contractTermMonths: 60,
        quotedPayment: 500,
        manualRemainingBalance: 12_000,
        taxesIncludedInQuotes: true,
        resaleValue: 18_000,
      },
      {
        id: "lease",
        transactionType: "lease",
        contractTermMonths: 36,
        quotedPayment: 400,
        taxesIncludedInQuotes: true,
        leaseUpfrontNonRefundable: 0,
      },
    ],
  };
  state.scenarios[0].manualBalanceFingerprint = VOE.manualBalanceFingerprint(state.scenarios[0], state.global);
  const be = VOE.breakEvenResale(state, "fin", "lease");
  approx(be.breakEvenResaleValue, 15_600, 1);
});

test("compareScenarios suppresses definitive lowest if any incomplete", () => {
  const state = VOE.defaultState();
  state.scenarios[0].resaleValue = 18_000;
  state.scenarios[1].contractTermMonths = 48;
  const c = VOE.compareScenarios(state);
  assert.equal(c.hasDefinitiveLowest, false);
});

test("default Example B from defaultState", () => {
  const state = VOE.defaultState();
  const r = VOE.computeScenario(state.scenarios[0], state.global);
  assert.equal(r.valid, true);
  approx(r.remainingLoanBalance, 12_000);
  approx(r.endingNetVehicleEquity, 6_000);
  approx(r.totalNetOwnershipCost, 12_000);
});

test("null financing rate blocks rather than assuming zero", () => {
  const r = VOE.computeScenario(
    {
      id: "norate",
      transactionType: "finance",
      purchasePrice: 30_000,
      financingRatePct: "",
      contractTermMonths: 60,
      taxesIncludedInQuotes: true,
      resaleValue: 10_000,
    },
    g,
  );
  assert.equal(r.valid, false);
});

const cash = { id: "cash", transactionType: "cash", purchasePrice: 30000, resaleValue: 18000, taxesIncludedInQuotes: true };
const finance = { ...cash, id: "finance", transactionType: "finance", financingRatePct: 0, contractTermMonths: 60 };
const lease = { id: "lease", transactionType: "lease", contractTermMonths: 36, quotedPayment: 400, taxesIncludedInQuotes: true };
const sum = (flows) => flows.reduce((a, e) => a + e.amount, 0);

function assertReconciled(r, global) {
  assert.equal(r.valid, true, JSON.stringify(r.blocking));
  const flows = r.cashFlows;
  assert.ok(flows.every((e) => Number.isFinite(e.amount) && e.month >= 0 && e.month <= global.comparisonHorizonMonths));
  approx(sum(flows), r.totalNetOwnershipCost, 0.006);
  const annual = (global.discountRateAnnual ?? 0) / 100;
  approx(sum(flows.map((e) => ({ amount: e.amount / (1 + annual) ** (e.month / 12) }))),
    r.discountedNetOwnershipCost, 0.006);
  const upfront = flows.filter((e) => e.month === 0);
  approx(sum(upfront), r.initialEconomicOutlay, 0.006);
  approx(sum(upfront.filter((e) => e.kind !== "trade_equity")), r.initialCashExpenditure, 0.006);
  approx(sum(flows.filter((e) => e.kind === "trade_equity")), r.positiveTradeEquity, 0.006);
  approx(sum(flows.filter((e) => e.kind === "operating")), r.totalOperatingExpenses, 0.006);
  approx(sum(flows.filter((e) => e.kind === "terminal_equity")), -r.endingNetVehicleEquity, 0.006);
  approx(sum(flows.filter((e) => e.kind.endsWith("_payment"))), r.totalPaymentsInHorizon, 0.006);
  if (r.transactionType !== "lease") {
    approx(r.estimatedResaleValue - r.remainingLoanBalance, r.endingNetVehicleEquity);
  }
}

test("positive trade equity is a single noncash contribution in cash, finance and lease", () => {
  for (const [sc, cost, cashAtSigning] of [[cash, 12000, 25000], [finance, 12000, 0], [lease, 19400, 0]]) {
    const r = VOE.computeScenario({ ...sc, tradeInAllowance: 7000, tradeInDebt: 2000 }, g);
    assertReconciled(r, g);
    assert.equal(r.totalNetOwnershipCost, cost);
    assert.equal(r.initialCashExpenditure, cashAtSigning);
    assert.equal(r.initialEconomicOutlay, cashAtSigning + 5000);
  }
});

test("negative trade equity is counted once for cash, finance and both lease treatments", () => {
  const trade = { tradeInAllowance: 2000, tradeInDebt: 7000 };
  for (const sc of [cash, finance]) {
    const r = VOE.computeScenario({ ...sc, ...trade }, g);
    assertReconciled(r, g);
    assert.equal(r.totalNetOwnershipCost, 17000);
    assert.equal(r.negativeTradeEquity, 5000);
  }
  const atSigning = VOE.computeScenario({ ...lease, ...trade, leaseNegativeEquityMode: "paid_at_signing", cashDueUpfront: 5000 }, g);
  assertReconciled(atSigning, g);
  assert.equal(atSigning.initialCashExpenditure, 5000);
  assert.equal(atSigning.totalNetOwnershipCost, 19400);
  const inQuote = VOE.computeScenario({ ...lease, ...trade, leaseNegativeEquityMode: "in_quote", quotedPayment: 550 }, g);
  assertReconciled(inQuote, g);
  assert.equal(inQuote.initialCashExpenditure, 0);
  assert.equal(inQuote.totalNetOwnershipCost, 19800);
  for (const sc of [{ ...lease, ...trade }, { ...lease, ...trade, leaseNegativeEquityMode: "paid_at_signing", cashDueUpfront: 0 }]) {
    assert.equal(VOE.computeScenario(sc, g).valid, false);
  }
});

test("cash signing totals must cover the purchase; finance signing reconciles down and separate fees", () => {
  for (const total of [0, 5000]) assert.equal(VOE.computeScenario({ ...cash, cashDueUpfront: total }, g).valid, false);
  const withDown = { ...finance, contractTermMonths: 25, quotedPayment: 1000 };
  for (const quote of [{ cashDown: 5000 }, { cashDueUpfront: 5000 }, { cashDueUpfront: 5000, cashDown: 5000 }]) {
    const r = VOE.computeScenario({ ...withDown, ...quote }, g);
    assertReconciled(r, g);
    assert.equal(r.amountFinanced, 25000);
    assert.equal(r.totalNetOwnershipCost, 12000);
  }
  const r = VOE.computeScenario({ ...withDown, cashDueUpfront: 5500, cashDown: 5000, purchaseSigningFees: 500 }, g);
  assertReconciled(r, g);
  assert.equal(r.amountFinanced, 25000);
  assert.equal(r.totalNetOwnershipCost, 12500);
  assert.equal(VOE.computeScenario({ ...withDown, cashDueUpfront: 5500, cashDown: 5000 }, g).valid, false);
});

test("lease signing total and breakdown reconcile without duplicating cash or refunds", () => {
  const first = { ...lease, firstPaymentIncludedInUpfront: true, leaseRefundableDeposits: 1000 };
  for (const quote of [
    { leaseUpfrontNonRefundable: 500 },
    { cashDueUpfront: 1900, leaseUpfrontNonRefundable: 500 },
    { cashDueUpfront: 1900 }, // known deposit and first payment make the fee unambiguous
  ]) {
    const r = VOE.computeScenario({ ...first, ...quote }, g);
    assertReconciled(r, g);
    assert.equal(r.initialCashExpenditure, 1900);
    assert.equal(r.totalNetOwnershipCost, 14900);
    assert.equal(r.leasePaymentsCounted, 36);
  }
  assert.equal(VOE.computeScenario({ ...lease, firstPaymentIncludedInUpfront: true, cashDueUpfront: 1900 }, g).valid, false);
  const totalOnly = VOE.computeScenario({ ...lease, firstPaymentIncludedInUpfront: true, cashDueUpfront: 400 }, g);
  assertReconciled(totalOnly, g);
  assert.equal(totalOnly.totalNetOwnershipCost, 14400);
});

test("lease tax is required for pre-tax quotes and applies per payment, not to tax-inclusive signing fees", () => {
  const preTax = { ...lease, taxesIncludedInQuotes: false, leaseUpfrontNonRefundable: 500, firstPaymentIncludedInUpfront: true };
  assert.equal(VOE.computeScenario(preTax, g).valid, false);
  for (const [input, tax] of [[{ taxAmountManual: 12, taxRatePct: 13 }, 12], [{ taxRatePct: 0 }, 0], [{ taxAmountManual: 0 }, 0]]) {
    const r = VOE.computeScenario({ ...preTax, ...input }, g);
    assertReconciled(r, g);
    assert.equal(r.totalNetOwnershipCost, 500 + 36 * (400 + tax));
    assert.equal(r.initialCashExpenditure, 900 + tax);
  }
});

test("first lease payment at signing is a true annuity due", () => {
  const global = { ...g, discountRateAnnual: 8 };
  const r = VOE.computeScenario({ ...lease, firstPaymentIncludedInUpfront: true }, global);
  assertReconciled(r, global);
  assert.deepEqual(r.cashFlows.filter((e) => e.kind === "lease_payment").map((e) => e.month),
    Array.from({ length: 36 }, (_, i) => i));
  assert.equal(r.discountedNetOwnershipCost, 12899.80);
});

test("odd terms have the full loan and lease count at maturity across all frequencies", () => {
  for (const [paymentFrequency, term, perYear, count] of [
    ["weekly", 31, 52, 134], ["weekly", 35, 52, 152], ["biweekly", 33, 26, 72],
    ["semi_monthly", 31, 24, 62], ["monthly", 31, 12, 31],
  ]) {
    const global = { ...g, comparisonHorizonMonths: term };
    const contract = { contractTermMonths: term, paymentFrequency };
    const p = VOE.computeScenario({ ...finance, ...contract, financingRatePct: 7 }, global);
    const l = VOE.computeScenario({ ...lease, ...contract }, global);
    for (const [r, kind] of [[p, "financing_payment"], [l, "lease_payment"]]) {
      assertReconciled(r, global);
      const payments = r.cashFlows.filter((e) => e.kind === kind);
      assert.equal(payments.length, count);
      assert.equal(payments.at(-1).month, Math.min(term, count * 12 / perYear));
    }
    assert.equal(p.remainingLoanBalance, 0);
    assert.equal(l.leasePaymentsCounted, count);
  }
});

test("rounded model payments close the balance, capping overpayment or adjusting the last payment visibly", () => {
  for (const [payment, last] of [[333.33, 333.34], [333.34, 333.32]]) {
    const r = VOE.computeScenario({ ...finance, purchasePrice: 1000, resaleValue: 0,
      contractTermMonths: 3, quotedPayment: payment }, g);
    assertReconciled(r, g);
    assert.equal(r.remainingLoanBalance, 0);
    approx(r.cashFlows.filter((e) => e.kind === "financing_payment").at(-1).amount, last, 1e-8);
    assert.ok(r.warnings.some((w) => w.code === "final_payment_adjusted"));
  }
});

test("verified quote uses actual stream and suppresses modeled interest; horizon and loan edits invalidate it", () => {
  const sc = { ...finance, quotedPayment: 1000, manualRemainingBalance: 9000 };
  sc.manualBalanceFingerprint = VOE.manualBalanceFingerprint(sc, g);
  const r = VOE.computeScenario(sc, g);
  assertReconciled(r, g);
  assert.equal(r.totalPaymentsInHorizon, 36000);
  assert.equal(r.remainingLoanBalance, 9000);
  assert.equal(r.totalFinancingInterest, null);
  for (const edit of [{ cashDown: 5 }, { tradeInDebt: 10 }, { taxesIncludedInQuotes: false, taxAmountManual: 15 },
    { contractTermMonths: 61 }, { quotedPayment: 1001 }, { manualRemainingBalance: 9001 },
    { paymentFrequency: "weekly" }, { financingRatePct: 1 }, { cashDueUpfront: 5000 }]) {
    assert.equal(VOE.computeScenario({ ...sc, ...edit }, g).valid, false);
  }
  assert.equal(VOE.computeScenario(sc, { ...g, comparisonHorizonMonths: 24 }).valid, false);
  assert.equal(VOE.computeScenario({ ...sc, quotedPayment: "", manualRemainingBalance: "" }, g).valid, true);
  const shorter = { ...sc, contractTermMonths: 36 };
  shorter.manualBalanceFingerprint = VOE.manualBalanceFingerprint(shorter, g);
  assert.equal(VOE.computeScenario(shorter, g).valid, false);

  // An absolute difference under $0.50 can still make a model pay off much too early.
  const global = { ...g, comparisonHorizonMonths: 60 };
  const tiny = { ...finance, purchasePrice: 30, resaleValue: 0, quotedPayment: 0.75, manualRemainingBalance: 0 };
  tiny.manualBalanceFingerprint = VOE.manualBalanceFingerprint(tiny, global);
  const full = VOE.computeScenario(tiny, global);
  assertReconciled(full, global);
  assert.equal(full.cashFlows.filter((e) => e.kind === "financing_payment").length, 60);
  assert.equal(full.totalPaymentsInHorizon, 45);
  assert.equal(full.totalFinancingInterest, null);
});

test("tax-exclusive purchases cannot reuse an untaxed loan and balance", () => {
  const sc = { ...finance, taxesIncludedInQuotes: false, taxAmountManual: 3900, quotedPayment: 500, manualRemainingBalance: 12000 };
  sc.manualBalanceFingerprint = VOE.manualBalanceFingerprint(sc, g);
  assert.equal(VOE.computeScenario(sc, g).valid, false);
  const valid = { ...sc, quotedPayment: 565, manualRemainingBalance: "" };
  const r = VOE.computeScenario(valid, g);
  assertReconciled(r, g);
  assert.equal(r.remainingLoanBalance, 13560);
  assert.equal(r.totalNetOwnershipCost, 15900);
});

test("break-even substitution uses the same ledger for trade, taxes and verified quotes", () => {
  const ref = { ...lease, firstPaymentIncludedInUpfront: true, cashDueUpfront: 1900, leaseRefundableDeposits: 1000 };
  const quoted = { ...finance, tradeInAllowance: 5000, taxesIncludedInQuotes: false, taxAmountManual: 2000,
    quotedPayment: 750, manualRemainingBalance: 9000 };
  quoted.manualBalanceFingerprint = VOE.manualBalanceFingerprint(quoted, g);
  for (const [sc, expected] of [[{ ...cash, tradeInAllowance: 5000, taxesIncludedInQuotes: false, taxAmountManual: 2000 }, 17100], [quoted, 26100]]) {
    const state = { global: g, scenarios: [sc, ref] };
    const be = VOE.breakEvenResale(state, sc.id, ref.id);
    assert.equal(be.breakEvenResaleValue, expected);
    assert.equal(VOE.computeScenario({ ...sc, resaleValue: be.breakEvenResaleValue }, g).totalNetOwnershipCost, 14900);
    assert.equal(VOE.breakEvenResale(state, sc.id, sc.id).error, "same_scenario");
  }
  for (const sc of [{ ...finance, contractTermMonths: 0 }, { ...finance, contractTermMonths: 36.1 },
    { ...finance, manualRemainingBalance: 9000 }, { ...cash, cashDueUpfront: 5000 }]) {
    assert.equal(VOE.breakEvenResale({ global: g, scenarios: [sc, ref] }, sc.id, ref.id).error, "purchase_incomplete");
  }
  const cheap = { ...cash, purchasePrice: 1000 };
  assert.equal(VOE.breakEvenResale({ global: g, scenarios: [cheap, ref] }, cheap.id, ref.id).negativeThreshold, true);
});

test("missing and invalid financial inputs block while applicable explicit zeros remain valid", () => {
  const invalidScenarios = [
    { ...cash, entryMode: "detailed" }, { ...cash, entryMode: "detailed", negotiatedPrice: -1 },
    { ...cash, resaleValue: -1 }, { ...cash, tradeInDebt: -1 }, { ...finance, cashDown: -1 },
    { ...finance, manualRemainingBalance: -1 }, { ...finance, financingRatePct: -1 },
    { ...finance, quotedPayment: 0 }, { ...finance, quotedPayment: -1 }, { ...finance, quotedPayment: "junk" },
    { ...finance, contractTermMonths: 1e9 }, { ...cash, purchasePrice: 1e100 },
    { ...lease, leaseUpfrontNonRefundable: -1 }, { ...lease, leaseRefundableDeposits: -1 },
    { ...lease, cashDueUpfront: -1 }, { ...lease, tradeInAllowance: -1 }, { ...lease, leaseReturnCharges: -1 },
    { ...lease, quotedPayment: -1 }, { ...lease, taxesIncludedInQuotes: false, taxAmountManual: -1 },
    { ...cash, operatingOverrides: { annualFuel: "junk" } }, { ...cash, operatingOverrides: { annualInsurance: -1 } },
  ];
  for (const sc of invalidScenarios) assert.equal(VOE.computeScenario(sc, g).valid, false, JSON.stringify(sc));
  for (const invalid of [{ discountRateAnnual: -100 }, { discountRateAnnual: -200 }, { discountRateAnnual: "oops" },
    { comparisonHorizonMonths: 36.5 }, { comparisonHorizonMonths: 1e9 }, { annualDrivingDistance: 20000 },
    { annualInsurance: "bad" }, { comparisonHorizonMonths: 600, discountRateAnnual: -99.99999999999 }]) {
    assert.equal(VOE.computeScenario(cash, { ...g, ...invalid }).valid, false, JSON.stringify(invalid));
  }
  assertReconciled(VOE.computeScenario({ ...cash, entryMode: "detailed", negotiatedPrice: 0, resaleValue: 0 }, g), g);
  assertReconciled(VOE.computeScenario({ ...lease, quotedPayment: 0 }, g), g);
  assert.ok(VOE.computeScenario({ ...finance, resaleHorizonMonths: 36 }, { ...g, comparisonHorizonMonths: 24 })
    .warnings.some((w) => w.code === "resale_horizon_changed"));
});

test("zero fuel override supersedes shared fuel and zero sensitivity stays at baseline", () => {
  const global = { ...g, annualDrivingDistance: 20000, fuelConsumptionLPer100Km: 10, fuelPricePerLitre: 1.5 };
  assert.equal(VOE.computeScenario(cash, global).totalOperatingExpenses, 9000);
  const sc = { ...cash, operatingOverrides: { annualFuel: 0 } };
  const r = VOE.computeScenario(sc, global);
  assertReconciled(r, global);
  assert.equal(r.totalOperatingExpenses, 0);
  const state = { global, scenarios: [sc, lease, { ...sc, id: "tie" }] };
  assert.deepEqual(VOE.depreciationSensitivity(state, sc.id, { percentBand: 0 }).rows.map((row) => row.netOwnershipCost), [12000, 12000, 12000]);
  assert.equal(VOE.depreciationSensitivity(state, sc.id, { percentBand: 101 }).error, "band_too_large");
  const ranked = VOE.compareScenarios(state);
  for (const i of [0, 2]) assert.deepEqual(ranked.results[i].vsLowest, { totalDollar: 0, effectiveMonthlyDollar: 0, totalPercent: 0 });
  assert.equal(VOE.compareScenarios(VOE.defaultState()).results[1].vsLowest.effectiveMonthlyDollar, 94.44);
});

test("saved state normalizes malformed records without losing literal text or duplicating IDs", () => {
  const name = '<b id="audit-marker">Test</b>';
  const state = VOE.normalizeLoadedState({
    global: { comparisonHorizonUnit: ["years"], comparisonHorizonMonths: 36, sensitivityScenarioId: "missing" },
    scenarios: [null, { ...cash, name }, { ...cash, id: cash.id, name: [], operatingOverrides: null },
      { ...lease, leaseNegativeEquityMode: "paid_at_signing", firstPaymentIncludedInUpfront: "false" }],
  });
  assert.equal(state.scenarios.length, 3);
  assert.equal(state.scenarios[0].name, name);
  assert.equal(new Set(state.scenarios.map((sc) => sc.id)).size, 3);
  assert.equal(state.scenarios[2].firstPaymentIncludedInUpfront, false);
  assert.equal(state.scenarios[2].leaseNegativeEquityMode, "paid_at_signing");
  assert.equal(state.global.sensitivityScenarioId, "");
  assert.equal(state.global.comparisonHorizonUnit, "months");
  assert.ok(!state.scenarios.some((sc) => sc.id === VOE.generateScenarioId(state.scenarios)));
});

test("50,000 seeded local cases reconcile every valid cash, loan and lease ledger", () => {
  let seed = 0x51cac1e;
  const random = (n) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 * n;
  for (let i = 0; i < 50000; i += 1) {
    const m = 1 + Math.floor(random(120));
    const global = { ...g, comparisonHorizonMonths: m, discountRateAnnual: i % 2 ? 0 : random(50) - 25 };
    const equity = Math.floor(random(20000)) - 10000;
    const price = 18000 + Math.floor(random(82000));
    const resale = Math.floor(random(110000));
    const trade = { tradeInAllowance: Math.max(equity, 0), tradeInDebt: Math.max(-equity, 0) };
    const freq = ["weekly", "biweekly", "semi_monthly", "monthly"][Math.floor(random(4))];
    const perYear = { weekly: 52, biweekly: 26, semi_monthly: 24, monthly: 12 }[freq];
    if (i % 3 === 0) {
      const r = VOE.computeScenario({ ...cash, ...trade, purchasePrice: price, resaleValue: resale }, global);
      assertReconciled(r, global);
      assert.equal(r.totalNetOwnershipCost, price - Math.min(equity, 0) - resale);
    } else if (i % 3 === 1) {
      const down = Math.floor(random(5000));
      const term = 1 + Math.floor(random(120));
      const rate = i % 5 === 0 ? 0 : random(20) + 0.01;
      const r = VOE.computeScenario({ ...finance, ...trade, cashDown: down, purchasePrice: price, resaleValue: resale,
        contractTermMonths: term, financingRatePct: rate, paymentFrequency: freq }, global);
      assertReconciled(r, global);
      const principal = price - equity - down;
      const periods = Math.round(term * perYear / 12);
      const paid = m >= term ? periods : Math.min(periods - 1, Math.floor(m * perYear / 12));
      const interest = rate / 100 / perYear;
      const payment = interest ? principal * interest / (1 - (1 + interest) ** -periods) : principal / periods;
      const balance = !interest ? principal - paid * payment
        : principal * (1 + interest) ** paid - payment * (((1 + interest) ** paid - 1) / interest);
      approx(r.totalPaymentsInHorizon, paid * payment, 0.006);
      approx(r.remainingLoanBalance, balance, 0.006);
      approx(r.totalNetOwnershipCost, Math.max(equity, 0) + down + paid * payment + balance - resale, 0.006);
    } else {
      const fee = Math.floor(random(2000));
      const deposit = Math.floor(random(5000));
      const payment = Math.floor(random(800));
      const atSigning = i % 2 === 0;
      const first = i % 4 < 2;
      const paidDebt = atSigning ? Math.max(-equity, 0) : 0;
      const r = VOE.computeScenario({ ...lease, ...trade, paymentFrequency: freq, contractTermMonths: m, quotedPayment: payment,
        leaseUpfrontNonRefundable: fee, leaseRefundableDeposits: deposit, firstPaymentIncludedInUpfront: first,
        leaseNegativeEquityMode: atSigning ? "paid_at_signing" : "in_quote",
        cashDueUpfront: fee + deposit + paidDebt + (first ? payment : 0) }, global);
      assertReconciled(r, global);
      assert.equal(r.leasePaymentsCounted, Math.round(m * perYear / 12));
      assert.equal(r.totalNetOwnershipCost, Math.max(equity, 0) + paidDebt + fee + Math.round(m * perYear / 12) * payment);
    }
  }
});