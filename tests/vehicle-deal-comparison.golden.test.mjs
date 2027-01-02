/**
 * Vehicle deal comparison — golden tests (independent expected values).
 */

import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { test } from "node:test";

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
require(join(__dirname, "..", "calculators", "vehicle-deal-comparison", "engine.js"));

const VDE = globalThis.VehicleDealEngine;
assert.ok(VDE, "VehicleDealEngine must load");

function approx(actual, expected, tol = 0.02, msg) {
  assert.ok(Number.isFinite(actual), msg || `expected finite number, got ${actual}`);
  assert.ok(
    Math.abs(actual - expected) <= tol,
    msg || `expected ${actual} within ${tol} of ${expected}`,
  );
}

const noTrade = { tradeInAllowance: 0, tradeInDebt: 0, opportunityCostRateAnnual: "" };

test("cash purchase: cash out equals tax-in price", () => {
  const r = VDE.computeOffer(
    { id: "c", transactionType: "cash", priceTaxIncluded: 59_000 },
    noTrade,
  );
  assert.equal(r.valid, true);
  approx(r.cashOutOverTerm, 59_000);
  approx(r.contractualPayment, 0);
  assert.equal(r.ownsVehicleAtTerm, true);
  assert.equal(r.termMonths, 0);
  assert.equal(r.opportunityRateProvided, false);
});

test("0% finance over 96 months: payment is principal / 96 and cash out is principal", () => {
  const r = VDE.computeOffer(
    {
      id: "f",
      transactionType: "finance",
      priceTaxIncluded: 70_000,
      financingRatePct: 0,
      contractTermMonths: 96,
      paymentFrequency: "monthly",
      cashDown: 0,
    },
    noTrade,
  );
  assert.equal(r.valid, true);
  approx(r.contractualPayment, 70_000 / 96);
  approx(r.cashOutOverTerm, 70_000);
  approx(r.remainingObligation, 0);
  assert.equal(r.ownsVehicleAtTerm, true);
});

test("quoted payment is used for cash-out when it differs from amortization", () => {
  const r = VDE.computeOffer(
    {
      id: "q",
      transactionType: "finance",
      priceTaxIncluded: 12_000,
      financingRatePct: 0,
      contractTermMonths: 24,
      quotedPayment: 600,
      cashDown: 0,
    },
    noTrade,
  );
  assert.equal(r.valid, true);
  approx(r.contractualPayment, 600);
  approx(r.computedPayment, 500);
  assert.equal(r.paymentDiscrepancy, true);
  approx(r.cashOutOverTerm, 14_400);
  assert.equal(r.remainingKnown, false);
  assert.ok(r.warnings.some((w) => w.code === "payment_gap"));
});

test("lease return: cash out is signing extras plus quoted payments", () => {
  const r = VDE.computeOffer(
    {
      id: "l",
      transactionType: "lease",
      priceTaxIncluded: 70_000,
      quotedPayment: 400,
      contractTermMonths: 36,
      paymentFrequency: "monthly",
      cashDown: 1000,
      leaseEndChoice: "return",
      leaseBuyout: 32_000,
    },
    noTrade,
  );
  assert.equal(r.valid, true);
  approx(r.cashOutOverTerm, 1000 + 400 * 36);
  assert.equal(r.ownsVehicleAtTerm, false);
  approx(r.buyoutToKeep, 32_000);
});

test("lease buy: cash out includes residual at term", () => {
  const r = VDE.computeOffer(
    {
      id: "lb",
      transactionType: "lease",
      quotedPayment: 400,
      contractTermMonths: 36,
      cashDown: 1000,
      leaseEndChoice: "buy",
      leaseBuyout: 32_000,
    },
    noTrade,
  );
  assert.equal(r.valid, true);
  approx(r.cashOutOverTerm, 1000 + 400 * 36 + 32_000);
  assert.equal(r.ownsVehicleAtTerm, true);
});

