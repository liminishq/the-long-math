/**
 * Rent vs. Buy — scenario QA audit (read-only; does not modify calculator).
 * Run: node tools/rent-vs-buy-qa-audit.mjs
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFileSync } from "node:fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const root = join(__dirname, "..");

require(join(root, "calculators", "mortgage-calculator", "mortgage-engine.js"));
require(join(root, "assets", "js", "investment-growth.engine.js"));
require(join(root, "assets", "js", "mortgage-loan-insurance.canada.js"));
require(join(root, "calculators", "rent-vs-buy", "engine.js"));

const ME = globalThis.MortgageEngine;
const IGE = globalThis.InvestmentGrowthEngine;
const CMLI = globalThis.CanadaMortgageLoanInsurance;
const RVB = globalThis.RentVsBuyEngine;

function money(n) {
  if (!Number.isFinite(n)) return "—";
  return Math.round(n).toLocaleString("en-CA", {
    style: "currency",
    currency: "CAD",
    maximumFractionDigits: 0,
  });
}
function pct(n, d = 2) {
  if (!Number.isFinite(n)) return "—";
  return (n * 100).toFixed(d) + "%";
}
function yrs(m) {
  if (m == null || !Number.isFinite(m)) return "—";
  return (m / 12).toFixed(2) + "y (m" + m + ")";
}
function approx(a, b, tol = 0.02) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= tol;
}

function baseA(overrides = {}) {
  return Object.assign(
    {
      purchasePrice: 700_000,
      downPayment: 140_000,
      startingCapital: 160_000,
      closingCosts: 12_000,
      mortgageRatePct: 4.5,
      amortizationYears: 25,
      mortgageInsuranceMode: "automatic_canadian",
      insuranceProvince: "none",
      thirtyYearEligibility: "neither",
      financeInsurancePremium: true,
      sellingCostPercent: 0.05,
      sellingCostFixed: 2_000,
      propertyTaxAnnual: 5_500,
      propertyTaxUseInflation: true,
      maintenanceAnnual: 7_000,
      homeInsuranceAnnual: 1_800,
      condoFeesMonthly: 0,
      ownerUtilitiesMonthly: 400,
      ownerUtilitiesUseInflation: true,
      ownerOtherExpenses: [],
      monthlyRent: 2_600,
      rentGrowthAnnual: 0.025,
      tenantInsuranceAnnual: 400,
      renterUtilitiesMonthly: 180,
      renterUtilitiesUseInflation: true,
      renterOtherExpenses: [],
      investmentReturnAnnual: 0.06,
      investCashFlowDifference: true,
      inflationAnnual: 0.02,
      homeAppreciationMode: "nominal",
      homeAppreciationAnnual: 0.03,
      realHomeAppreciationAnnual: 0.01,
      comparisonYear: 10,
    },
    overrides,
  );
}

function snap(result, month) {
  const p = result.series[Math.min(result.series.length - 1, month)];
  const real = result.toRealPoint(p);
  return {
    month: p.month,
    ownerCash: p.ownerCash,
    renterCash: p.renterCash,
    cashDiff: p.cashFlowDiff,
    mortgagePayment: p.mortgagePayment,
    principal: p.mortgagePrincipalPortion,
    interest: p.mortgageInterestPortion,
    homeValue: p.homeValue,
    mortgageBalance: p.mortgageBalance,
    grossEquity: p.grossEquity,
    sellingCosts: p.sellingCosts,
    netRealizable: p.netRealizableEquity,
    buyerInvest: p.buyerInvestments,
    renterInvest: p.renterInvestments,
    buyerNW: p.buyerNetWorth,
    renterNW: p.renterNetWorth,
    diff: p.difference,
    buyerNWReal: real.buyerNetWorth,
    renterNWReal: real.renterNetWorth,
    diffReal: real.difference,
  };
}

function independentMortgagePayment(principal, ratePct, years) {
  return ME.calculateMonthlyPayment(principal, ratePct, years);
}

function independentMonth1(principal, ratePct, payment) {
  const i = ME.calculatePeriodicRate(ratePct, 12);
  const interest = principal * i;
  const principalPaid = Math.min(payment - interest, principal);
  return { interest, principalPaid, rate: i };
}

function independentHomeValue(h0, annualAppr, months) {
  return h0 * Math.pow(1 + annualAppr, months / 12);
}

function independentReal(nom, inf, months) {
  return nom / Math.pow(1 + inf, months / 12);
}

function growInvest(start, monthlyReturn, contribs) {
  // contribs: array of monthly contributions for months 1..n
  let bal = start;
  for (let m = 0; m < contribs.length; m += 1) {
    bal = bal * (1 + monthlyReturn) + contribs[m];
  }
  return bal;
}

function analyze(label, inputs) {
  const result = RVB.calculate(inputs);
  if (result.error) {
    return { label, error: result.error, errorCode: result.errorCode, inputs, status: "FAIL" };
  }

  const m1 = snap(result, 1);
  const y5 = snap(result, 60);
  const y10 = snap(result, 120);
  const y20 = snap(result, 240);
  const y30 = snap(result, 360);
  const y60 = snap(result, 720);
  const payoff =
    result.payoffMonth != null && result.payoffMonth > 0
      ? snap(result, result.payoffMonth)
      : null;

  const flips = (result.crossover.flips || []).map((f) => ({
    month: f.month,
    years: f.years,
    from: f.from,
    to: f.to,
    before: result.series[Math.max(0, f.month - 1)].difference,
    after: result.series[f.month].difference,
  }));

  // Independent checks
  const checks = [];
  const principal0 = result.mortgagePrincipal;
  const sched = result.scheduledMortgagePayment;
  const indPmt = independentMortgagePayment(
    principal0,
    inputs.mortgageRatePct,
    inputs.amortizationYears,
  );
  checks.push({
    name: "scheduled_payment_vs_MortgageEngine",
    ok: approx(sched, indPmt, 1e-6),
    calc: sched,
    independent: indPmt,
  });

  if (principal0 > 1e-6) {
    const m1i = independentMonth1(principal0, inputs.mortgageRatePct, sched);
    checks.push({
      name: "month1_interest",
      ok: approx(m1.interest, m1i.interest, 0.01),
      calc: m1.interest,
      independent: m1i.interest,
    });
    checks.push({
      name: "month1_principal",
      ok: approx(m1.principal, m1i.principalPaid, 0.01),
      calc: m1.principal,
      independent: m1i.principalPaid,
    });
  }

  const nomAppr =
    inputs.homeAppreciationMode === "real_linked"
      ? (1 + inputs.inflationAnnual) * (1 + (inputs.realHomeAppreciationAnnual || 0)) - 1
      : inputs.homeAppreciationAnnual || 0;
  checks.push({
    name: "nominal_home_appreciation_rate",
    ok: approx(result.nominalHomeAppreciationAnnual, nomAppr, 1e-12),
    calc: result.nominalHomeAppreciationAnnual,
    independent: nomAppr,
  });

  for (const [name, month] of [
    ["hv_y10", 120],
    ["hv_y20", 240],
    ["hv_y60", 720],
  ]) {
    const ind = independentHomeValue(inputs.purchasePrice, nomAppr, month);
    const act = result.series[month].homeValue;
    checks.push({
      name,
      ok: approx(act, ind, Math.max(0.05, Math.abs(ind) * 1e-9)),
      calc: act,
      independent: ind,
    });
  }

  // Identities at year 10
  const p10 = result.series[120];
  checks.push({
    name: "gross_equity_identity_y10",
    ok: approx(p10.grossEquity, p10.homeValue - p10.mortgageBalance, 0.01),
    calc: p10.grossEquity,
    independent: p10.homeValue - p10.mortgageBalance,
  });
  const sell10 =
    p10.homeValue * (inputs.sellingCostPercent || 0) + (inputs.sellingCostFixed || 0);
  checks.push({
    name: "selling_costs_y10",
    ok: approx(p10.sellingCosts, sell10, 0.01),
    calc: p10.sellingCosts,
    independent: sell10,
  });
  checks.push({
    name: "net_realizable_y10",
    ok: approx(p10.netRealizableEquity, p10.grossEquity - p10.sellingCosts, 0.01),
    calc: p10.netRealizableEquity,
    independent: p10.grossEquity - p10.sellingCosts,
  });
  checks.push({
    name: "buyer_nw_identity_y10",
    ok: approx(p10.buyerNetWorth, p10.netRealizableEquity + p10.buyerInvestments, 0.01),
    calc: p10.buyerNetWorth,
    independent: p10.netRealizableEquity + p10.buyerInvestments,
  });
  checks.push({
    name: "renter_nw_identity_y10",
    ok: approx(p10.renterNetWorth, p10.renterInvestments, 0.01),
    calc: p10.renterNetWorth,
    independent: p10.renterInvestments,
  });

  // Real conversion identity
  const realDiff = independentReal(p10.difference, inputs.inflationAnnual, 120);
  checks.push({
    name: "real_diff_y10",
    ok: approx(y10.diffReal, realDiff, 0.05),
    calc: y10.diffReal,
    independent: realDiff,
  });

  // Capital at t=0
  const c = result.capital;
  checks.push({
    name: "starting_capital_split",
    ok: approx(c.buyerDeployed + c.buyerRemaining, c.startingCapital, 0.01),
    calc: c.buyerDeployed + c.buyerRemaining,
    independent: c.startingCapital,
  });
  checks.push({
    name: "renter_start_equals_starting_capital",
    ok: approx(c.renterStartingInvestable, c.startingCapital - (c.renterUpfront || 0), 0.01),
    calc: c.renterStartingInvestable,
    independent: c.startingCapital,
  });

  // Month 0 balances
  const m0 = result.series[0];
  checks.push({
    name: "m0_buyer_invest",
    ok: approx(m0.buyerInvestments, c.buyerRemaining, 0.01),
    calc: m0.buyerInvestments,
    independent: c.buyerRemaining,
  });
  checks.push({
    name: "m0_renter_invest",
    ok: approx(m0.renterInvestments, c.renterStartingInvestable, 0.01),
    calc: m0.renterInvestments,
    independent: c.renterStartingInvestable,
  });

  // Invariants across series (sample)
  let invFail = null;
  for (let m = 0; m < result.series.length; m += 12) {
    const p = result.series[m];
    if (p.mortgageBalance < -1e-6) {
      invFail = "negative_mortgage_at_" + m;
      break;
    }
    if (!approx(p.grossEquity, p.homeValue - p.mortgageBalance, 0.05)) {
      invFail = "gross_equity_break_at_" + m;
      break;
    }
    if (!approx(p.netRealizableEquity, p.grossEquity - p.sellingCosts, 0.05)) {
      invFail = "net_realizable_break_at_" + m;
      break;
    }
    if (!approx(p.buyerNetWorth, p.netRealizableEquity + p.buyerInvestments, 0.05)) {
      invFail = "buyer_nw_break_at_" + m;
      break;
    }
  }
  // After payoff mortgage payment must be 0
  if (result.payoffMonth != null && result.payoffMonth > 0) {
    for (let m = result.payoffMonth + 1; m <= Math.min(result.payoffMonth + 24, 720); m += 1) {
      if (result.series[m].mortgagePayment > 1e-6 || result.series[m].mortgageBalance > 1e-6) {
        invFail = invFail || "post_payoff_mortgage_nonzero_" + m;
        break;
      }
    }
  }
  // Cash-flow investment: only one side
  if (inputs.investCashFlowDifference !== false) {
    for (let m = 1; m <= 720; m += 60) {
      const p = result.series[m];
      const prev = result.series[m - 1];
      const d = p.cashFlowDiff;
      // contribution delta this month (approx from cumulative — need series fields)
      // Use cashFlowDiff sign: if d>0 renter gets, if d<0 buyer gets
      // Can't see contribution from series directly except cumulative
      if (Math.abs(d) < 1e-9) continue;
      // both cumulatives shouldn't increase same month for difference amount — check via reconstructed
    }
  }

  checks.push({
    name: "sampled_invariants",
    ok: invFail == null,
    calc: invFail || "ok",
    independent: "ok",
  });

  // Real/nominal crossover month identity
  const nomDiffs = result.series.map((p) => p.difference);
  const realDiffs = result.series.map((p) => {
    const rb = IGE.nominalToReal(p.buyerNetWorth, inputs.inflationAnnual, p.month);
    const rr = IGE.nominalToReal(p.renterNetWorth, inputs.inflationAnnual, p.month);
    return rb - rr;
  });
  const nomX = RVB.detectCrossovers(nomDiffs).filter((c) => c.to === "buyer" || c.to === "renter");
  const realX = RVB.detectCrossovers(realDiffs).filter((c) => c.to === "buyer" || c.to === "renter");
  const xoMatch =
    nomX.length === realX.length &&
    nomX.every((c, i) => c.month === realX[i].month && c.from === realX[i].from && c.to === realX[i].to);
  checks.push({
    name: "real_nominal_crossover_months",
    ok: xoMatch,
    calc: nomX.map((c) => c.month).join(","),
    independent: realX.map((c) => c.month).join(","),
  });

  const failed = checks.filter((c) => !c.ok);

  return {
    label,
    inputs,
    capital: c,
    insurance: result.insurance,
    scheduledPayment: sched,
    mortgagePrincipal: principal0,
    payoffMonth: result.payoffMonth,
    headline: result.headline,
    crossoverKind: result.crossover.kind,
    flips,
    m0: snap(result, 0),
    m1,
    y5,
    y10,
    y20,
    y30,
    payoff,
    y60,
    checks,
    failedChecks: failed,
    status: failed.length ? "FAIL" : "PASS",
    result, // keep for deeper inspection in some scenarios
  };
}

function fmtSnap(s) {
  if (!s) return "n/a";
  return {
    month: s.month,
    ownerCash: money(s.ownerCash),
    renterCash: money(s.renterCash),
    cashDiff: money(s.cashDiff),
    mtgPmt: money(s.mortgagePayment),
    interest: money(s.interest),
    principal: money(s.principal),
    home: money(s.homeValue),
    mtgBal: money(s.mortgageBalance),
    grossEq: money(s.grossEquity),
    sell: money(s.sellingCosts),
    netEq: money(s.netRealizable),
    buyInv: money(s.buyerInvest),
    rentInv: money(s.renterInvest),
    buyNW: money(s.buyerNW),
    rentNW: money(s.renterNW),
    diff: money(s.diff),
    diffReal: money(s.diffReal),
  };
}

// ---------- Scenarios ----------
const scenarios = {};

scenarios.A = analyze("A — Plausible Canadian base", baseA());

scenarios.B = analyze(
  "B — Expensive house / cheap rent",
  baseA({
    startingCapital: 250_000,
    purchasePrice: 1_000_000,
    downPayment: 200_000,
    closingCosts: 20_000,
    mortgageRatePct: 5,
    homeAppreciationAnnual: 0.025,
    sellingCostFixed: 0,
    propertyTaxAnnual: 9_000,
    maintenanceAnnual: 10_000,
    homeInsuranceAnnual: 2_500,
    ownerUtilitiesMonthly: 500,
    monthlyRent: 2_500,
    rentGrowthAnnual: 0.025,
    tenantInsuranceAnnual: 450,
    renterUtilitiesMonthly: 175,
    investmentReturnAnnual: 0.07,
  }),
);

scenarios.C = analyze(
  "C — High rent / modest home",
  baseA({
    startingCapital: 150_000,
    purchasePrice: 450_000,
    downPayment: 90_000,
    closingCosts: 8_000,
    mortgageRatePct: 4,
    sellingCostFixed: 0,
    propertyTaxAnnual: 4_000,
    maintenanceAnnual: 4_500,
    homeInsuranceAnnual: 1_500,
    ownerUtilitiesMonthly: 300,
    monthlyRent: 3_000,
    rentGrowthAnnual: 0.03,
    tenantInsuranceAnnual: 400,
    renterUtilitiesMonthly: 200,
  }),
);

// D1 / D2
scenarios.D1 = analyze(
  "D1 — 20.0% down on $800k",
  baseA({
    purchasePrice: 800_000,
    downPayment: 160_000,
    startingCapital: 180_000,
    closingCosts: 12_000,
    mortgageRatePct: 4.5,
    maintenanceAnnual: 8_000,
  }),
);
scenarios.D2 = analyze(
  "D2 — 19.9% down on $800k",
  baseA({
    purchasePrice: 800_000,
    downPayment: 159_200,
    startingCapital: 180_000,
    closingCosts: 12_000,
    mortgageRatePct: 4.5,
    maintenanceAnnual: 8_000,
  }),
);

// E high-ratio Ontario
const ePrice = 650_000;
const eMinDown = CMLI.minimumDownPayment(ePrice);
scenarios.E25 = analyze(
  "E — High-ratio ON 25y",
  baseA({
    purchasePrice: ePrice,
    downPayment: eMinDown,
    startingCapital: eMinDown + 20_000,
    closingCosts: 10_000,
    insuranceProvince: "ON",
    amortizationYears: 25,
    mortgageRatePct: 4.5,
    maintenanceAnnual: 6_500,
  }),
);
scenarios.E30 = analyze(
  "E — High-ratio ON 30y eligible FTBH",
  baseA({
    purchasePrice: ePrice,
    downPayment: eMinDown,
    startingCapital: eMinDown + 20_000,
    closingCosts: 10_000,
    insuranceProvince: "ON",
    amortizationYears: 30,
    thirtyYearEligibility: "first_time_homebuyer",
    mortgageRatePct: 4.5,
    maintenanceAnnual: 6_500,
  }),
);

scenarios.F = analyze(
  "F — 100% down / no mortgage",
  baseA({
    startingCapital: 850_000,
    purchasePrice: 700_000,
    downPayment: 700_000,
    closingCosts: 15_000,
    monthlyRent: 2_500,
  }),
);

scenarios.G = analyze("G — Zero home appreciation", baseA({ homeAppreciationAnnual: 0 }));
scenarios.H = analyze("H — Negative home appreciation −1%", baseA({ homeAppreciationAnnual: -0.01 }));
scenarios.I = analyze(
  "I — High invest return / low home appr",
  baseA({ homeAppreciationAnnual: 0.01, investmentReturnAnnual: 0.09 }),
);
scenarios.J = analyze(
  "J — High home appr / modest invest return",
  baseA({ homeAppreciationAnnual: 0.05, investmentReturnAnnual: 0.04 }),
);

// K — short amort, rising rent
scenarios.K = analyze(
  "K — Mortgage payoff cash-flow flip",
  baseA({
    purchasePrice: 500_000,
    downPayment: 100_000,
    startingCapital: 120_000,
    closingCosts: 8_000,
    amortizationYears: 15,
    mortgageRatePct: 4.5,
    monthlyRent: 2_200,
    rentGrowthAnnual: 0.04,
    propertyTaxAnnual: 4_000,
    maintenanceAnnual: 5_000,
    homeInsuranceAnnual: 1_500,
    ownerUtilitiesMonthly: 300,
    renterUtilitiesMonthly: 150,
    homeAppreciationAnnual: 0.02,
  }),
);

scenarios.L_on = analyze("L — Invest difference ON", baseA({ investCashFlowDifference: true }));
scenarios.L_off = analyze("L — Invest difference OFF", baseA({ investCashFlowDifference: false }));

scenarios.M1 = analyze(
  "M1 — Equal utilities $150",
  baseA({ ownerUtilitiesMonthly: 150, renterUtilitiesMonthly: 150, ownerUtilitiesUseInflation: false, renterUtilitiesUseInflation: false, ownerUtilitiesGrowthAnnual: 0.03, renterUtilitiesGrowthAnnual: 0.03 }),
);
scenarios.M2 = analyze(
  "M2 — Owner utilities $600",
  baseA({ ownerUtilitiesMonthly: 600, renterUtilitiesMonthly: 150, ownerUtilitiesUseInflation: false, renterUtilitiesUseInflation: false, ownerUtilitiesGrowthAnnual: 0.03, renterUtilitiesGrowthAnnual: 0.03 }),
);

scenarios.N1 = analyze("N1 — Property tax @ inflation 2%", baseA({ propertyTaxUseInflation: true, inflationAnnual: 0.02 }));
scenarios.N2 = analyze(
  "N2 — Property tax custom 5%",
  baseA({ propertyTaxUseInflation: false, propertyTaxGrowthAnnual: 0.05, inflationAnnual: 0.02 }),
);

// O maintenance — need annualized maintenance from series; reconstruct via owner cash components
scenarios.O = analyze(
  "O — Maintenance helper vs home appr",
  baseA({
    purchasePrice: 800_000,
    downPayment: 160_000,
    startingCapital: 180_000,
    maintenanceAnnual: 8_000,
    homeAppreciationAnnual: 0.08,
    inflationAnnual: 0.02,
    propertyTaxAnnual: 0,
    homeInsuranceAnnual: 0,
    ownerUtilitiesMonthly: 0,
    condoFeesMonthly: 0,
    monthlyRent: 2_500,
    tenantInsuranceAnnual: 0,
    renterUtilitiesMonthly: 0,
    // isolate: still have mortgage; maintenance check via escalate helper
  }),
);

scenarios.P_linked = analyze(
  "P — Inflation-linked real +1%",
  baseA({
    homeAppreciationMode: "real_linked",
    inflationAnnual: 0.02,
    realHomeAppreciationAnnual: 0.01,
  }),
);
scenarios.P_nom = analyze(
  "P — Independent nominal 3.02%",
  baseA({
    homeAppreciationMode: "nominal",
    homeAppreciationAnnual: 0.0302,
    inflationAnnual: 0.02,
  }),
);

scenarios.Q = analyze(
  "Q — High inflation 6%",
  baseA({
    inflationAnnual: 0.06,
    rentGrowthAnnual: 0.06,
    propertyTaxUseInflation: true,
    ownerUtilitiesUseInflation: true,
    renterUtilitiesUseInflation: true,
    homeAppreciationMode: "real_linked",
    realHomeAppreciationAnnual: 0.01,
    investmentReturnAnnual: 0.08,
  }),
);

// R recurring insurance
function countRecurringMonths(result, amount) {
  // Infer from ownerCash - mortgagePayment - other costs; easier: use known zero other costs
  let n = 0;
  for (let m = 1; m <= 720; m += 1) {
    const p = result.series[m];
    // With zero other ownership costs except mortgage + recurring:
    // if ownerCash ≈ mortgagePayment + amount → charged
    if (Math.abs(p.ownerCash - p.mortgagePayment - amount) < 0.5 && amount > 0) n += 1;
    else if (p.mortgageBalance < 1e-6 && p.ownerCash < 0.5) {
      /* paid off and no charge */
    }
  }
  return n;
}

