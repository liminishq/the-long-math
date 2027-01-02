/**
 * Vehicle Deal Comparison — cash vs finance vs lease on one worksheet (V1).
 * Pure functions; exposes globalThis.VehicleDealEngine.
 * Does not rank offers. Different contract terms are different clocks.
 */
(function (g) {
  "use strict";

  var MAX_OFFERS = 6;
  var DEFAULT_OFFER_COUNT = 3;
  var PAYMENT_TOLERANCE = 0.5;
  var MONEY_EPS = 1e-6;
  var MAX_MONTHS = 600;
  var MAX_INPUT = 1e9;
  var MAX_RATE_PCT = 1000;

  function isBlank(v) {
    return v === null || v === undefined || (typeof v === "string" && v.trim() === "");
  }

  function parseOptionalNumber(v) {
    if (isBlank(v)) return { provided: false };
    var text = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
    var n = /^[+-]?(?:\d+(?:,\d{3})*(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)
      ? Number(text.replace(/,/g, "")) : NaN;
    if (!Number.isFinite(n) || Math.abs(n) > MAX_INPUT) return { provided: true, invalid: true };
    return { provided: true, value: n };
  }

  function nonnegative(raw, label, blocking, code, required) {
    var p = parseOptionalNumber(raw);
    if (p.invalid || (p.provided && p.value < 0) || (required && !p.provided)) {
      blocking.push({ code: code, message: "Enter a valid non-negative " + label + "." });
      return NaN;
    }
    return p.provided ? p.value : null;
  }

  function requirePositiveInt(v, fieldName, blocking, code) {
    var p = parseOptionalNumber(v);
    if (!p.provided) {
      blocking.push({ code: code || "missing_" + fieldName, message: "Enter " + fieldName + "." });
      return null;
    }
    if (p.invalid || p.value <= 0 || p.value > MAX_MONTHS || Math.floor(p.value) !== p.value) {
      blocking.push({
        code: code || "invalid_" + fieldName,
        message: fieldName + " must be a whole number from 1 to " + MAX_MONTHS + ".",
      });
      return null;
    }
    return p.value;
  }

  function roundMoney(x) {
    if (!Number.isFinite(x)) return x;
    return Math.round(x * 100) / 100;
  }

  function paymentsPerYearCount(frequency) {
    switch (frequency) {
      case "weekly":
        return 52;
      case "biweekly":
        return 26;
      case "semi_monthly":
        return 24;
      case "monthly":
        return 12;
      default:
        return null;
    }
  }

  function paymentMonthIndex(periodIndex, frequency) {
    var m = paymentsPerYearCount(frequency);
    return (periodIndex * 12) / m;
  }

  function contractPaymentCount(termMonths, frequency) {
    var m = paymentsPerYearCount(frequency);
    return Math.round((termMonths * m) / 12);
  }

  function contractPaymentMonth(k, count, term, frequency, firstAtSigning) {
    var month = paymentMonthIndex(firstAtSigning ? k - 1 : k, frequency);
    return !firstAtSigning && k === count ? Math.min(term, month) : month;
  }

  function averageMonthlyEquivalent(periodicPayment, frequency) {
    var p = Number(periodicPayment);
    if (!Number.isFinite(p)) return NaN;
    return (p * paymentsPerYearCount(frequency)) / 12;
  }

  function computePeriodicPayment(principal, annualRatePct, termMonths, frequency) {
    var L = Number(principal);
    var m = paymentsPerYearCount(frequency);
    var N = contractPaymentCount(Number(termMonths), frequency);
    var r = Number(annualRatePct) / 100;
    if (!m || !Number.isInteger(termMonths) || termMonths < 1 || termMonths > MAX_MONTHS ||
        !Number.isFinite(L) || L < 0 || !Number.isFinite(r) || r < 0 || r > MAX_RATE_PCT / 100) {
      return { payment: NaN, numPayments: N };
    }
    var i = r / m;
    var payment = i === 0 ? L / N : L * (i / -Math.expm1(-N * Math.log1p(i)));
    return { payment: payment, numPayments: N };
  }

  function tradeLedger(global, blocking) {
    var allowance = Number(nonnegative(global.tradeInAllowance, "trade-in allowance", blocking, "invalid_trade"));
    var debt = Number(nonnegative(global.tradeInDebt, "trade-in debt", blocking, "invalid_trade"));
    return {
      tradeInAllowance: allowance,
      tradeInDebt: debt,
      tradeInEquity: allowance - debt,
      positiveTradeEquity: Math.max(0, allowance - debt),
      negativeTradeEquity: Math.max(0, debt - allowance),
    };
  }

  /**
   * Compound each cash flow to a terminal month at an annual effective rate.
   * month 0 is signing. Rate 0 leaves amounts unchanged.
   */
  function terminalValueOfFlows(cashFlows, maturityMonths, annualRateDecimal) {
    if (!Number.isFinite(maturityMonths) || maturityMonths < 0 || !Number.isFinite(annualRateDecimal) ||
        annualRateDecimal <= -1) {
      return NaN;
    }
    var logRate = Math.log1p(annualRateDecimal) / 12;
    var tv = 0;
    for (var i = 0; i < cashFlows.length; i += 1) {
      var cf = cashFlows[i];
      if (!Number.isFinite(cf.month) || !Number.isFinite(cf.amount)) return NaN;
      tv += cf.amount * Math.exp(logRate * (maturityMonths - cf.month));
    }
    return tv;
  }

  function sumCashFlows(cashFlows) {
    var s = 0;
    for (var i = 0; i < cashFlows.length; i += 1) s += cashFlows[i].amount;
    return s;
  }

  function buildLoanSchedule(params) {
    var principal = params.principal;
    var annualRatePct = params.annualRatePct;
    var termMonths = params.termMonths;
    var frequency = params.frequency || "monthly";
    if (!Number.isFinite(annualRatePct) || annualRatePct < 0 || annualRatePct > MAX_RATE_PCT) {
      return { error: "missing_rate", message: "Enter a non-negative financing rate (%). Use 0 for zero interest." };
    }
    if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > MAX_MONTHS ||
        !Number.isFinite(principal) || principal < 0) {
      return { error: "invalid_loan", message: "Enter a valid amount financed and term." };
    }
    var quoted = parseOptionalNumber(params.quotedPayment);
    var m = paymentsPerYearCount(frequency);
    if (!m) return { error: "invalid_frequency", message: "Invalid payment frequency." };

    var N = contractPaymentCount(termMonths, frequency);
    var computedPayment = computePeriodicPayment(principal, annualRatePct, termMonths, frequency).payment;
    if (quoted.invalid || (quoted.provided && (quoted.value < 0 ||
        (principal > 0 && quoted.value === 0) || (principal === 0 && quoted.value !== 0)))) {
      return { error: "invalid_payment", message: "The quoted payment must be positive when there is an amount financed, and zero if there is none." };
    }
    var payment = quoted.provided ? quoted.value : computedPayment;
    var paymentDiscrepancy = quoted.provided && Math.abs(payment - computedPayment) > PAYMENT_TOLERANCE;
    var i = annualRatePct / 100 / m;
    var balance = principal;
    var events = [];
    var totalPaid = 0;
    var remainingKnown = !paymentDiscrepancy;

    if (!paymentDiscrepancy) {
      for (var k = 1; k <= N; k += 1) {
        if (balance <= 0) break;
        var when = contractPaymentMonth(k, N, termMonths, frequency, false);
        var interest = balance * i;
        var pmt = k === N ? balance + interest : Math.min(payment, balance + interest);
        var principalPaid = pmt - interest;
        if (principalPaid <= 0) {
          return { error: "non_amortizing_payment", message: "Payment does not amortize the loan at this rate." };
        }
        balance = pmt >= balance + interest ? 0 : balance - principalPaid;
        totalPaid += pmt;
        events.push({ month: when, amount: pmt, kind: "financing_payment" });
      }
    } else {
      for (var p = 1; p <= N; p += 1) {
        events.push({
          month: contractPaymentMonth(p, N, termMonths, frequency, false),
          amount: payment,
          kind: "financing_payment",
        });
        totalPaid += payment;
      }
      remainingKnown = false;
    }

    return {
      payment: payment,
      computedPayment: computedPayment,
      paymentDiscrepancy: paymentDiscrepancy,
      numPaymentsContract: N,
      events: events,
      totalPaid: totalPaid,
      remainingBalance: remainingKnown ? balance : NaN,
      remainingKnown: remainingKnown,
    };
  }

  function computeCashOffer(offer, trade, blocking, warnings) {
    var price = nonnegative(offer.priceTaxIncluded, "purchase price (tax included)", blocking, "missing_price", true);
    var fees = Number(nonnegative(offer.signingFees, "signing fee", blocking, "invalid_signing"));
    if (blocking.length) return null;
    var amountDue = price - trade.tradeInEquity;
    if (amountDue < -MONEY_EPS) {
      warnings.push({
        code: "trade_exceeds_price",
        message: "Trade-in equity exceeds the cash price. Cash due is treated as zero plus signing fees.",
      });
    }
    var cashAtSigning = Math.max(0, amountDue) + fees;
    var flows = [];
    if (cashAtSigning) flows.push({ month: 0, amount: cashAtSigning, kind: "initial_cash" });
    return {
      termMonths: 0,
      payment: 0,
      computedPayment: 0,
      paymentFrequency: null,
      paymentDiscrepancy: false,
      amountFinanced: 0,
      cashAtSigning: cashAtSigning,
      cashFlows: flows,
      remainingObligation: 0,
      remainingKnown: true,
      ownsVehicle: true,
      buyoutToKeep: null,
      endChoice: null,
    };
  }

  function computeFinanceOffer(offer, trade, blocking, warnings) {
    var price = nonnegative(offer.priceTaxIncluded, "purchase price (tax included)", blocking, "missing_price", true);
    var down = Number(nonnegative(offer.cashDown, "down payment", blocking, "invalid_down"));
    var fees = Number(nonnegative(offer.signingFees, "signing fee", blocking, "invalid_signing"));
    var termMonths = requirePositiveInt(offer.contractTermMonths, "financing term (months)", blocking, "missing_term");
    var rate = parseOptionalNumber(offer.financingRatePct);
    if (!rate.provided || rate.invalid || rate.value < 0 || rate.value > MAX_RATE_PCT) {
      blocking.push({
        code: "missing_rate",
        message: "Enter a non-negative financing interest rate (use 0 for zero-interest financing).",
      });
    }
    var freq = offer.paymentFrequency || "monthly";
    if (!paymentsPerYearCount(freq)) {
      blocking.push({ code: "invalid_frequency", message: "Invalid payment frequency." });
    }
    if (blocking.length) return null;
    var amountDue = price - trade.tradeInEquity;
    if (amountDue < -MONEY_EPS) {
      warnings.push({
        code: "trade_exceeds_price",
        message: "Trade-in equity exceeds the financed price. Amount financed is treated as zero.",
      });
    }
    var principal = Math.max(0, amountDue - down);
    if (down > Math.max(0, amountDue) + MONEY_EPS) {
      warnings.push({
        code: "down_exceeds_due",
        message: "Down payment exceeds the amount due after trade. Extra cash is still counted at signing.",
      });
    }
    var cashAtSigning = down + fees;
    var loan = buildLoanSchedule({
      principal: principal,
      annualRatePct: rate.value,
      termMonths: termMonths,
      frequency: freq,
      quotedPayment: offer.quotedPayment,
    });
    if (loan.error) {
      blocking.push({ code: loan.error, message: loan.message });
      return null;
    }
    if (loan.paymentDiscrepancy) {
      warnings.push({
        code: "payment_gap",
        message:
          "Quoted payment differs from the projected amortizing payment by more than $0.50. Cash out uses the quoted payment. Remaining balance at term is not determined from amortization.",
      });
    }
    var flows = [];
    if (cashAtSigning) flows.push({ month: 0, amount: cashAtSigning, kind: "initial_cash" });
    flows.push.apply(flows, loan.events);
    return {
      termMonths: termMonths,
      payment: loan.payment,
      computedPayment: loan.computedPayment,
      paymentFrequency: freq,
      paymentDiscrepancy: loan.paymentDiscrepancy,
      amountFinanced: principal,
      cashAtSigning: cashAtSigning,
      cashFlows: flows,
      remainingObligation: loan.remainingBalance,
      remainingKnown: loan.remainingKnown,
      ownsVehicle: true,
      buyoutToKeep: null,
      endChoice: null,
    };
  }

  function computeLeaseOffer(offer, trade, blocking, warnings) {
    var termMonths = requirePositiveInt(offer.contractTermMonths, "lease term (months)", blocking, "missing_lease_term");
    var freq = offer.paymentFrequency || "monthly";
    if (!paymentsPerYearCount(freq)) {
      blocking.push({ code: "invalid_frequency", message: "Invalid payment frequency." });
    }
    var quoted = nonnegative(offer.quotedPayment, "quoted lease payment (tax included)", blocking, "missing_lease_payment", true);
    var down = Number(nonnegative(offer.cashDown, "amount due at signing (excluding refundable deposit)", blocking, "invalid_down"));
    var fees = Number(nonnegative(offer.signingFees, "signing fee", blocking, "invalid_signing"));
    var deposit = Number(nonnegative(offer.leaseRefundableDeposits, "refundable deposit", blocking, "invalid_lease_cash"));
    var returnCharges = Number(nonnegative(offer.leaseReturnCharges, "lease return charge", blocking, "invalid_lease_cash"));
    var endChoice = offer.leaseEndChoice === "buy" ? "buy" : "return";
    var buyout = nonnegative(
      offer.leaseBuyout,
      "lease buyout / residual (tax included)",
      blocking,
      "missing_buyout",
      endChoice === "buy",
    );
    if (endChoice === "return") {
      buyout = parseOptionalNumber(offer.leaseBuyout);
      buyout = buyout.provided && !buyout.invalid && buyout.value >= 0 ? buyout.value : null;
    }
    if (blocking.length || termMonths == null) return null;
    if (!Number.isFinite(quoted)) return null;

    nonnegative(offer.priceTaxIncluded, "capitalized cost (tax included)", blocking, "invalid_price");
    if (blocking.length) return null;

    var firstAtSigning = offer.firstPaymentIncludedInUpfront === true;
    var N = contractPaymentCount(termMonths, freq);
    var events = [];
    for (var k = 1; k <= N; k += 1) {
      events.push({
        month: contractPaymentMonth(k, N, termMonths, freq, firstAtSigning),
        amount: quoted,
        kind: "lease_payment",
      });
    }
    var firstAtSignAmt = firstAtSigning ? quoted : 0;
    var negativePayoff = 0;
    if (trade.negativeTradeEquity > 0) {
      if (offer.leaseNegativeEquityMode === "paid_at_signing") negativePayoff = trade.negativeTradeEquity;
      else if (offer.leaseNegativeEquityMode !== "in_quote") {
        blocking.push({
          code: "lease_negative_equity_unresolved",
          message: "Specify whether negative trade equity is paid at signing or already rolled into the quoted payments.",
        });
        return null;
      }
    }
    var cashAtSigning = down + fees + deposit + negativePayoff + (firstAtSigning ? 0 : 0);
    // First payment due at signing is in the payment events at month 0; do not add it again.
    // Down/fees/deposit/legacy are extra signing cash.
    if (firstAtSigning) {
      /* first payment lives in events */
    }
    var signingExtras = down + fees + deposit + negativePayoff;
    var flows = [];
    if (signingExtras) flows.push({ month: 0, amount: signingExtras, kind: "initial_cash" });
    flows.push.apply(flows, events);
    if (endChoice === "buy") {
      if (Number.isFinite(buyout) && buyout > 0) {
        flows.push({ month: termMonths, amount: buyout, kind: "lease_buyout" });
      }
      if (deposit > 0) {
        warnings.push({
          code: "deposit_vs_buyout",
          message: "If the refundable deposit is applied to the buyout, enter the net buyout so it is not counted twice.",
        });
        flows.push({ month: termMonths, amount: -deposit, kind: "deposit_return" });
      }
    } else {
      if (returnCharges > 0) flows.push({ month: termMonths, amount: returnCharges, kind: "lease_return" });
      if (deposit > 0) flows.push({ month: termMonths, amount: -deposit, kind: "deposit_return" });
    }
    if (trade.positiveTradeEquity > 0) {
      warnings.push({
        code: "lease_trade_note",
        message: "Positive trade equity is not subtracted automatically from lease signing cash. Enter the worksheet cash after trade.",
      });
    }
    return {
      termMonths: termMonths,
      payment: quoted,
      computedPayment: NaN,
      paymentFrequency: freq,
      paymentDiscrepancy: false,
      amountFinanced: 0,
      cashAtSigning: signingExtras + firstAtSignAmt,
      cashFlows: flows,
      remainingObligation: endChoice === "buy" ? 0 : 0,
      remainingKnown: true,
      ownsVehicle: endChoice === "buy",
      buyoutToKeep: buyout,
      endChoice: endChoice,
    };
  }

  function computeOffer(offer, global) {
    var blocking = [];
    var warnings = [];
    var type = offer.transactionType || "finance";
    var trade = tradeLedger(global || {}, blocking);
    var core = null;
    if (type === "cash") core = computeCashOffer(offer, trade, blocking, warnings);
    else if (type === "finance") core = computeFinanceOffer(offer, trade, blocking, warnings);
    else if (type === "lease") core = computeLeaseOffer(offer, trade, blocking, warnings);
    else blocking.push({ code: "invalid_type", message: "Select cash, finance, or lease." });

    var rateP = parseOptionalNumber(global && global.opportunityCostRateAnnual);
    if (rateP.provided && (rateP.invalid || rateP.value <= -100 || rateP.value > MAX_RATE_PCT)) {
      blocking.push({
        code: "invalid_opportunity_rate",
        message: "Enter an opportunity-cost rate greater than −100%, or leave it blank.",
      });
    }
    var rateProvided = rateP.provided && !rateP.invalid && rateP.value > -100;
    var annualRate = rateProvided ? rateP.value / 100 : null;

    if (!core || blocking.length) {
      return {
        offerId: offer.id,
        valid: false,
        blocking: blocking,
        warnings: warnings,
        transactionType: type,
      };
    }

    var cashOut = sumCashFlows(core.cashFlows);
    var ownMaturity = core.termMonths;
    var tvOwn = rateProvided ? terminalValueOfFlows(core.cashFlows, ownMaturity, annualRate) : NaN;

    var endingLabel;
    if (type === "cash") endingLabel = "You own the vehicle. Remaining loan $0.";
    else if (type === "finance") {
      endingLabel = core.remainingKnown
        ? (core.remainingObligation > MONEY_EPS
          ? "You own the vehicle. Remaining loan at term is still outstanding."
          : "You own the vehicle. Loan modeled as paid off at term.")
        : "You own the vehicle. Remaining loan at term is not determined because the quoted payment differs from amortization.";
    } else if (core.endChoice === "buy") {
      endingLabel = "You buy at the residual and own the vehicle. Remaining loan $0.";
    } else {
      endingLabel = "You return the vehicle. You own nothing unless you pay the buyout.";
    }

    return {
      offerId: offer.id,
      valid: blocking.length === 0,
      blocking: blocking,
      warnings: warnings,
      transactionType: type,
      termMonths: core.termMonths,
      priceTaxIncluded: roundMoney(Number(nonnegative(offer.priceTaxIncluded, "price", [], "x")) || 0),
      contractualPayment: roundMoney(core.payment),
      computedPayment: roundMoney(core.computedPayment),
      paymentFrequency: core.paymentFrequency,
      averageMonthlyEquivalentPayment: core.paymentFrequency
        ? roundMoney(averageMonthlyEquivalent(core.payment, core.paymentFrequency))
        : 0,
      paymentDiscrepancy: core.paymentDiscrepancy,
      amountFinanced: roundMoney(core.amountFinanced),
      cashAtSigning: roundMoney(core.cashAtSigning),
      cashOutOverTerm: roundMoney(cashOut),
      opportunityRateProvided: rateProvided,
      terminalValueAtOwnMaturity: roundMoney(tvOwn),
      cashFlows: core.cashFlows,
      remainingObligation: roundMoney(core.remainingObligation),
      remainingKnown: core.remainingKnown,
      ownsVehicleAtTerm: core.ownsVehicle,
      buyoutToKeep: core.buyoutToKeep == null ? null : roundMoney(core.buyoutToKeep),
      leaseEndChoice: core.endChoice,
      endingPositionLabel: endingLabel,
      tradeInEquity: roundMoney(trade.tradeInEquity),
    };
  }

  function compareOffers(state) {
    var global = state.global || {};
    var offers = Array.isArray(state.offers) ? state.offers : [];
    var results = offers.map(function (offer) {
      return computeOffer(offer, global);
    });
    var terms = results
      .filter(function (r) { return r.valid && Number.isFinite(r.termMonths); })
      .map(function (r) { return r.termMonths; });
    var longestTerm = terms.length ? Math.max.apply(null, terms) : 0;
    var rateP = parseOptionalNumber(global.opportunityCostRateAnnual);
    var rateProvided = rateP.provided && !rateP.invalid && rateP.value > -100;
    var annualRate = rateProvided ? rateP.value / 100 : null;
    var termsDiffer = terms.some(function (t) { return t !== longestTerm; });

    results = results.map(function (r) {
      var tvLong = NaN;
      if (r.valid && rateProvided && longestTerm > 0) {
        tvLong = roundMoney(terminalValueOfFlows(r.cashFlows, longestTerm, annualRate));
      }
      return Object.assign({}, r, {
        longestTermMonths: longestTerm,
        termsDiffer: termsDiffer,
        terminalValueAtLongestTerm: tvLong,
      });
    });

    return {
      results: results,
      longestTermMonths: longestTerm,
      termsDiffer: termsDiffer,
      ranksOffers: false,
    };
  }

  function generateOfferId(existing) {
    var ids = new Set((existing || []).map(function (s) { return s.id; }));
    var n = 1;
    while (ids.has("option_" + n)) n += 1;
    return "option_" + n;
  }

  function defaultOffer(index) {
    var types = ["cash", "finance", "lease"];
    return {
      id: "option_" + (index + 1),
      name: "Option " + (index + 1),
      transactionType: types[index] || "finance",
      priceTaxIncluded: "",
      cashDown: "",
      signingFees: "",
      financingRatePct: "",
      contractTermMonths: "",
      paymentFrequency: "monthly",
      quotedPayment: "",
      firstPaymentIncludedInUpfront: false,
      leaseRefundableDeposits: "",
      leaseReturnCharges: "",
      leaseBuyout: "",
      leaseEndChoice: "return",
      leaseNegativeEquityMode: "",
    };
  }

  function defaultState() {
    var offers = [];
    for (var i = 0; i < DEFAULT_OFFER_COUNT; i += 1) {
      offers.push(defaultOffer(i));
    }
    return {
      global: {
        vehicleName: "",
        opportunityCostRateAnnual: "",
        tradeInAllowance: "",
        tradeInDebt: "",
      },
      offers: offers,
    };
  }

  function cloneOffer(offer) {
    return JSON.parse(JSON.stringify(offer));
  }

  function exampleState() {
    var state = defaultState();
    state.global.vehicleName = "Example RAV4";
    state.global.opportunityCostRateAnnual = "5";
    state.offers[0].name = "Cash";
    state.offers[0].priceTaxIncluded = "38000";
    state.offers[1].name = "0% finance";
    state.offers[1].priceTaxIncluded = "42000";
    state.offers[1].financingRatePct = "0";
    state.offers[1].contractTermMonths = "60";
    state.offers[2].name = "Lease";
    state.offers[2].priceTaxIncluded = "42000";
    state.offers[2].cashDown = "2000";
    state.offers[2].quotedPayment = "349";
    state.offers[2].contractTermMonths = "36";
    state.offers[2].leaseBuyout = "26000";
    state.offers[2].leaseEndChoice = "return";
    state.offers = state.offers.map(cloneOffer);
    return state;
  }

  function normalizeLoadedState(raw) {
    var base = defaultState();
    function record(value) { return value && typeof value === "object" && !Array.isArray(value); }
    function scalar(value) { return typeof value === "string" || (typeof value === "number" && Number.isFinite(value)); }
    function choice(value, values, fallback) { return values.includes(value) ? value : fallback; }
    if (!record(raw)) return base;
    if (record(raw.global)) {
      Object.keys(base.global).forEach(function (k) {
        if (Object.hasOwn(raw.global, k)) {
          var value = raw.global[k];
          base.global[k] = scalar(value) ? value : value == null ? "" : "invalid";
        }
      });
    }
    var offers = Array.isArray(raw.offers) ? raw.offers.filter(record).slice(0, MAX_OFFERS) : [];
    if (offers.length) {
      var reserved = new Set(offers.map(function (s) { return s.id; }));
      var used = new Set();
      base.offers = offers.map(function (sc, i) {
        var d = defaultOffer(2);
        Object.keys(d).forEach(function (k) {
          if (Object.hasOwn(sc, k) && scalar(sc[k])) d[k] = sc[k];
        });
        d.name = typeof sc.name === "string" && sc.name.trim() ? sc.name : "Option " + (i + 1);
        d.transactionType = choice(sc.transactionType, ["cash", "finance", "lease"], "finance");
        d.paymentFrequency = choice(sc.paymentFrequency, ["weekly", "biweekly", "semi_monthly", "monthly"], "monthly");
        d.leaseEndChoice = choice(sc.leaseEndChoice, ["return", "buy"], "return");
        d.firstPaymentIncludedInUpfront = sc.firstPaymentIncludedInUpfront === true;
        d.leaseNegativeEquityMode = choice(sc.leaseNegativeEquityMode, ["paid_at_signing", "in_quote"], "");
        if (typeof sc.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(sc.id) && !used.has(sc.id)) {
          d.id = sc.id;
        } else {
          var n = 1;
          while (reserved.has("option_" + n) || used.has("option_" + n)) n += 1;
          d.id = "option_" + n;
        }
        used.add(d.id);
        return d;
      });
    }
    return base;
  }

  g.VehicleDealEngine = {
    MAX_OFFERS: MAX_OFFERS,
    DEFAULT_OFFER_COUNT: DEFAULT_OFFER_COUNT,
    parseOptionalNumber: parseOptionalNumber,
    isBlank: isBlank,
    paymentsPerYear: paymentsPerYearCount,
    averageMonthlyEquivalent: averageMonthlyEquivalent,
    computePeriodicPayment: computePeriodicPayment,
    terminalValueOfFlows: terminalValueOfFlows,
    sumCashFlows: sumCashFlows,
    computeOffer: computeOffer,
    compareOffers: compareOffers,
    defaultOffer: defaultOffer,
    defaultState: defaultState,
    exampleState: exampleState,
    normalizeLoadedState: normalizeLoadedState,
    generateOfferId: generateOfferId,
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