test("opportunity cost compounds each outflow to that offer's maturity", () => {
  const rate = 12;
  const r = VDE.computeOffer(
    {
      id: "fv",
      transactionType: "finance",
      priceTaxIncluded: 1200,
      financingRatePct: 0,
      contractTermMonths: 12,
      paymentFrequency: "monthly",
      cashDown: 0,
    },
    { ...noTrade, opportunityCostRateAnnual: rate },
  );
  assert.equal(r.valid, true);
  let expected = 0;
  const logRate = Math.log1p(0.12) / 12;
  for (let k = 1; k <= 12; k += 1) {
    expected += 100 * Math.exp(logRate * (12 - k));
  }
  approx(r.terminalValueAtOwnMaturity, expected, 0.05);
  approx(r.cashOutOverTerm, 1200);
});

test("cash at a positive opportunity-cost rate has TV equal to cash out (maturity is signing)", () => {
  const r = VDE.computeOffer(
    { id: "c", transactionType: "cash", priceTaxIncluded: 10_000 },
    { ...noTrade, opportunityCostRateAnnual: 5 },
  );
  assert.equal(r.valid, true);
  approx(r.terminalValueAtOwnMaturity, 10_000);
});

test("aligned terminal value grows cash to the longest term on the page", () => {
  const state = {
    global: { opportunityCostRateAnnual: 12, tradeInAllowance: 0, tradeInDebt: 0 },
    offers: [
      { id: "cash", name: "Cash", transactionType: "cash", priceTaxIncluded: 10_000 },
      {
        id: "fin",
        name: "Finance",
        transactionType: "finance",
        priceTaxIncluded: 12_000,
        financingRatePct: 0,
        contractTermMonths: 12,
        paymentFrequency: "monthly",
      },
    ],
  };
  const cmp = VDE.compareOffers(state);
  assert.equal(cmp.ranksOffers, false);
  assert.equal(cmp.termsDiffer, true);
  assert.equal(cmp.longestTermMonths, 12);
  const cash = cmp.results.find((r) => r.offerId === "cash");
  approx(cash.terminalValueAtLongestTerm, 10_000 * 1.12, 0.05);
});

test("shared trade-in reduces cash due", () => {
  const r = VDE.computeOffer(
    { id: "c", transactionType: "cash", priceTaxIncluded: 40_000 },
    { tradeInAllowance: 10_000, tradeInDebt: 2_000, opportunityCostRateAnnual: 0 },
  );
  assert.equal(r.valid, true);
  approx(r.cashOutOverTerm, 32_000);
  approx(r.tradeInEquity, 8_000);
});

test("compareOffers does not mark a lowest-cost offer", () => {
  const state = VDE.defaultState();
  state.offers[0].priceTaxIncluded = 20_000;
  state.offers[1].priceTaxIncluded = 24_000;
  state.offers[1].financingRatePct = 0;
  state.offers[1].contractTermMonths = 24;
  state.offers[2].quotedPayment = 300;
  state.offers[2].contractTermMonths = 36;
  const cmp = VDE.compareOffers(state);
  assert.equal(cmp.ranksOffers, false);
  cmp.results.forEach((r) => {
    assert.equal(r.isLowestCost, undefined);
  });
});

test("default worksheet is empty cash / finance / lease — no invented prices", () => {
  const state = VDE.defaultState();
  assert.equal(state.offers.length, 3);
  assert.deepEqual(
    state.offers.map((o) => o.transactionType),
    ["cash", "finance", "lease"],
  );
  state.offers.forEach((o) => {
    assert.equal(o.priceTaxIncluded, "");
    assert.equal(o.quotedPayment, "");
    assert.equal(o.financingRatePct, "");
    assert.equal(o.contractTermMonths, "");
  });
  assert.equal(state.global.opportunityCostRateAnnual, "");
  const cmp = VDE.compareOffers(state);
  assert.equal(cmp.ranksOffers, false);
  assert.ok(cmp.results.every((r) => r.valid === false));
});

test("example worksheet is a complete labeled demo, not a ranking", () => {
  const state = VDE.exampleState();
  assert.equal(state.global.vehicleName, "Example RAV4");
  const cmp = VDE.compareOffers(state);
  assert.equal(cmp.ranksOffers, false);
  assert.equal(cmp.results.length, 3);
  assert.ok(cmp.results.every((r) => r.valid === true));
  assert.ok(cmp.results.every((r) => r.isLowestCost === undefined));
});