const rBase = {
  purchasePrice: 400_000,
  downPayment: 80_000,
  startingCapital: 100_000,
  closingCosts: 0,
  amortizationYears: 10,
  mortgageRatePct: 4,
  mortgageInsuranceMode: "custom",
  customInsuranceMonthly: 150,
  propertyTaxAnnual: 0,
  maintenanceAnnual: 0,
  homeInsuranceAnnual: 0,
  ownerUtilitiesMonthly: 0,
  monthlyRent: 0,
  tenantInsuranceAnnual: 0,
  renterUtilitiesMonthly: 0,
  investCashFlowDifference: false,
  investmentReturnAnnual: 0,
  inflationAnnual: 0,
  homeAppreciationAnnual: 0,
  sellingCostPercent: 0,
  sellingCostFixed: 0,
};

scenarios.R1 = analyze("R1 — Recurring $150 blank duration", baseA({ ...rBase, customInsuranceMonthlyDurationMonths: null }));
scenarios.R2 = analyze("R2 — Recurring $150 for 12 months", baseA({ ...rBase, customInsuranceMonthlyDurationMonths: 12 }));
scenarios.R3 = analyze(
  "R3 — Recurring $150 duration 600 > mortgage life",
  baseA({ ...rBase, customInsuranceMonthlyDurationMonths: 600 }),
);

