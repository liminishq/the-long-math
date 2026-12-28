/**
 * Vehicle Purchase & Ownership Cost Analyzer — calculation engine (V1, remediated).
 * Pure functions; exposes globalThis.VehicleOwnershipEngine.
 */
(function (g) {
  "use strict";

  var MAX_SCENARIOS = 6;
  var DEFAULT_SCENARIO_COUNT = 2;
  var PAYMENT_TOLERANCE = 0.5;
  var MONEY_EPS = 1e-6;
  var LOWEST_TIE_EPS = 0.01;
  var MAX_MONTHS = 600;
  var MAX_INPUT = 1e9;
  var MAX_RATE_PCT = 1000;

  function isBlank(v) {
    return v === null || v === undefined || (typeof v === "string" && v.trim() === "");
  }

  /** @returns {{ provided: false } | { provided: true, invalid: true } | { provided: true, value: number }} */
  function parseOptionalNumber(v) {
    if (isBlank(v)) return { provided: false };
    var text = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
    var n = /^[+-]?(?:\d+(?:,\d{3})*(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)
      ? Number(text.replace(/,/g, "")) : NaN;
    if (!Number.isFinite(n) || Math.abs(n) > MAX_INPUT) return { provided: true, invalid: true };
    return { provided: true, value: n };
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

  function nonnegative(raw, label, blocking, code, required) {
    var p = parseOptionalNumber(raw);
    if (p.invalid || p.value < 0 || (required && !p.provided)) {
      blocking.push({ code: code, message: "Enter a valid non-negative " + label + "." });
      return NaN;
    }
    return p.provided ? p.value : null;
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

  function averageMonthlyEquivalent(periodicPayment, frequency) {
    var p = Number(periodicPayment);
    if (!Number.isFinite(p)) return NaN;
    return (p * paymentsPerYearCount(frequency)) / 12;
  }

  function annualPaymentEquivalent(periodicPayment, frequency) {
    var p = Number(periodicPayment);
    if (!Number.isFinite(p)) return NaN;
    return p * paymentsPerYearCount(frequency);
  }

  function tradeInEquity(allowance, outstandingDebt) {
    var a = parseOptionalNumber(allowance);
    var d = parseOptionalNumber(outstandingDebt);
    var av = a.provided && !a.invalid ? a.value : 0;
    var dv = d.provided && !d.invalid ? d.value : 0;
    return av - dv;
  }

  function roundMoney(x) {
    if (!Number.isFinite(x)) return x;
    return Math.round(x * 100) / 100;
  }

  function resolveTax(params) {
    var manual = parseOptionalNumber(params.taxAmountManual);
    if (manual.provided) {
      if (manual.invalid || manual.value < 0) return { taxAmount: NaN, source: "manual_invalid", invalid: true };
      return { taxAmount: manual.value, source: "manual" };
    }
    var rate = parseOptionalNumber(params.taxRatePct);
    var base = Number(params.taxableBase);
    if (rate.provided) {
      if (rate.invalid || rate.value < 0 || rate.value > MAX_RATE_PCT || !Number.isFinite(base) || base < 0) {
        return { taxAmount: NaN, source: "rate_invalid", invalid: true };
      }
      return { taxAmount: base * (rate.value / 100), source: "rate" };
    }
    return { taxAmount: 0, source: "none" };
  }

  function vehicleSubtotal(scenario, blocking) {
    var detailed = scenario.entryMode === "detailed";
    var price = nonnegative(detailed ? scenario.negotiatedPrice : scenario.purchasePrice,
      detailed ? "negotiated vehicle price" : "vehicle price", blocking, "missing_price", true);
    if (!detailed) return { subtotal: price, vehiclePrice: price };
    var incentives = nonnegative(scenario.manufacturerIncentives, "manufacturer incentive", blocking, "invalid_price_component");
    var discounts = nonnegative(scenario.dealershipDiscounts, "dealer discount", blocking, "invalid_price_component");
    var fees = nonnegative(scenario.additionalFees, "price fee", blocking, "invalid_price_component");
    var accessories = nonnegative(scenario.accessories, "accessory cost", blocking, "invalid_price_component");
    return { subtotal: price - incentives - discounts + Number(fees) + Number(accessories), vehiclePrice: price };
  }

  function quoteTax(scenario, base, blocking) {
    if (scenario.taxesIncludedInQuotes === true) return { taxAmount: 0, source: "included" };
    if (scenario.taxesIncludedInQuotes !== false) {
      blocking.push({ code: "tax_inclusion_unresolved", message: "Specify whether quoted prices and payments include sales tax." });
      return { taxAmount: NaN };
    }
    var tax = resolveTax({
      taxAmountManual: scenario.taxAmountManual,
      taxRatePct: scenario.taxRatePct,
      taxableBase: base,
    });
    if (tax.source === "none") {
      blocking.push({ code: "tax_required", message: "Enter a tax rate or manual tax amount when quotes exclude tax. Enter 0 if no tax applies." });
    } else if (tax.invalid) {
      blocking.push({ code: "invalid_tax", message: "Enter a valid non-negative tax rate or manual tax amount." });
    }
    return tax;
  }

  function tradeLedger(scenario, blocking) {
    var allowance = Number(nonnegative(scenario.tradeInAllowance, "trade-in allowance", blocking, "invalid_trade"));
    var debt = Number(nonnegative(scenario.tradeInDebt, "trade-in debt", blocking, "invalid_trade"));
    return {
      tradeInAllowance: allowance,
      tradeInDebt: debt,
      tradeInEquity: allowance - debt,
      positiveTradeEquity: Math.max(0, allowance - debt),
      negativeTradeEquity: Math.max(0, debt - allowance),
    };
  }

  /**
   * Canonical acquisition ledger (no double-count).
   */
  function buildAcquisitionLedger(scenario, blocking) {
    var vs = vehicleSubtotal(scenario, blocking);
    if (!Number.isFinite(vs.subtotal)) return null;
    if (vs.subtotal < 0) {
      blocking.push({ code: "invalid_subtotal", message: "Discounts and incentives cannot make the purchase subtotal negative." });
      return null;
    }
    var taxInfo = quoteTax(scenario, vs.subtotal, blocking);
    var vehicleAllIn = vs.subtotal + taxInfo.taxAmount;
    var trade = tradeLedger(scenario, blocking);
    var netCapitalized = vehicleAllIn - trade.tradeInEquity;
    var down = nonnegative(scenario.cashDown, "down payment", blocking, "invalid_down");
    var signing = nonnegative(scenario.cashDueUpfront, "all-in signing cash amount", blocking, "invalid_signing");
    var fees = Number(nonnegative(scenario.purchaseSigningFees, "separate signing fee", blocking, "invalid_signing"));
    if (blocking.length) return null;
    var type = scenario.transactionType || "finance";
    var downInferred = type === "finance" && down === null && signing !== null && signing - fees > MONEY_EPS;
    var principalCash = type === "cash" ? netCapitalized : down ?? (signing === null ? 0 : signing - fees);
    var initialCashExpenditure = principalCash + fees;
    if (principalCash < -MONEY_EPS || principalCash > netCapitalized + MONEY_EPS ||
        (type === "cash" && down !== null && down > netCapitalized + MONEY_EPS) ||
        (signing !== null && Math.abs(signing - initialCashExpenditure) > MONEY_EPS)) {
      blocking.push({
        code: "signing_cash_mismatch",
        message: type === "cash"
          ? "Signing cash must cover the full purchase after trade, plus any separate signing fees."
          : "Signing cash must equal the cash down applied to principal plus any separate signing fees. Check the breakdown and trade values.",
      });
      return null;
    }

    return Object.assign(trade, {
      vehiclePrice: vs.vehiclePrice,
      vehicleSubtotal: vs.subtotal,
      vehicleAllIn: vehicleAllIn,
      taxAmount: taxInfo.taxAmount,
      taxSource: taxInfo.source,
      netCapitalized: netCapitalized,
      cashDown: Math.max(0, principalCash),
      amountFinanced: Math.max(0, netCapitalized - principalCash),
      initialCashExpenditure: Math.max(0, initialCashExpenditure),
      initialEconomicOutlay: Math.max(0, initialCashExpenditure) + trade.positiveTradeEquity,
      signingCashExplicit: signing !== null,
      downInferred: downInferred,
    });
  }

  function contractPaymentCount(termMonths, frequency) {
    var m = paymentsPerYearCount(frequency);
    return Math.round((termMonths * m) / 12);
  }

  function contractPaymentMonth(k, count, term, frequency, firstAtSigning) {
    var month = paymentMonthIndex(firstAtSigning ? k - 1 : k, frequency);
    return !firstAtSigning && k === count ? Math.min(term, month) : month;
  }

  /**
   * Canonical payment event ledger through contract or payoff, capped at horizon.
   */
  function buildLoanLedger(params) {
    var principal = params.principal;
    var annualRatePct = params.annualRatePct;
    if (!Number.isFinite(annualRatePct) || annualRatePct < 0 || annualRatePct > MAX_RATE_PCT) {
      return { error: "missing_rate", message: "Enter a non-negative financing rate (%). Use 0 for zero interest." };
    }
    var termMonths = params.termMonths;
    var frequency = params.frequency || "monthly";
    var horizonMonths = params.horizonMonths;
    if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > MAX_MONTHS ||
        !Number.isInteger(horizonMonths) || horizonMonths < 0 || horizonMonths > MAX_MONTHS ||
        !Number.isFinite(principal) || principal < 0) {
      return { error: "invalid_loan", message: "Enter a valid principal, term and horizon." };
    }
    var quoted = parseOptionalNumber(params.quotedPayment);
    var m = paymentsPerYearCount(frequency);
    if (!m) return { error: "invalid_frequency", message: "Invalid payment frequency." };

    var N = contractPaymentCount(termMonths, frequency);
    var mPay = computePeriodicPayment(principal, annualRatePct, termMonths, frequency);
    var computedPayment = mPay.payment;

    if (quoted.invalid || (quoted.provided && (quoted.value < 0 ||
        (principal > 0 && quoted.value === 0) || (principal === 0 && quoted.value !== 0)))) {
      return { error: "invalid_payment", message: "The quoted payment must be positive for a loan with principal, and zero if there is no loan." };
    }
    var payment = quoted.provided ? quoted.value : computedPayment;
    var paymentDiscrepancy = quoted.provided && Math.abs(payment - computedPayment) > PAYMENT_TOLERANCE;
    var manualBalance = params.verifiedBalance;
    var hasManualBalance = Number.isFinite(manualBalance);
    if (paymentDiscrepancy && !hasManualBalance) {
      return { error: "manual_balance_required", paymentDiscrepancy: true, message: "Quoted payment differs from amortization. Check that the quote finances the tax-inclusive price after trade and down payment, or confirm the quoted schedule and remaining loan balance." };
    }
    if (hasManualBalance && (manualBalance < 0 ||
        ((principal === 0 || horizonMonths >= termMonths) && manualBalance > 0))) {
      return { error: "manual_balance_inconsistent", message: "An ordinary loan must have no remaining balance at or after maturity. Check the term and verified balance." };
    }

    var balance = principal;
    var events = [];
    var totalPaid = 0;
    var totalInterest = 0;
    var finalPaymentAdjustment = 0;
    var i = annualRatePct / 100 / m;

    // A verified differing quote supplies cash flows, not a modeled payoff schedule.
    // For matching quotes, first run amortization to see whether the balance agrees.
    if (!paymentDiscrepancy) {
      for (var k = 1; k <= N; k += 1) {
        if (balance <= 0) break;
        var when = contractPaymentMonth(k, N, termMonths, frequency, false);
        if (when > horizonMonths + MONEY_EPS) break;
        var interest = balance * i;
        var pmt = k === N ? balance + interest : Math.min(payment, balance + interest);
        var principalPaid = pmt - interest;
        if (principalPaid <= 0) {
          return {
            error: "non_amortizing_payment",
            message: "Payment does not amortize the loan at this rate.",
          };
        }
        if (pmt !== payment) finalPaymentAdjustment = pmt - payment;
        balance = pmt >= balance + interest ? 0 : balance - principalPaid;
        totalPaid += pmt;
        totalInterest += interest;
        events.push({ month: when, amount: pmt, kind: "financing_payment", interest: interest });
      }
    }

    var truncatedSchedule = quoted.provided && payment > 0 && events.length < N &&
      contractPaymentMonth(events.length + 1, N, termMonths, frequency, false) <= horizonMonths + MONEY_EPS;
    var useVerifiedStream = hasManualBalance &&
      (paymentDiscrepancy || Math.abs(manualBalance - balance) > 0.005 || truncatedSchedule);
    if (useVerifiedStream) {
      if (!quoted.provided) {
        return { error: "verified_payment_required", message: "Enter the actual quoted payment to use a balance that differs from modeled amortization." };
      }
      events = [];
      totalPaid = 0;
      for (var p = 1; p <= N; p += 1) {
        var month = contractPaymentMonth(p, N, termMonths, frequency, false);
        if (month > horizonMonths + MONEY_EPS) break;
        events.push({ month: month, amount: payment, kind: "financing_payment" });
        totalPaid += payment;
      }
      if (totalPaid + manualBalance < principal - MONEY_EPS ||
          (totalPaid === 0 && Math.abs(manualBalance - principal) > MONEY_EPS) ||
          (p <= N && manualBalance === 0)) {
        return { error: "manual_balance_inconsistent", message: "The confirmed payments and balance do not reconcile with the tax-inclusive loan principal and term. Check the quote." };
      }
    }

    return {
      payment: payment,
      computedPayment: computedPayment,
      paymentDiscrepancy: paymentDiscrepancy,
      numPaymentsContract: N,
      events: events,
      totalPaidInHorizon: totalPaid,
      totalInterestInHorizon: useVerifiedStream ? null : totalInterest,
      remainingBalance: hasManualBalance ? manualBalance : balance,
      interestIsVerified: !useVerifiedStream,
      finalPaymentAdjustment: useVerifiedStream ? 0 : finalPaymentAdjustment,
    };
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

  function amortizeWithinHorizon(params) {
    var ledger = buildLoanLedger(params);
    if (ledger.error) return ledger;
    return {
      payment: ledger.payment,
      computedPayment: ledger.computedPayment,
      paymentDiscrepancy: ledger.paymentDiscrepancy,
      numPaymentsContract: ledger.numPaymentsContract,
      paymentsInHorizon: ledger.events.length,
      totalPaidInHorizon: ledger.totalPaidInHorizon,
      totalInterestInHorizon: ledger.totalInterestInHorizon,
      remainingBalance: ledger.remainingBalance,
      events: ledger.events,
    };
  }

  function npvOfCashFlows(cashFlows, annualDiscountDecimal) {
    if (!Number.isFinite(annualDiscountDecimal) || annualDiscountDecimal <= -1) return NaN;
    var logRate = Math.log1p(annualDiscountDecimal) / 12;
    var npv = 0;
    for (var i = 0; i < cashFlows.length; i += 1) {
      var cf = cashFlows[i];
      if (!Number.isFinite(cf.month) || !Number.isFinite(cf.amount)) return NaN;
      if (cf.amount !== 0) npv += cf.amount * Math.exp(-logRate * cf.month);
    }
    return npv;
  }

  function sumCashFlows(cashFlows) {
    var s = 0;
    for (var i = 0; i < cashFlows.length; i += 1) s += cashFlows[i].amount;
    return s;
  }

  function totalOperatingCost(global, scenario, horizonMonths, blocking) {
    blocking = blocking || [];
    var ovr = scenario.operatingOverrides || {};
    function pick(key, label) {
      return Number(nonnegative(isBlank(ovr[key]) ? global[key] : ovr[key], label, blocking, "invalid_operating"));
    }
    var fuel = isBlank(ovr.annualFuel)
      ? computeAnnualFuel(global, blocking)
      : nonnegative(ovr.annualFuel, "annual fuel override", blocking, "invalid_operating");
    return (pick("annualInsurance", "annual insurance cost") +
      pick("annualMaintenance", "annual maintenance cost") +
      pick("annualOtherOperating", "other annual operating cost") + fuel) * horizonMonths / 12;
  }

  function computeAnnualFuel(global, blocking) {
    if ([global.annualDrivingDistance, global.fuelConsumptionLPer100Km, global.fuelPricePerLitre].every(isBlank)) return 0;
    var km = nonnegative(global.annualDrivingDistance, "annual driving distance", blocking, "invalid_fuel", true);
    var l100 = nonnegative(global.fuelConsumptionLPer100Km, "fuel consumption", blocking, "invalid_fuel", true);
    var price = nonnegative(global.fuelPricePerLitre, "fuel price", blocking, "invalid_fuel", true);
    return (km / 100) * l100 * price;
  }

  function pushOperatingCashFlows(out, total, horizonMonths) {
    if (!Number.isFinite(total) || total === 0 || !horizonMonths) return;
    var monthly = total / horizonMonths;
    for (var m = 1; m <= horizonMonths; m += 1) {
      out.push({ month: m, amount: monthly, kind: "operating" });
    }
  }

  function costFromLedger(cashFlows, global, blocking) {
    var discount = parseOptionalNumber(global.discountRateAnnual);
    if (discount.invalid || discount.value <= -100) {
      blocking.push({ code: "invalid_discount", message: "Enter a valid annual discount rate greater than −100%." });
    }
    if (blocking.length) return { nominal: NaN, discounted: NaN };
    var nominal = sumCashFlows(cashFlows);
    var discounted = npvOfCashFlows(cashFlows, (discount.value ?? 0) / 100);
    if (!Number.isFinite(roundMoney(nominal)) || !Number.isFinite(roundMoney(discounted))) {
      blocking.push({ code: "nonfinite_cost", message: "These inputs are too large to calculate a finite ownership cost." });
      return { nominal: NaN, discounted: NaN };
    }
    return { nominal: nominal, discounted: discounted };
  }

  function initialFlows(cash, positiveEquity) {
    var flows = [{ month: 0, amount: cash, kind: "initial_cash" }];
    if (positiveEquity > 0) flows.push({ month: 0, amount: positiveEquity, kind: "trade_equity" });
    return flows;
  }

  function buildLeasePaymentEvents(scenario, horizonMonths, blocking) {
    var termMonths = requirePositiveInt(
      scenario.contractTermMonths,
      "lease contract term (months)",
      blocking,
      "missing_lease_term",
    );
    if (termMonths == null) return null;
    if (termMonths !== horizonMonths) {
      blocking.push({
        code: "lease_term_mismatch",
        message:
          "V1 requires the lease term to match the comparison horizon (" +
          horizonMonths +
          " months).",
      });
      return null;
    }

    var freq = scenario.paymentFrequency || "monthly";
    if (!paymentsPerYearCount(freq)) {
      blocking.push({ code: "invalid_frequency", message: "Invalid payment frequency." });
      return null;
    }

    var quoted = nonnegative(scenario.quotedPayment, "quoted lease payment", blocking, "missing_lease_payment", true);
    if (!Number.isFinite(quoted)) return null;
    var tax = quoteTax(scenario, quoted, blocking);
    if (blocking.length) return null;
    var paymentAmt = quoted + tax.taxAmount;
    var N = contractPaymentCount(termMonths, freq);
    var firstAtSigning = scenario.firstPaymentIncludedInUpfront === true;
    var events = [];
    for (var k = 1; k <= N; k += 1) {
      var when = contractPaymentMonth(k, N, termMonths, freq, firstAtSigning);
      events.push({ month: when, amount: paymentAmt, kind: "lease_payment" });
    }
    return {
      events: events,
      paymentWithTax: paymentAmt,
      taxPerPayment: tax.taxAmount,
      firstPaymentAtSigning: firstAtSigning ? paymentAmt : 0,
    };
  }

  function manualBalanceFingerprint(scenario, global) {
    var ledger = buildAcquisitionLedger(scenario, []);
    if (!ledger || (scenario.transactionType || "finance") !== "finance") return "";
    var rate = parseOptionalNumber(scenario.financingRatePct);
    if (!rate.provided || rate.invalid || rate.value < 0 || rate.value > MAX_RATE_PCT ||
        requirePositiveInt(global.comparisonHorizonMonths, "horizon", []) === null ||
        requirePositiveInt(scenario.contractTermMonths, "term", []) === null ||
        !paymentsPerYearCount(scenario.paymentFrequency || "monthly")) return "";
    function numeric(value) {
      var p = parseOptionalNumber(value);
      return p.provided ? p.invalid ? "invalid" : p.value : null;
    }
    return JSON.stringify([
      "balance-v2", numeric(global.comparisonHorizonMonths), scenario.entryMode || "quick",
      ledger.vehiclePrice, ledger.vehicleSubtotal, scenario.taxesIncludedInQuotes, ledger.taxAmount,
      ledger.tradeInAllowance, ledger.tradeInDebt, ledger.amountFinanced, ledger.cashDown,
      ledger.initialCashExpenditure, ledger.downInferred, numeric(scenario.cashDueUpfront),
      numeric(scenario.financingRatePct), numeric(scenario.contractTermMonths),
      numeric(scenario.quotedPayment), scenario.paymentFrequency || "monthly", numeric(scenario.manualRemainingBalance),
    ]);
  }

  function computePurchaseScenario(scenario, global) {
    var blocking = [];
    var warnings = [];
    var horizonMonths = requirePositiveInt(
      global.comparisonHorizonMonths,
      "comparison horizon (months)",
      blocking,
      "invalid_horizon",
    );
    var ledger = buildAcquisitionLedger(scenario, blocking);
    if (!ledger) {
      return {
        scenarioId: scenario.id,
        valid: false,
        blocking: blocking,
        warnings: warnings,
        transactionType: scenario.transactionType,
      };
    }

    var resale = nonnegative(scenario.resaleValue, "resale estimate at the comparison horizon", blocking, "missing_resale", true);
    var resaleHorizon = parseOptionalNumber(scenario.resaleHorizonMonths);
    if (horizonMonths !== null && resaleHorizon.provided && !resaleHorizon.invalid && resaleHorizon.value !== horizonMonths) {
      warnings.push({ code: "resale_horizon_changed", message: "Resale was entered for " + resaleHorizon.value +
        " months and is still being used. Review or update it for the current " + horizonMonths + "-month horizon." });
    }

    var type = scenario.transactionType || "finance";
    var frequency = scenario.paymentFrequency || "monthly";
    var loanLedger = null;
    var paymentDiscrepancy = false;
    var remainingBalance = type === "cash" ? 0 : NaN;

    if (type === "finance") {
      var termMonths = requirePositiveInt(
        scenario.contractTermMonths,
        "financing contract term (months)",
        blocking,
      );
      var rate = parseOptionalNumber(scenario.financingRatePct);
      if (!rate.provided || rate.invalid || rate.value < 0 || rate.value > MAX_RATE_PCT) {
        blocking.push({
          code: "missing_rate",
          message: "Enter a non-negative financing interest rate (use 0 for zero-interest financing).",
        });
      }
      var manualBal = nonnegative(scenario.manualRemainingBalance, "verified loan balance", blocking, "invalid_manual_balance");
      var fingerprint = manualBal !== null && Number.isFinite(manualBal) ? manualBalanceFingerprint(scenario, global) : "";
      if (manualBal !== null && Number.isFinite(manualBal) &&
          (!fingerprint || scenario.manualBalanceFingerprint !== fingerprint)) {
        blocking.push({
          code: "manual_balance_stale",
          message: "Confirm the verified loan balance for these quote inputs and horizon, or clear it to use modeled amortization.",
        });
      }
      if (!blocking.length) {
        loanLedger = buildLoanLedger({
          principal: ledger.amountFinanced,
          annualRatePct: rate.value,
          termMonths: termMonths,
          frequency: frequency,
          horizonMonths: horizonMonths,
          quotedPayment: scenario.quotedPayment,
          verifiedBalance: manualBal,
        });
        paymentDiscrepancy = !!loanLedger.paymentDiscrepancy;
        if (loanLedger.error) {
          blocking.push({ code: loanLedger.error, message: loanLedger.message });
          loanLedger = null;
        } else if (loanLedger.paymentDiscrepancy && ledger.downInferred) {
          blocking.push({ code: "signing_cash_ambiguous", message: "The loan does not reconcile with the signing total alone. Enter cash down and separate signing fees explicitly." });
        } else {
          remainingBalance = loanLedger.remainingBalance;
          if (!loanLedger.interestIsVerified) warnings.push({
            code: "verified_quote_schedule",
            message: "Cost uses the confirmed payment schedule and loan balance, not modeled interest.",
          });
          if (Math.abs(loanLedger.finalPaymentAdjustment) > 0.005 && !isBlank(scenario.quotedPayment)) warnings.push({
            code: "final_payment_adjusted",
            message: "The model adjusts the last counted payoff payment by $" +
              Math.abs(loanLedger.finalPaymentAdjustment).toFixed(2) + " to reconcile the loan. Check it against the quote.",
          });
        }
      }
    }

    var endingEquity = resale - remainingBalance;
    var cashFlows = initialFlows(ledger.initialCashExpenditure, ledger.positiveTradeEquity);
    if (loanLedger) cashFlows.push.apply(cashFlows, loanLedger.events);
    var operatingTotal = totalOperatingCost(global, scenario, horizonMonths, blocking);
    pushOperatingCashFlows(cashFlows, operatingTotal, horizonMonths);
    if (Number.isFinite(endingEquity) && horizonMonths !== null) {
      cashFlows.push({ month: horizonMonths, amount: -endingEquity, kind: "terminal_equity" });
    }
    var cost = costFromLedger(cashFlows, global, blocking);

    return {
      scenarioId: scenario.id,
      valid: blocking.length === 0,
      warnings: warnings,
      blocking: blocking,
      transactionType: type,
      vehiclePrice: roundMoney(ledger.vehiclePrice),
      initialCashExpenditure: roundMoney(ledger.initialCashExpenditure),
      initialEconomicOutlay: roundMoney(ledger.initialEconomicOutlay),
      amountFinanced: roundMoney(ledger.amountFinanced),
      contractualPayment: loanLedger ? roundMoney(loanLedger.payment) : type === "cash" ? 0 : NaN,
      paymentFrequency: type === "finance" ? frequency : null,
      averageMonthlyEquivalentPayment: loanLedger ? roundMoney(averageMonthlyEquivalent(loanLedger.payment, frequency)) : type === "cash" ? 0 : NaN,
      totalPaymentsInHorizon: loanLedger ? roundMoney(loanLedger.totalPaidInHorizon) : type === "cash" ? 0 : NaN,
      totalFinancingInterest: loanLedger && loanLedger.interestIsVerified ? roundMoney(loanLedger.totalInterestInHorizon) : null,
      remainingLoanBalance: roundMoney(remainingBalance),
      estimatedResaleValue: roundMoney(resale),
      endingNetVehicleEquity: roundMoney(endingEquity),
      totalOperatingExpenses: roundMoney(operatingTotal),
      totalNetOwnershipCost: roundMoney(cost.nominal),
      effectiveMonthlyOwnershipCost: roundMoney(cost.nominal / horizonMonths),
      discountedNetOwnershipCost: roundMoney(cost.discounted),
      paymentDiscrepancy: paymentDiscrepancy,
      cashFlows: cashFlows,
      taxAmount: roundMoney(ledger.taxAmount),
      positiveTradeEquity: roundMoney(ledger.positiveTradeEquity),
      negativeTradeEquity: roundMoney(ledger.negativeTradeEquity),
      rankingBasis: "nominal",
    };
  }

  function computeLeaseScenario(scenario, global) {
    var blocking = [];
    var warnings = [];
    var horizonMonths = requirePositiveInt(
      global.comparisonHorizonMonths,
      "comparison horizon (months)",
      blocking,
      "invalid_horizon",
    );
    var leasePay = buildLeasePaymentEvents(scenario, horizonMonths, blocking);
    var freq = scenario.paymentFrequency || "monthly";
    var trade = tradeLedger(scenario, blocking);
    var legacyPayoff = 0;
    if (trade.negativeTradeEquity > 0) {
      if (scenario.leaseNegativeEquityMode === "paid_at_signing") legacyPayoff = trade.negativeTradeEquity;
      else if (scenario.leaseNegativeEquityMode !== "in_quote") {
        blocking.push({
          code: "lease_negative_equity_unresolved",
          message: "Specify whether negative trade equity is paid at signing or already rolled into the quoted payments.",
        });
      }
    }
    var signing = nonnegative(scenario.cashDueUpfront, "all-in signing cash amount", blocking, "invalid_lease_cash");
    var fees = nonnegative(scenario.leaseUpfrontNonRefundable, "non-refundable signing charge", blocking, "invalid_lease_cash");
    var deposit = nonnegative(scenario.leaseRefundableDeposits, "refundable deposit", blocking, "invalid_lease_cash");
    var returnVal = Number(nonnegative(scenario.leaseReturnCharges, "lease return charge", blocking, "invalid_lease_cash"));
    var first = leasePay ? leasePay.firstPaymentAtSigning : NaN;
    var knownCash = first + legacyPayoff + Number(fees) + Number(deposit);
    if (signing !== null && Number.isFinite(knownCash) && Math.abs(signing - knownCash) > MONEY_EPS) {
      if (signing > knownCash && fees === null && deposit !== null) {
        fees = signing - knownCash;
      } else {
        blocking.push({
          code: "lease_signing_mismatch",
          message: "Signing cash must cover any first payment, legacy debt payoff, non-refundable charges and deposit. Enter the breakdown (use 0 if no deposit).",
        });
      }
    }
    var nonPaymentSigning = Number(fees) + Number(deposit) + legacyPayoff;
    var initialCashExpenditure = nonPaymentSigning + first;
    var initialEconomicOutlay = initialCashExpenditure + trade.positiveTradeEquity;

    var cashFlows = initialFlows(nonPaymentSigning - legacyPayoff, trade.positiveTradeEquity);
    if (legacyPayoff > 0) cashFlows.push({ month: 0, amount: legacyPayoff, kind: "legacy_debt_payoff" });
    if (leasePay) cashFlows.push.apply(cashFlows, leasePay.events);
    var operatingTotal = totalOperatingCost(global, scenario, horizonMonths, blocking);
    pushOperatingCashFlows(cashFlows, operatingTotal, horizonMonths);
    if (returnVal > 0) {
      cashFlows.push({ month: horizonMonths, amount: returnVal, kind: "lease_return" });
    }
    if (deposit > 0) {
      cashFlows.push({ month: horizonMonths, amount: -deposit, kind: "deposit_return" });
    }
    var cost = costFromLedger(cashFlows, global, blocking);

    return {
      scenarioId: scenario.id,
      valid: blocking.length === 0,
      warnings: warnings,
      blocking: blocking,
      transactionType: "lease",
      vehiclePrice: NaN,
      initialCashExpenditure: roundMoney(initialCashExpenditure),
      initialEconomicOutlay: roundMoney(initialEconomicOutlay),
      positiveTradeEquity: roundMoney(trade.positiveTradeEquity),
      negativeTradeEquity: roundMoney(trade.negativeTradeEquity),
      legacyDebtPaidAtSigning: roundMoney(legacyPayoff),
      firstLeasePaymentAtSigning: roundMoney(first),
      taxPerPayment: leasePay ? roundMoney(leasePay.taxPerPayment) : NaN,
      amountFinanced: 0,
      paymentFrequency: freq,
      contractualPayment: leasePay ? roundMoney(leasePay.paymentWithTax) : NaN,
      averageMonthlyEquivalentPayment: leasePay
        ? roundMoney(averageMonthlyEquivalent(leasePay.paymentWithTax, freq))
        : NaN,
      totalPaymentsInHorizon: leasePay
        ? roundMoney(
            leasePay.events.reduce(function (s, e) {
              return s + e.amount;
            }, 0),
          )
        : NaN,
      totalFinancingInterest: null,
      remainingLoanBalance: 0,
      estimatedResaleValue: NaN,
      endingNetVehicleEquity: 0,
      totalOperatingExpenses: roundMoney(operatingTotal),
      totalNetOwnershipCost: roundMoney(cost.nominal),
      effectiveMonthlyOwnershipCost: roundMoney(cost.nominal / horizonMonths),
      discountedNetOwnershipCost: roundMoney(cost.discounted),
      paymentDiscrepancy: false,
      cashFlows: cashFlows,
      leasePaymentsCounted: leasePay ? leasePay.events.length : 0,
      rankingBasis: "nominal",
    };
  }

  function computeScenario(scenario, global) {
    var type = scenario.transactionType || "finance";
    if (type === "lease") return computeLeaseScenario(scenario, global);
    if (type === "cash" || type === "finance") return computePurchaseScenario(scenario, global);
    return { scenarioId: scenario.id, valid: false, warnings: [], blocking: [{ code: "invalid_type", message: "Select a valid transaction type." }] };
  }

  function compareScenarios(state) {
    var global = state.global || {};
    var scenarios = Array.isArray(state.scenarios) ? state.scenarios : [];
    var results = scenarios.map(function (sc) {
      return computeScenario(sc, global);
    });
    var allValid = results.length > 0 && results.every(function (r) {
      return r.valid && Number.isFinite(r.totalNetOwnershipCost);
    });

    var validResults = results.filter(function (r) {
      return r.valid && Number.isFinite(r.totalNetOwnershipCost);
    });

    var lowest = null;
    var lowestCost = Infinity;
    for (var i = 0; i < validResults.length; i += 1) {
      var c = validResults[i].totalNetOwnershipCost;
      if (c < lowestCost) {
        lowestCost = c;
        lowest = validResults[i];
      }
    }

    var withDiffs = results.map(function (r) {
      var diff = {};
      var isLowest = false;
      if (
        allValid &&
        lowest &&
        r.valid &&
        Number.isFinite(r.totalNetOwnershipCost) &&
        roundMoney(r.totalNetOwnershipCost - lowest.totalNetOwnershipCost) <= LOWEST_TIE_EPS
      ) {
        isLowest = true;
      }
      if (isLowest) {
        diff = { totalDollar: 0, effectiveMonthlyDollar: 0, totalPercent: 0 };
      } else if (allValid && lowest && r.valid && Number.isFinite(r.totalNetOwnershipCost)) {
        diff.totalDollar = roundMoney(r.totalNetOwnershipCost - lowest.totalNetOwnershipCost);
        diff.effectiveMonthlyDollar = roundMoney(
          (sumCashFlows(r.cashFlows) - sumCashFlows(lowest.cashFlows)) / parseOptionalNumber(global.comparisonHorizonMonths).value,
        );
        if (lowest.totalNetOwnershipCost > MONEY_EPS) {
          diff.totalPercent = roundMoney((diff.totalDollar / lowest.totalNetOwnershipCost) * 100);
        } else {
          diff.totalPercent = null;
        }
      }
      return Object.assign({}, r, {
        vsLowest: diff,
        isLowestCost: isLowest,
      });
    });

    return {
      results: withDiffs,
      lowestCostScenarioId: allValid && lowest ? lowest.scenarioId : null,
      hasDefinitiveLowest: allValid,
      rankingBasis: "nominal",
    };
  }

  function depreciationSensitivity(state, scenarioId, options) {
    if (!compareScenarios(state).hasDefinitiveLowest) {
      return { error: "incomplete_comparison", message: "Complete all scenarios before sensitivity ranking." };
    }
    var opts = options || {};
    var pctBandP = parseOptionalNumber(opts.percentBand);
    var pctBand = pctBandP.provided && !pctBandP.invalid ? pctBandP.value : NaN;
    if (pctBandP.provided && pctBandP.invalid) return { error: "invalid_band" };
    if (Number.isFinite(pctBand) && pctBand < 0) return { error: "invalid_band" };

    var scenarios = state.scenarios || [];
    var sc = scenarios.find(function (s) {
      return s.id === scenarioId;
    });
    if (!sc) return { error: "scenario_not_found" };
    if (sc.transactionType === "lease") return { error: "lease_no_resale" };

    var baseResaleP = parseOptionalNumber(sc.resaleValue);
    if (!baseResaleP.provided || baseResaleP.invalid) {
      return { error: "missing_baseline_resale" };
    }
    var baseResale = baseResaleP.value;

    var pessimistic = parseOptionalNumber(opts.pessimisticResale);
    var optimistic = parseOptionalNumber(opts.optimisticResale);
    var pessVal;
    var optVal;
    if (Number.isFinite(pctBand)) {
      if (pctBand === 0) {
        pessVal = baseResale;
        optVal = baseResale;
      } else {
        if (pctBand > 100) {
          return { error: "band_too_large", message: "Sensitivity band above 100% is not allowed." };
        }
        pessVal = baseResale * (1 - pctBand / 100);
        optVal = baseResale * (1 + pctBand / 100);
      }
    } else {
      pessVal = pessimistic.provided ? pessimistic.value : baseResale * 0.85;
      optVal = optimistic.provided ? optimistic.value : baseResale * 1.15;
    }
    if (!Number.isFinite(pessVal) || !Number.isFinite(optVal) || pessVal < 0 || optVal < 0 ||
        pessVal > MAX_INPUT || optVal > MAX_INPUT || pessVal > baseResale || optVal < baseResale) {
      return { error: "invalid_resale_range", message: "Enter a valid resale range containing the baseline." };
    }

    var variants = [
      { label: "pessimistic", resale: pessVal },
      { label: "baseline", resale: baseResale },
      { label: "optimistic", resale: optVal },
    ];

    var rows = variants.map(function (v) {
      var clone = JSON.parse(JSON.stringify(state));
      var target = clone.scenarios.find(function (s) {
        return s.id === scenarioId;
      });
      target.resaleValue = v.resale;
      var compared = compareScenarios(clone);
      var rowResult = compared.results.find(function (r) {
        return r.scenarioId === scenarioId;
      });
      return {
        label: v.label,
        resaleValue: roundMoney(v.resale),
        netOwnershipCost: rowResult ? rowResult.totalNetOwnershipCost : NaN,
        lowestCostScenarioId: compared.lowestCostScenarioId,
        hasDefinitiveLowest: compared.hasDefinitiveLowest,
      };
    });

    var lowestIds = new Set();
    rows.forEach(function (row) {
      if (row.hasDefinitiveLowest && row.lowestCostScenarioId) {
        lowestIds.add(row.lowestCostScenarioId);
      }
    });

    return {
      scenarioId: scenarioId,
      scenarioName: sc.name || scenarioId,
      rows: rows,
      lowestCostChanges: lowestIds.size > 1,
    };
  }

  function breakEvenResale(state, purchaseScenarioId, referenceScenarioId) {
    if (purchaseScenarioId === referenceScenarioId) return { error: "same_scenario", message: "Choose a different reference scenario." };
    var scenarios = state.scenarios || [];
    var purchase = scenarios.find(function (s) {
      return s.id === purchaseScenarioId;
    });
    var reference = scenarios.find(function (s) {
      return s.id === referenceScenarioId;
    });
    if (!purchase || !reference) return { error: "scenario_not_found" };
    if (purchase.transactionType === "lease") return { error: "purchase_required" };

    var refResult = computeScenario(reference, state.global || {});
    if (!refResult.valid || !Number.isFinite(refResult.totalNetOwnershipCost)) {
      return { error: "reference_incomplete", blocking: refResult.blocking };
    }
    var atZero = computeScenario(Object.assign({}, purchase, { resaleValue: 0 }), state.global || {});
    if (!atZero.valid) return { error: "purchase_incomplete", blocking: atZero.blocking };
    var targetCost = sumCashFlows(refResult.cashFlows);
    var resaleNeeded = roundMoney(sumCashFlows(atZero.cashFlows) - targetCost);
    if (!Number.isFinite(resaleNeeded) || resaleNeeded > MAX_INPUT) {
      return { error: "resale_out_of_range", message: "The break-even resale is outside the supported input range." };
    }
    return {
      purchaseScenarioId: purchaseScenarioId,
      referenceScenarioId: referenceScenarioId,
      referenceNetOwnershipCost: roundMoney(targetCost),
      breakEvenResaleValue: resaleNeeded,
      negativeThreshold: resaleNeeded < 0,
      negativeThresholdMessage:
        resaleNeeded < 0
          ? "No positive resale value achieves the reference cost — purchase net cost at zero resale is already below the reference."
          : null,
    };
  }

  function generateScenarioId(existing) {
    var ids = new Set((existing || []).map(function (s) { return s.id; }));
    var n = 1;
    while (ids.has("scenario_" + n)) n += 1;
    return "scenario_" + n;
  }

  function defaultScenario(index) {
    return {
      id: "scenario_" + (index + 1),
      name: "Scenario " + (index + 1),
      vehicleYear: "",
      make: "",
      model: "",
      trim: "",
      condition: "new",
      transactionType: index === 1 ? "lease" : "finance",
      entryMode: "quick",
      purchasePrice: index === 0 ? 30000 : "",
      negotiatedPrice: "",
      manufacturerIncentives: "",
      dealershipDiscounts: "",
      additionalFees: "",
      accessories: "",
      taxRatePct: "",
      taxAmountManual: "",
      taxesIncludedInQuotes: true,
      tradeInAllowance: "",
      tradeInDebt: "",
      cashDown: "",
      cashDueUpfront: "",
      purchaseSigningFees: "",
      financingRatePct: index === 0 ? 0 : "",
      contractTermMonths: index === 0 ? 60 : 36,
      paymentFrequency: "monthly",
      quotedPayment: index === 0 ? 500 : index === 1 ? 400 : "",
      manualRemainingBalance: "",
      manualBalanceFingerprint: "",
      resaleValue: index === 0 ? 18000 : "",
      resaleHorizonMonths: index === 0 ? 36 : "",
      leaseUpfrontNonRefundable: index === 1 ? 1000 : "",
      leaseRefundableDeposits: "",
      firstPaymentIncludedInUpfront: false,
      leaseReturnCharges: "",
      leaseNegativeEquityMode: "",
      operatingOverrides: {},
    };
  }

  function defaultState() {
    var scenarios = [];
    for (var i = 0; i < DEFAULT_SCENARIO_COUNT; i += 1) {
      scenarios.push(defaultScenario(i));
    }
    return {
      global: {
        comparisonHorizonMonths: 36,
        comparisonHorizonUnit: "months",
        annualDrivingDistance: "",
        fuelConsumptionLPer100Km: "",
        fuelPricePerLitre: "",
        annualInsurance: "",
        annualMaintenance: "",
        annualOtherOperating: "",
        discountRateAnnual: 0,
        depreciationSensitivityPct: 15,
        sensitivityScenarioId: "scenario_1",
      },
      scenarios: scenarios,
    };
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
    base.global.comparisonHorizonUnit = choice(base.global.comparisonHorizonUnit, ["months", "years"], "months");
    var scenarios = Array.isArray(raw.scenarios) ? raw.scenarios.filter(record).slice(0, MAX_SCENARIOS) : [];
    if (scenarios.length) {
      var reserved = new Set(scenarios.map(function (s) { return s.id; }));
      var used = new Set();
      base.scenarios = scenarios.map(function (sc, i) {
        var d = defaultScenario(2); // normalize saved scenarios without inventing default quote inputs
        d.contractTermMonths = "";
        Object.keys(d).forEach(function (k) {
          if (Object.hasOwn(sc, k) && scalar(sc[k])) d[k] = sc[k];
        });
        d.name = typeof sc.name === "string" && sc.name.trim() ? sc.name : "Scenario " + (i + 1);
        d.transactionType = choice(sc.transactionType, ["cash", "finance", "lease"], "finance");
        d.entryMode = choice(sc.entryMode, ["quick", "detailed"], "quick");
        d.condition = choice(sc.condition, ["new", "used"], "new");
        d.paymentFrequency = choice(sc.paymentFrequency, ["weekly", "biweekly", "semi_monthly", "monthly"], "monthly");
        d.taxesIncludedInQuotes = typeof sc.taxesIncludedInQuotes === "boolean" ? sc.taxesIncludedInQuotes : null;
        d.firstPaymentIncludedInUpfront = sc.firstPaymentIncludedInUpfront === true;
        d.leaseNegativeEquityMode = choice(sc.leaseNegativeEquityMode, ["paid_at_signing", "in_quote"], "");
        if (!Object.hasOwn(sc, "resaleHorizonMonths") && !isBlank(d.resaleValue)) {
          d.resaleHorizonMonths = base.global.comparisonHorizonMonths;
        }
        d.operatingOverrides = {};
        if (record(sc.operatingOverrides)) {
          ["annualInsurance", "annualMaintenance", "annualOtherOperating", "annualFuel"].forEach(function (k) {
            var value = sc.operatingOverrides[k];
            if (value != null) d.operatingOverrides[k] = scalar(value) ? value : "invalid";
          });
        }
        if (typeof sc.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(sc.id) && !used.has(sc.id)) {
          d.id = sc.id;
        } else {
          var n = 1;
          while (reserved.has("scenario_" + n) || used.has("scenario_" + n)) n += 1;
          d.id = "scenario_" + n;
        }
        used.add(d.id);
        return d;
      });
    }
    if (!base.scenarios.some(function (s) { return s.id === base.global.sensitivityScenarioId && s.transactionType !== "lease"; })) {
      base.global.sensitivityScenarioId = "";
    }
    return base;
  }

  g.VehicleOwnershipEngine = {
    MAX_SCENARIOS: MAX_SCENARIOS,
    DEFAULT_SCENARIO_COUNT: DEFAULT_SCENARIO_COUNT,
    parseOptionalNumber: parseOptionalNumber,
    isBlank: isBlank,
    paymentsPerYear: paymentsPerYearCount,
    paymentMonthIndex: paymentMonthIndex,
    averageMonthlyEquivalent: averageMonthlyEquivalent,
    annualPaymentEquivalent: annualPaymentEquivalent,
    tradeInEquity: tradeInEquity,
    computePeriodicPayment: computePeriodicPayment,
    amortizeWithinHorizon: amortizeWithinHorizon,
    buildLoanLedger: buildLoanLedger,
    buildAcquisitionLedger: function (sc, blocking) {
      return buildAcquisitionLedger(sc, blocking || []);
    },
    resolveTax: resolveTax,
    npvOfCashFlows: npvOfCashFlows,
    sumCashFlows: sumCashFlows,
    totalOperatingCost: totalOperatingCost,
    manualBalanceFingerprint: manualBalanceFingerprint,
    computeScenario: computeScenario,
    compareScenarios: compareScenarios,
    depreciationSensitivity: depreciationSensitivity,
    breakEvenResale: breakEvenResale,
    defaultScenario: defaultScenario,
    defaultState: defaultState,
    normalizeLoadedState: normalizeLoadedState,
    generateScenarioId: generateScenarioId,
  };
})(typeof globalThis !== "undefined" ? globalThis : window);