scenarios.S1 = analyze("S1 — Selling 0%", baseA({ sellingCostPercent: 0, sellingCostFixed: 0 }));
scenarios.S2 = analyze("S2 — Selling 5%", baseA({ sellingCostPercent: 0.05, sellingCostFixed: 0 }));
scenarios.S3 = analyze("S3 — Selling 7%+$3k", baseA({ sellingCostPercent: 0.07, sellingCostFixed: 3_000 }));

// T extreme starting capital
const tDeploy = 140_000 + 12_000; // Scenario A down+closing; insurance 0
scenarios.T1 = analyze(
  "T1 — Starting capital exact for deploy",
  baseA({ startingCapital: tDeploy }),
);
scenarios.T2 = analyze(
  "T2 — Starting capital +$100k",
  baseA({ startingCapital: tDeploy + 100_000 }),
);

// U multiple crossover — search
function findMultipleCrossover() {
  const attempts = [
    baseA({
      monthlyRent: 3_200,
      rentGrowthAnnual: 0.01,
      homeAppreciationAnnual: 0.045,
      investmentReturnAnnual: 0.08,
      amortizationYears: 20,
      maintenanceAnnual: 12_000,
      propertyTaxAnnual: 8_000,
    }),
    baseA({
      monthlyRent: 1_800,
      rentGrowthAnnual: 0.06,
      homeAppreciationAnnual: 0.01,
      investmentReturnAnnual: 0.09,
      amortizationYears: 15,
      maintenanceAnnual: 3_000,
      propertyTaxAnnual: 3_000,
      ownerUtilitiesMonthly: 200,
    }),
    baseA({
      purchasePrice: 600_000,
      downPayment: 120_000,
      startingCapital: 200_000,
      closingCosts: 10_000,
      monthlyRent: 2_000,
      rentGrowthAnnual: 0.055,
      homeAppreciationAnnual: 0.015,
      investmentReturnAnnual: 0.085,
      amortizationYears: 12,
      maintenanceAnnual: 4_000,
      propertyTaxAnnual: 5_000,
      homeInsuranceAnnual: 1_500,
    }),
    baseA({
      purchasePrice: 550_000,
      downPayment: 110_000,
      startingCapital: 250_000,
      closingCosts: 8_000,
      monthlyRent: 1_500,
      rentGrowthAnnual: 0.07,
      homeAppreciationAnnual: 0.02,
      investmentReturnAnnual: 0.1,
      amortizationYears: 10,
      maintenanceAnnual: 2_000,
      propertyTaxAnnual: 4_000,
      ownerUtilitiesMonthly: 250,
      renterUtilitiesMonthly: 100,
    }),
  ];
  for (const inp of attempts) {
    const a = analyze("U-search", inp);
    if (!a.error && a.flips && a.flips.length >= 2) return a;
  }
  // brute a bit
  for (let rent = 1500; rent <= 3500; rent += 250) {
    for (let rg = 0.01; rg <= 0.08; rg += 0.01) {
      for (let ha = 0.01; ha <= 0.05; ha += 0.01) {
        for (let ir = 0.04; ir <= 0.1; ir += 0.02) {
          for (const amort of [10, 15, 20, 25]) {
            const a = analyze(
              "U-search",
              baseA({
                monthlyRent: rent,
                rentGrowthAnnual: rg,
                homeAppreciationAnnual: ha,
                investmentReturnAnnual: ir,
                amortizationYears: amort,
                startingCapital: 200_000,
                maintenanceAnnual: 6_000,
              }),
            );
            if (!a.error && a.flips && a.flips.length >= 2) {
              a.label = "U — Multiple crossover";
              return a;
            }
          }
        }
      }
    }
  }
  return { label: "U — Multiple crossover", error: "Could not find legitimate multi-crossover inputs", status: "REVIEW" };
}
scenarios.U = findMultipleCrossover();

// V no crossover
scenarios.V_rent = analyze(
  "V — Renting always ahead",
  baseA({
    purchasePrice: 900_000,
    downPayment: 180_000,
    startingCapital: 300_000,
    closingCosts: 25_000,
    monthlyRent: 2_000,
    rentGrowthAnnual: 0.015,
    homeAppreciationAnnual: 0.005,
    investmentReturnAnnual: 0.08,
    maintenanceAnnual: 12_000,
    propertyTaxAnnual: 10_000,
    ownerUtilitiesMonthly: 500,
  }),
);
scenarios.V_buy = analyze(
  "V — Buying always ahead",
  baseA({
    purchasePrice: 400_000,
    downPayment: 80_000,
    startingCapital: 100_000,
    closingCosts: 5_000,
    monthlyRent: 3_200,
    rentGrowthAnnual: 0.04,
    homeAppreciationAnnual: 0.04,
    investmentReturnAnnual: 0.04,
    maintenanceAnnual: 3_000,
    propertyTaxAnnual: 3_000,
  }),
);

// W near equality — binary search home appr at year 10
function findNearEquality() {
  let lo = -0.05;
  let hi = 0.08;
  let best = null;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    const a = analyze("W-search", baseA({ homeAppreciationAnnual: mid, comparisonYear: 10 }));
    if (a.error) break;
    const d = a.y10.diff;
    best = a;
    best.label = "W — Near equality at year 10";
    best.nearDiff = d;
    best.homeApprUsed = mid;
    if (Math.abs(d) < 50) break;
    if (d > 0) hi = mid;
    else lo = mid;
  }
  return best;
}
scenarios.W = findNearEquality();

// X zero-everything
scenarios.X = analyze(
  "X — Zero-everything accounting",
  baseA({
    purchasePrice: 300_000,
    downPayment: 60_000,
    startingCapital: 60_000,
    closingCosts: 0,
    mortgageRatePct: 0,
    amortizationYears: 25,
    mortgageInsuranceMode: "none",
    sellingCostPercent: 0,
    sellingCostFixed: 0,
    propertyTaxAnnual: 0,
    maintenanceAnnual: 0,
    homeInsuranceAnnual: 0,
    ownerUtilitiesMonthly: 0,
    monthlyRent: 1_000,
    rentGrowthAnnual: 0,
    tenantInsuranceAnnual: 0,
    renterUtilitiesMonthly: 0,
    investmentReturnAnnual: 0,
    inflationAnnual: 0,
    homeAppreciationAnnual: 0,
    investCashFlowDifference: true,
  }),
);

// Extra deep checks for specific scenarios
function deepR(result, amount) {
  if (!result || result.error) return null;
  let charged = 0;
  const months = [];
  for (let m = 1; m <= 720; m += 1) {
    const p = result.series[m];
    const expectedIfCharged = p.mortgagePayment + amount;
    if (Math.abs(p.ownerCash - expectedIfCharged) < 0.5) {
      charged += 1;
      months.push(m);
    }
  }
  return { charged, first: months[0], last: months[months.length - 1], payoff: result.payoffMonth };
}

function deepMaintenance(result, baseAnnual, inflation) {
  // With only mortgage + maintenance (other ownership zeroed in O partially), reconstruct annualized
  // Use escalate helper expected
  return {
    y0: baseAnnual,
    y1_expected: baseAnnual * Math.pow(1 + inflation, 1),
    y10_expected: baseAnnual * Math.pow(1 + inflation, 10),
    y20_expected: baseAnnual * Math.pow(1 + inflation, 20),
    // monthly slice at month 12, 120, 240
    m12_slice: (baseAnnual * Math.pow(1 + inflation, 12 / 12)) / 12,
    m120_slice: (baseAnnual * Math.pow(1 + inflation, 120 / 12)) / 12,
    m240_slice: (baseAnnual * Math.pow(1 + inflation, 240 / 12)) / 12,
  };
}

function deepK(result) {
  if (!result || !result.payoffMonth) return null;
  const po = result.payoffMonth;
  const around = {};
  for (const m of [po - 1, po, po + 1]) {
    if (m < 0 || m > 720) continue;
    const p = result.series[m];
    around[m] = {
      bal: p.mortgageBalance,
      pmt: p.mortgagePayment,
      ownerCash: p.ownerCash,
      renterCash: p.renterCash,
      cashDiff: p.cashFlowDiff,
      buyerContribCum: p.buyerContribCumulative,
      renterContribCum: p.renterContribCumulative,
    };
  }
  return { payoffMonth: po, around };
}

function deepInvestSpot(result, inputs, months) {
  // Reconstruct renter contributions month by month and compare balance
  const mu = IGE.monthlyGeometricReturn(inputs.investmentReturnAnnual);
  let buy = result.capital.buyerRemaining;
  let rent = result.capital.renterStartingInvestable;
  const diffs = [];
  for (let m = 1; m <= months; m += 1) {
    const p = result.series[m];
    let bC = 0;
    let rC = 0;
    if (inputs.investCashFlowDifference !== false) {
      const d = p.cashFlowDiff;
      if (d > 0) rC = d;
      else if (d < 0) bC = -d;
    }
    buy = buy * (1 + mu) + bC;
    rent = rent * (1 + mu) + rC;
  }
  const actB = result.series[months].buyerInvestments;
  const actR = result.series[months].renterInvestments;
  return {
    months,
    buyIndep: buy,
    rentIndep: rent,
    buyAct: actB,
    rentAct: actR,
    buyOk: approx(buy, actB, 0.05),
    rentOk: approx(rent, actR, 0.05),
  };
}

// Attach deep notes
const deep = {};
deep.A_invest10 = deepInvestSpot(scenarios.A.result, scenarios.A.inputs, 120);
deep.A_invest20 = deepInvestSpot(scenarios.A.result, scenarios.A.inputs, 240);
deep.K = deepK(scenarios.K.result);
deep.R1 = deepR(scenarios.R1.result, 150);
deep.R2 = deepR(scenarios.R2.result, 150);
deep.R3 = deepR(scenarios.R3.result, 150);
deep.O = deepMaintenance(scenarios.O.result, 8000, 0.02);
deep.O_home_y10 = scenarios.O.result && scenarios.O.result.series[120].homeValue;
deep.O_home_if_tied = 800000 * 0.01 * Math.pow(1.08, 10); // wrong if tied to home
deep.P_hv_diff_max = (() => {
  if (scenarios.P_linked.error || scenarios.P_nom.error) return null;
  let maxAbs = 0;
  let at = 0;
  for (let m = 0; m <= 720; m += 1) {
    const d = Math.abs(
      scenarios.P_linked.result.series[m].homeValue - scenarios.P_nom.result.series[m].homeValue,
    );
    if (d > maxAbs) {
      maxAbs = d;
      at = m;
    }
  }
  return { maxAbs, at };
})();
deep.T_diff_y10 = {
  t1: scenarios.T1.y10 && scenarios.T1.y10.diff,
  t2: scenarios.T2.y10 && scenarios.T2.y10.diff,
  delta: scenarios.T1.y10 && scenarios.T2.y10 ? scenarios.T2.y10.diff - scenarios.T1.y10.diff : null,
};
deep.L = {
  y10_on: scenarios.L_on.y10 && scenarios.L_on.y10.diff,
  y10_off: scenarios.L_off.y10 && scenarios.L_off.y10.diff,
  y60_on: scenarios.L_on.y60 && scenarios.L_on.y60.diff,
  y60_off: scenarios.L_off.y60 && scenarios.L_off.y60.diff,
  m0_buy_on: scenarios.L_on.m0 && scenarios.L_on.m0.buyerInvest,
  m0_buy_off: scenarios.L_off.m0 && scenarios.L_off.m0.buyerInvest,
  m0_rent_on: scenarios.L_on.m0 && scenarios.L_on.m0.renterInvest,
  m0_rent_off: scenarios.L_off.m0 && scenarios.L_off.m0.renterInvest,
};
deep.D = {
  d1_prem: scenarios.D1.insurance && scenarios.D1.insurance.detail,
  d2_prem: scenarios.D2.insurance && scenarios.D2.insurance.detail,
  d1_pmt: scenarios.D1.scheduledPayment,
  d2_pmt: scenarios.D2.scheduledPayment,
  d1_prin: scenarios.D1.mortgagePrincipal,
  d2_prin: scenarios.D2.mortgagePrincipal,
};
deep.E = {
  minDown: eMinDown,
  e25: scenarios.E25.insurance && scenarios.E25.insurance.detail,
  e30: scenarios.E30.insurance && scenarios.E30.insurance.detail,
  pmt25: scenarios.E25.scheduledPayment,
  pmt30: scenarios.E30.scheduledPayment,
};
deep.CROSSOVER_EPS = 1e-6; // from engine source knowledge
deep.W = {
  homeAppr: scenarios.W && scenarios.W.homeApprUsed,
  y10diff: scenarios.W && scenarios.W.nearDiff,
  headline: scenarios.W && scenarios.W.headline,
  kind: scenarios.W && scenarios.W.crossoverKind,
};

// Strip heavy result objects before writing JSON summary (keep needed deep)
const summary = {};
for (const [k, v] of Object.entries(scenarios)) {
  if (!v) continue;
  const { result, ...rest } = v;
  summary[k] = {
    ...rest,
    m0: fmtSnap(v.m0),
    m1: fmtSnap(v.m1),
    y5: fmtSnap(v.y5),
    y10: fmtSnap(v.y10),
    y20: fmtSnap(v.y20),
    y30: fmtSnap(v.y30),
    payoff: fmtSnap(v.payoff),
    y60: fmtSnap(v.y60),
    raw: result
      ? {
          capital: v.capital,
          mortgagePrincipal: v.mortgagePrincipal,
          scheduledPayment: v.scheduledPayment,
          payoffMonth: v.payoffMonth,
          y10diff: v.y10 && v.y10.diff,
          y30diff: v.y30 && v.y30.diff,
          y60diff: v.y60 && v.y60.diff,
          m1: v.m1,
          insuranceDetail: v.insurance && v.insurance.detail,
          insuranceMode: v.insurance && v.insurance.mode,
          financed: v.insurance && v.insurance.financedPremium,
          upfrontIns: v.insurance && v.insurance.upfrontInsuranceCash,
        }
      : null,
  };
  // free memory
  if (v.result) delete v.result;
}

const out = { deep, scenarios: summary };
const outPath = join(root, ".analysis-worktrees", "rent-vs-buy-qa-audit.json");
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log("Wrote", outPath);

// Print compact table
console.log("\n=== COMPACT TABLE ===");
for (const [k, v] of Object.entries(summary)) {
  if (!v) continue;
  if (v.error) {
    console.log(k, "ERROR", v.errorCode || "", v.error);
    continue;
  }
  const xo =
    v.flips && v.flips.length
      ? v.flips.map((f) => `${f.from}->${f.to}@${(f.years).toFixed(1)}y`).join("; ")
      : v.crossoverKind;
  console.log(
    [
      k,
      v.crossoverKind,
      xo,
      "y10=" + money(v.raw.y10diff),
      "y30=" + money(v.raw.y30diff),
      "status=" + v.status,
      "fails=" + (v.failedChecks || []).map((c) => c.name).join("|"),
    ].join(" | "),
  );
}

console.log("\n=== DEEP ===");
console.log(JSON.stringify(deep, null, 2));
