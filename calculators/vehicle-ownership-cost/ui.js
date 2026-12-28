(function () {
  "use strict";

  var STORAGE_KEY = "tlm_vehicle_ownership_cost_v1";
  var VOE = window.VehicleOwnershipEngine;

  function $(id) {
    return document.getElementById(id);
  }

  function num(x) {
    var p = VOE.parseOptionalNumber(x);
    return p.provided && !p.invalid ? p.value : null;
  }

  function escapeAttr(value) {
    return String(value ?? "").replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function fmtMoney(n) {
    if (!Number.isFinite(n)) return "—";
    return n.toLocaleString("en-CA", {
      style: "currency",
      currency: "CAD",
      maximumFractionDigits: 0,
    });
  }

  function fmtMoneyCents(n) {
    if (!Number.isFinite(n)) return "—";
    return n.toLocaleString("en-CA", {
      style: "currency",
      currency: "CAD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  var state = VOE.defaultState();
  var activeScenarioIndex = 0;

  function readTaxIncluded(sel) {
    if (sel === "included") return true;
    if (sel === "excluded") return false;
    return null;
  }

  function taxIncludedSelect(val) {
    if (val === true) return "included";
    if (val === false) return "excluded";
    return "unknown";
  }

  function rawVal(id) {
    var el = $(id);
    if (!el) return "";
    return el.value;
  }

  function scenarioFromForm(index) {
    var prefix = "sc_" + index + "_";
    var quickEl = $("sc_" + index + "_mode_quick");
    var entryMode = quickEl && quickEl.checked ? "quick" : "detailed";
    var manualBal = rawVal(prefix + "manual_balance");
    var prev = state.scenarios[index];
    var resale = rawVal(prefix + "resale");
    var next = {
      id: prev.id,
      name: $(prefix + "name").value || "Scenario " + (index + 1),
      vehicleYear: rawVal(prefix + "year"),
      make: rawVal(prefix + "make"),
      model: rawVal(prefix + "model"),
      trim: rawVal(prefix + "trim"),
      condition: $(prefix + "condition").value,
      transactionType: $(prefix + "type").value,
      entryMode: entryMode,
      purchasePrice: rawVal(prefix + "purchase_price"),
      negotiatedPrice: rawVal(prefix + "negotiated_price"),
      manufacturerIncentives: rawVal(prefix + "incentives"),
      dealershipDiscounts: rawVal(prefix + "discounts"),
      additionalFees: rawVal(prefix + "fees"),
      accessories: rawVal(prefix + "accessories"),
      taxRatePct: rawVal(prefix + "tax_rate"),
      taxAmountManual: rawVal(prefix + "tax_manual"),
      taxesIncludedInQuotes: readTaxIncluded($(prefix + "tax_included").value),
      tradeInAllowance: rawVal(prefix + "trade_allowance"),
      tradeInDebt: rawVal(prefix + "trade_debt"),
      cashDown: rawVal(prefix + "cash_down"),
      cashDueUpfront: rawVal(prefix + "cash_upfront"),
      purchaseSigningFees: rawVal(prefix + "purchase_signing_fees"),
      financingRatePct: rawVal(prefix + "finance_rate"),
      contractTermMonths: rawVal(prefix + "term_months"),
      paymentFrequency: $(prefix + "frequency").value,
      quotedPayment: rawVal(prefix + "payment"),
      manualRemainingBalance: manualBal,
      manualBalanceFingerprint: VOE.isBlank(manualBal) ? "" : prev.manualBalanceFingerprint,
      resaleValue: resale,
      resaleHorizonMonths: resale === String(prev.resaleValue ?? "") ? prev.resaleHorizonMonths : state.global.comparisonHorizonMonths,
      leaseUpfrontNonRefundable: rawVal(prefix + "lease_upfront"),
      leaseRefundableDeposits: rawVal(prefix + "lease_deposit"),
      firstPaymentIncludedInUpfront: $(prefix + "first_in_upfront").checked,
      leaseReturnCharges: rawVal(prefix + "lease_return"),
      leaseNegativeEquityMode: $(prefix + "lease_neg_eq").value,
      operatingOverrides: {
        annualInsurance: rawVal(prefix + "ovr_ins"),
        annualMaintenance: rawVal(prefix + "ovr_maint"),
        annualOtherOperating: rawVal(prefix + "ovr_other"),
        annualFuel: rawVal(prefix + "ovr_fuel"),
      },
    };
    return next;
  }

  function readGlobal() {
    var horizonRaw = rawVal("comparison_horizon");
    var horizonVal = num(horizonRaw);
    var horizonUnit = $("comparison_horizon_unit").value;
    var months = horizonUnit === "years" && horizonVal !== null ? horizonVal * 12 : horizonRaw;
    if (typeof months === "number" && Math.abs(months - Math.round(months)) < 1e-10) months = Math.round(months);
    return {
      comparisonHorizonMonths: months,
      comparisonHorizonUnit: horizonUnit,
      annualDrivingDistance: rawVal("annual_km"),
      fuelConsumptionLPer100Km: rawVal("fuel_l100"),
      fuelPricePerLitre: rawVal("fuel_price"),
      annualInsurance: rawVal("annual_insurance"),
      annualMaintenance: rawVal("annual_maintenance"),
      annualOtherOperating: rawVal("annual_other"),
      discountRateAnnual: rawVal("discount_rate"),
      depreciationSensitivityPct: rawVal("depr_sensitivity_pct"),
      sensitivityScenarioId: state.global.sensitivityScenarioId,
    };
  }

  function syncStateFromForm() {
    state.global = readGlobal();
    for (var i = 0; i < state.scenarios.length; i += 1) {
      if ($("sc_" + i + "_name")) {
        state.scenarios[i] = scenarioFromForm(i);
      }
    }
  }

  function saveState() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      $("save_status").textContent = "Saved in this browser.";
    } catch (e) {
      $("save_status").textContent = "Could not save locally.";
    }
  }

  function loadState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        state = VOE.normalizeLoadedState(parsed);
      }
    } catch (e) {
      state = VOE.defaultState();
    }
  }

  function renderScenarioTabs() {
    var bar = $("scenario_tabs");
    bar.innerHTML = "";
    state.scenarios.forEach(function (sc, idx) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "scenario-tab" + (idx === activeScenarioIndex ? " active" : "");
      btn.textContent = sc.name || "Scenario " + (idx + 1);
      btn.dataset.index = String(idx);
      btn.addEventListener("click", function () {
        activeScenarioIndex = idx;
        renderScenarioPanels();
        renderScenarioTabs();
      });
      bar.appendChild(btn);
    });
    $("add_scenario_btn").disabled = state.scenarios.length >= VOE.MAX_SCENARIOS;
    $("duplicate_scenario_btn").disabled = state.scenarios.length >= VOE.MAX_SCENARIOS;
    $("delete_scenario_btn").disabled = state.scenarios.length <= 1;
  }

  function fieldHtml(i, sc) {
    var p = "sc_" + i + "_";
    var quickChecked = sc.entryMode !== "detailed" ? "checked" : "";
    var detChecked = sc.entryMode === "detailed" ? "checked" : "";
    return (
      '<div class="panel scenario-panel" data-scenario-index="' +
      i +
      '"' +
      (i !== activeScenarioIndex ? ' style="display:none"' : "") +
      ">" +
      '<h2 class="section-title">Scenario inputs</h2>' +
      '<div class="field-grid">' +
      '<div class="field"><label for="' +
      p +
      'name">Scenario name</label><input id="' +
      p +
      'name" type="text" value="' +
      escapeAttr(sc.name) +
      '" /></div>' +
      '<div class="field"><label for="' +
      p +
      'type">Purchase type</label><select data-acquisition-type id="' +
      p +
      'type">' +
      '<option value="cash"' +
      (sc.transactionType === "cash" ? " selected" : "") +
      ">Cash purchase</option>" +
      '<option value="finance"' +
      (sc.transactionType === "finance" ? " selected" : "") +
      ">Financed purchase</option>" +
      '<option value="lease"' +
      (sc.transactionType === "lease" ? " selected" : "") +
      ">Lease</option>" +
      "</select></div>" +
      '<div class="field"><label for="' +
      p +
      'condition">New or used</label><select id="' +
      p +
      'condition"><option value="new"' +
      (sc.condition === "new" ? " selected" : "") +
      '>New</option><option value="used"' +
      (sc.condition === "used" ? " selected" : "") +
      ">Used</option></select></div>" +
      "</div>" +
      '<div class="toggle-row">' +
      '<label><input type="radio" name="sc_' +
      i +
      '_mode" id="sc_' +
      i +
      '_mode_quick" ' +
      quickChecked +
      " /> Quick quote entry</label>" +
      '<label><input type="radio" name="sc_' +
      i +
      '_mode" id="sc_' +
      i +
      '_mode_detailed" ' +
      detChecked +
      " /> Detailed entry</label>" +
      "</div>" +
      '<h3 class="section-title">Vehicle (optional)</h3>' +
      '<div class="field-grid">' +
      fieldInput(p + "year", "Year", sc.vehicleYear) +
      fieldInput(p + "make", "Make", sc.make) +
      fieldInput(p + "model", "Model", sc.model) +
      fieldInput(p + "trim", "Trim", sc.trim) +
      "</div>" +
      '<h3 class="section-title">Quote details (all modes)</h3>' +
      '<p class="field-hint">Signing total is out-of-pocket cash after trade, including tax. It must match, not add to, the breakdown. Lease signing charges are already tax-inclusive. For financing, enter the payment for the full tax-inclusive loan.</p>' +
      '<div class="field-grid">' +
      fieldNumber(p + "payment", "Quoted payment", sc.quotedPayment) +
      fieldSelectFreq(p + "frequency", sc.paymentFrequency) +
      fieldNumber(p + "term_months", "Contract term (months)", sc.contractTermMonths) +
      fieldNumber(p + "cash_upfront", "Cash due at signing (quote total, if entered)", sc.cashDueUpfront) +
      fieldNumber(p + "trade_allowance", "Trade-in allowance", sc.tradeInAllowance) +
      fieldNumber(p + "trade_debt", "Outstanding trade-in debt", sc.tradeInDebt) +
      fieldTaxIncluded(p + "tax_included", sc.taxesIncludedInQuotes, sc.transactionType) +
      fieldNumber(p + "tax_rate", "Effective tax rate (%)", sc.taxRatePct) +
      fieldNumber(p + "tax_manual", sc.transactionType === "lease" ? "Manual tax per lease payment (0 is valid)" : "Manual total purchase tax (0 is valid)", sc.taxAmountManual) +
      fieldNumber(p + "resale", "Estimated resale (purchase only)", sc.resaleValue) +
      fieldNumber(p + "manual_balance", "Verified loan balance at horizon", sc.manualRemainingBalance) +
      '<div class="field finance-only"><button type="button" class="btn-secondary confirm-balance">Confirm balance and payment schedule</button><p class="field-hint balance-status" aria-live="polite"></p></div>' +
      fieldNumber(p + "cash_down", "Cash down (reduces amount financed)", sc.cashDown) +
      fieldNumber(p + "purchase_signing_fees", "Separate purchase signing fees (not in vehicle price)", sc.purchaseSigningFees) +
      fieldNumber(p + "finance_rate", "Financing rate (%) — use 0 for zero interest", sc.financingRatePct) +
      "</div>" +
      '<div class="quick-block" id="' +
      p +
      'quick">' +
      '<h3 class="section-title">Quick price</h3>' +
      '<div class="field-grid">' +
      fieldNumber(p + "purchase_price", "Vehicle price / cap cost", sc.purchasePrice) +
      "</div></div>" +
      '<div class="detailed-block hidden" id="' +
      p +
      'detailed">' +
      '<h3 class="section-title">Detailed price build</h3>' +
      '<div class="field-grid">' +
      fieldNumber(p + "negotiated_price", "Negotiated vehicle price", sc.negotiatedPrice) +
      fieldNumber(p + "incentives", "Manufacturer incentives", sc.manufacturerIncentives) +
      fieldNumber(p + "discounts", "Dealership discounts", sc.dealershipDiscounts) +
      fieldNumber(p + "fees", "Fees & doc charges", sc.additionalFees) +
      fieldNumber(p + "accessories", "Accessories", sc.accessories) +
      "</div></div>" +
      '<div class="lease-block">' +
      '<h3 class="section-title">Lease-specific (quoted payments only in V1)</h3>' +
      '<p class="field-hint">Use the dealer quote after trade. The vehicle price or cap cost is shown for reference only. Enter signing fees separately from any first payment and legacy debt payoff. If the total has an unexplained remainder, specify the refundable deposit (enter 0 if none).</p>' +
      '<div class="field-grid">' +
      fieldNumber(p + "lease_upfront", "Non-refundable due at signing (excl. regular payments)", sc.leaseUpfrontNonRefundable) +
      '<div class="field"><label for="' +
      p +
      'lease_neg_eq">Negative trade equity on lease</label><select id="' +
      p +
      'lease_neg_eq"><option value="">Unresolved</option><option value="paid_at_signing">Paid at signing</option><option value="in_quote">Rolled into quoted payments</option></select></div>' +
      '<div class="field"><label><input id="' +
      p +
      'first_in_upfront" type="checkbox"' +
      (sc.firstPaymentIncludedInUpfront ? " checked" : "") +
      " /> First regular payment included in signing cash</label></div>" +
      fieldNumber(p + "lease_deposit", "Refundable security deposit", sc.leaseRefundableDeposits) +
      fieldNumber(p + "lease_return", "Estimated return charges", sc.leaseReturnCharges) +
      "</div></div>" +
      '<details class="voc-details"><summary>Operating expense overrides (optional)</summary>' +
      '<div class="field-grid">' +
      fieldInput(p + "ovr_ins", "Annual insurance override", sc.operatingOverrides.annualInsurance) +
      fieldInput(p + "ovr_maint", "Annual maintenance override", sc.operatingOverrides.annualMaintenance) +
      fieldInput(p + "ovr_other", "Other annual operating override", sc.operatingOverrides.annualOtherOperating) +
      fieldInput(p + "ovr_fuel", "Annual fuel override", sc.operatingOverrides.annualFuel) +
      "</div></details>" +
      "</div>"
    );
  }

  function fieldInput(id, label, val) {
    return (
      '<div class="field"><label for="' +
      id +
      '">' +
      label +
      '</label><input id="' +
      id +
      '" type="text" value="' +
      escapeAttr(val) +
      '" /></div>'
    );
  }

  function fieldNumber(id, label, val) {
    return (
      '<div class="field"><label for="' +
      id +
      '">' +
      label +
      '</label><input id="' +
      id +
      '" type="text" inputmode="decimal" value="' +
      escapeAttr(val) +
      '" /></div>'
    );
  }

  function fieldSelectFreq(id, val) {
    var v = val || "monthly";
    return (
      '<div class="field"><label for="' +
      id +
      '">Payment frequency</label><select id="' +
      id +
      '">' +
      '<option value="monthly"' +
      (v === "monthly" ? " selected" : "") +
      ">Monthly</option>" +
      '<option value="biweekly"' +
      (v === "biweekly" ? " selected" : "") +
      ">Biweekly (26/yr)</option>" +
      '<option value="semi_monthly"' +
      (v === "semi_monthly" ? " selected" : "") +
      ">Semi-monthly (24/yr)</option>" +
      '<option value="weekly"' +
      (v === "weekly" ? " selected" : "") +
      ">Weekly</option>" +
      "</select></div>"
    );
  }

  function taxInclusionLabel(type) {
    return type === "lease" ? "Taxes in quoted periodic lease payment?" : "Taxes in entered purchase price?";
  }

  function fieldTaxIncluded(id, val, type) {
    var v = taxIncludedSelect(val);
    return (
      '<div class="field"><label for="' +
      id +
      '">' + taxInclusionLabel(type) + '</label><select id="' +
      id + '" aria-describedby="' + id + '_note' +
      '">' +
      '<option value="included"' +
      (v === "included" ? " selected" : "") +
      ">Included</option>" +
      '<option value="excluded"' +
      (v === "excluded" ? " selected" : "") +
      ">Excluded (add tax)</option>" +
      '<option value="unknown"' +
      (v === "unknown" ? " selected" : "") +
      ">Unknown</option>" +
      '</select><p class="field-hint tax-inclusion-note" id="' + id + '_note" aria-live="polite"></p></div>'
    );
  }

  function renderScenarioPanels() {
    var root = $("scenario_panels");
    root.innerHTML = state.scenarios
      .map(function (sc, i) {
        return fieldHtml(i, sc);
      })
      .join("");
    state.scenarios.forEach(function (sc, i) {
      $("sc_" + i + "_lease_neg_eq").value = sc.leaseNegativeEquityMode;
    });
    bindScenarioInputs();
    updateModeVisibility();
  }

  function updateModeVisibility() {
    state.scenarios.forEach(function (_, i) {
      var quick = $("sc_" + i + "_mode_quick").checked;
      $("sc_" + i + "_quick").classList.toggle("hidden", !quick);
      $("sc_" + i + "_detailed").classList.toggle("hidden", quick);
      var type = $("sc_" + i + "_type").value;
      var panel = document.querySelector('.scenario-panel[data-scenario-index="' + i + '"]');
      if (!panel) return;
      panel.querySelector(".lease-block").classList.toggle("hidden", type !== "lease");
      ["cash_down", "purchase_signing_fees", "resale"].forEach(function (key) {
        $("sc_" + i + "_" + key).parentElement.classList.toggle("hidden", type === "lease");
      });
      ["finance_rate", "manual_balance"].forEach(function (key) {
        $("sc_" + i + "_" + key).parentElement.classList.toggle("hidden", type !== "finance");
      });
      ["payment", "frequency", "term_months"].forEach(function (key) {
        $("sc_" + i + "_" + key).parentElement.classList.toggle("hidden", type === "cash");
      });
      var confirm = panel.querySelector(".confirm-balance");
      panel.querySelector(".finance-only").classList.toggle("hidden", type !== "finance");
      var sc = state.scenarios[i];
      var balance = num(sc.manualRemainingBalance);
      var fingerprint = type === "finance" && balance !== null && balance >= 0
        ? VOE.manualBalanceFingerprint(sc, state.global) : "";
      confirm.disabled = !fingerprint;
      panel.querySelector(".balance-status").textContent = fingerprint && fingerprint === sc.manualBalanceFingerprint
        ? "Confirmed for these quote inputs and horizon." : "Confirm only if the balance and payment schedule match this horizon and quote.";
      panel.querySelector('label[for="sc_' + i + '_tax_manual"]').textContent = type === "lease"
        ? "Manual tax per lease payment (overrides rate; 0 is valid)" : "Manual total purchase tax (overrides rate; 0 is valid)";
      panel.querySelector('label[for="sc_' + i + '_tax_included"]').textContent = taxInclusionLabel(type);
      panel.querySelector(".tax-inclusion-note").textContent = sc.taxesIncludedInQuotes === null
        ? "Confirm whether the quote includes tax. When switching between purchase and lease, reconfirm because manual tax changes between a purchase total and an amount per payment."
        : "";
    });
  }

  function bindScenarioInputs() {
    state.scenarios.forEach(function (_, i) {
      var prefix = "sc_" + i + "_";
      $(prefix + "type").addEventListener("change", function () {
        if ((this.value === "lease") !== (state.scenarios[i].transactionType === "lease")) {
          $(prefix + "tax_manual").value = "";
          $(prefix + "tax_included").value = "unknown";
        }
        onChange();
      });
    });
    var nodes = $("scenario_panels").querySelectorAll("input, select:not([data-acquisition-type])");
    nodes.forEach(function (el) {
      el.addEventListener(el.tagName === "SELECT" || el.type === "checkbox" || el.type === "radio" ? "change" : "input", onChange);
    });
    $("scenario_panels").querySelectorAll(".confirm-balance").forEach(function (button, i) {
      button.addEventListener("click", function () {
        syncStateFromForm();
        state.scenarios[i].manualBalanceFingerprint = VOE.manualBalanceFingerprint(state.scenarios[i], state.global);
        onChange();
      });
    });
  }

  function onChange() {
    recalc();
    saveState();
  }

  function recalc() {
    syncStateFromForm();
    updateModeVisibility();
    $("scenario_tabs").querySelectorAll(".scenario-tab").forEach(function (tab, i) {
      tab.textContent = state.scenarios[i].name;
    });
    var compared = VOE.compareScenarios(state);
    refreshSensitivityScenarioSelect();
    renderWarnings(compared);
    renderTradeInNotice();
    renderComparisonTable(compared);
    renderCharts(compared);
    renderBreakEven(compared);
    renderSensitivity(compared);
  }

  function renderWarnings(compared) {
    var blockEl = $("blocking_messages");
    var warnEl = $("warning_messages");
    var blocks = [];
    var warns = [];
    compared.results.forEach(function (r) {
      var name = state.scenarios.find(function (s) {
        return s.id === r.scenarioId;
      });
      var label = name ? name.name : r.scenarioId;
      (r.blocking || []).forEach(function (b) {
        blocks.push(label + ": " + b.message);
      });
      (r.warnings || []).forEach(function (w) {
        warns.push(label + ": " + w.message);
      });
    });
    function fillList(el, title, items, listClass) {
      el.textContent = "";
      if (!items.length) {
        el.classList.add("hidden");
        return;
      }
      el.classList.remove("hidden");
      var strong = document.createElement("strong");
      strong.textContent = title;
      el.appendChild(strong);
      var ul = document.createElement("ul");
      ul.className = listClass;
      items.forEach(function (m) {
        var li = document.createElement("li");
        li.textContent = m;
        ul.appendChild(li);
      });
      el.appendChild(ul);
    }
    fillList(blockEl, "Complete ownership comparison unavailable", blocks, "blocking-list");
    fillList(warnEl, "Notes", warns, "warning-list");
    if (!compared.hasDefinitiveLowest && compared.results.length > 1) {
      var extra = document.createElement("p");
      extra.className = "field-hint";
      extra.textContent =
        "Ranking vs lowest and lowest-cost highlighting apply only when every scenario is complete (nominal basis).";
      blockEl.classList.remove("hidden");
      blockEl.appendChild(extra);
    }
  }

  function renderTradeInNotice() {
    function differs(key) {
      var cents = new Set();
      state.scenarios.forEach(function (sc) {
        var amount = VOE.isBlank(sc[key]) ? 0 : num(sc[key]);
        if (amount !== null && amount >= 0) cents.add(Math.round(amount * 100));
      });
      return cents.size > 1;
    }

    var allowance = differs("tradeInAllowance");
    var debt = differs("tradeInDebt");
    var notice = $("trade_in_notice");
    var differences = allowance && debt ? "dealer trade-in allowances and existing vehicle debts"
      : allowance ? "dealer trade-in allowances" : "existing vehicle debts";
    notice.textContent = allowance || debt
      ? "These scenarios use different " + differences + ". Ownership costs include those differences and may reflect different starting financial positions. " +
        (debt ? "Check that the differences in existing debt are intentional." : "Review the dealer trade-in allowances before comparing.")
      : "";
    notice.classList.toggle("hidden", !notice.textContent);
  }

  var METRIC_ROWS = [
    { key: "vehiclePrice", label: "Vehicle price / cap cost", money: true },
    { key: "initialCashExpenditure", label: "Initial cash expenditure", money: true },
    { key: "initialEconomicOutlay", label: "Initial economic outlay", money: true },
    { key: "positiveTradeEquity", label: "Trade equity contributed (noncash)", money: true },
    { key: "negativeTradeEquity", label: "Legacy trade debt shortfall (already counted)", money: true },
    { key: "amountFinanced", label: "Amount financed", money: true },
    { key: "contractualPayment", label: "Contractual payment", money: true },
    { key: "averageMonthlyEquivalentPayment", label: "Avg. monthly equivalent payment", money: true },
    { key: "totalPaymentsInHorizon", label: "Total payments in period (incl. any first payment at signing)", money: true },
    { key: "totalFinancingInterest", label: "Total financing interest in period", money: true },
    { key: "remainingLoanBalance", label: "Remaining loan balance at horizon", money: true },
    { key: "estimatedResaleValue", label: "Estimated resale value", money: true },
    { key: "endingNetVehicleEquity", label: "Ending net vehicle equity", money: true },
    { key: "totalOperatingExpenses", label: "Total operating expenses", money: true },
    { key: "totalNetOwnershipCost", label: "Total net ownership cost", money: true },
    { key: "effectiveMonthlyOwnershipCost", label: "Effective monthly ownership cost", money: true },
    { key: "discountedNetOwnershipCost", label: "Discounted net ownership cost", money: true },
  ];

  function renderComparisonTable(compared) {
    var table = $("comparison_table");
    table.replaceChildren();
    function cell(tr, text, scope, low) {
      var el = document.createElement(scope ? "th" : "td");
      if (scope) el.scope = scope;
      if (low) el.className = "lowest-cost";
      el.textContent = text;
      tr.appendChild(el);
    }
    var header = table.createTHead().insertRow();
    cell(header, "Metric", "col");
    compared.results.forEach(function (r, i) {
      cell(header, state.scenarios[i].name + (r.isLowestCost ? " (lowest cost)" : ""), "col", r.isLowestCost);
    });
    var body = table.createTBody();
    var freq = { monthly: "monthly", semi_monthly: "semi-monthly", biweekly: "biweekly", weekly: "weekly" };
    METRIC_ROWS.forEach(function (row) {
      if (row.key === "discountedNetOwnershipCost" && !num(state.global.discountRateAnnual)) return;
      var tr = body.insertRow();
      cell(tr, row.label, "row");
      compared.results.forEach(function (r, i) {
        var v = r[row.key];
        var sc = state.scenarios[i];
        if (row.key === "vehiclePrice" && sc.transactionType === "lease") {
          var entered = num(sc.entryMode === "detailed" ? sc.negotiatedPrice : sc.purchasePrice);
          v = entered !== null && entered >= 0 ? entered : NaN;
        }
        var txt = fmtMoney(v);
        if (["contractualPayment", "averageMonthlyEquivalentPayment", "effectiveMonthlyOwnershipCost",
          "discountedNetOwnershipCost"].includes(row.key)) {
          txt = fmtMoneyCents(v);
        }
        if (row.key === "contractualPayment" && Number.isFinite(v) && freq[r.paymentFrequency]) {
          txt += " " + freq[r.paymentFrequency];
        }
        cell(tr, txt, null, r.isLowestCost);
      });
    });

    if (compared.hasDefinitiveLowest) {
      [
        ["vs lowest (total $)", "totalDollar", fmtMoneyCents],
        ["vs lowest (effective monthly $)", "effectiveMonthlyDollar", fmtMoneyCents],
        ["vs lowest (total %)", "totalPercent", function (v) { return Number.isFinite(v) ? v + "%" : "—"; }],
      ].forEach(function (row) {
        var tr = body.insertRow();
        cell(tr, row[0], "row");
        compared.results.forEach(function (r) { cell(tr, row[2](r.vsLowest[row[1]])); });
      });
    }
  }

  function drawBarChart(canvasId, labels, values, title) {
    var canvas = $(canvasId);
    if (!canvas) return;
    var ctx = canvas.getContext("2d");
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth || 400;
    var h = 240;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var ink = getComputedStyle(document.body).color;
    ctx.fillStyle = ink;
    ctx.font = "12px system-ui,sans-serif";
    var finite = values.filter(Number.isFinite);
    if (!finite.length) {
      ctx.fillText(title + " — no valid data", 8, 40);
      return;
    }
    var minV = Math.min(0, Math.min.apply(null, finite));
    var maxV = Math.max(0, Math.max.apply(null, finite));
    if (maxV === minV) maxV = 1;
    var stride = (w - 40) / labels.length;
    var barW = Math.max(1, Math.min(60, stride - 12));
    var labelY = h - 24;
    function y(v) { return 30 + (maxV - v) / (maxV - minV) * (h - 88); }
    var zeroY = y(0);
    ctx.fillText(title, 8, 16);
    ctx.strokeStyle = ink;
    ctx.beginPath();
    ctx.moveTo(20, zeroY);
    ctx.lineTo(w - 8, zeroY);
    ctx.stroke();
    ctx.fillText("0", 8, zeroY + 4);
    labels.forEach(function (lab, i) {
      var v = values[i];
      if (!Number.isFinite(v)) return;
      var x = 24 + i * stride + (stride - barW) / 2;
      ctx.fillStyle = v < 0 ? "rgba(180,60,60,0.75)" : "rgba(40,120,80,0.75)";
      ctx.fillRect(x, Math.min(zeroY, y(v)), barW, Math.abs(zeroY - y(v)));
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.fillText(lab.substring(0, 18), x + barW / 2, labelY, stride - 4);
    });
  }

  function renderCharts(compared) {
    var labels = [];
    var costs = [];
    compared.results.forEach(function (r) {
      var sc = state.scenarios.find(function (s) {
        return s.id === r.scenarioId;
      });
      labels.push(sc ? sc.name : r.scenarioId);
      costs.push(r.valid ? r.totalNetOwnershipCost : NaN);
    });
    drawBarChart("cost_chart", labels, costs, "Total net ownership cost");
  }

  function renderSensitivity(compared) {
    var host = $("sensitivity_output");
    if (!host) return;
    function unavailable(message) {
      host.textContent = message;
      $("sensitivity_chart").hidden = true;
      var canvas = $("sensitivity_chart");
      canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
    }
    if (!compared.hasDefinitiveLowest) {
      unavailable("Complete every scenario to compare depreciation sensitivity against rankings.");
      return;
    }
    var scenarioId = $("sensitivity_scenario").value;
    var purchase = state.scenarios.find(function (s) {
      return s.id === scenarioId && s.transactionType !== "lease";
    });
    if (!purchase) {
      unavailable("Select a purchase scenario with a resale estimate.");
      return;
    }
    var band = state.global.depreciationSensitivityPct;
    var sens = VOE.depreciationSensitivity(state, purchase.id, {
      percentBand: band === "" ? undefined : band,
    });
    if (sens.error) {
      unavailable(sens.message || "Enter a sensitivity band from 0% to 100%.");
      return;
    }
    var lines = sens.rows.map(function (row) {
      return (
        row.label +
        ": resale " +
        fmtMoney(row.resaleValue) +
        " → net cost " +
        fmtMoney(row.netOwnershipCost) +
        " (lowest: " +
        (state.scenarios.find(function (s) { return s.id === row.lowestCostScenarioId; })?.name || "—") +
        ")"
      );
    });
    host.textContent = "";
    var head = document.createElement("p");
    head.textContent =
      "Varying resale for: " + (sens.scenarioName || purchase.name || purchase.id);
    host.appendChild(head);
    lines.forEach(function (line) {
      var p = document.createElement("p");
      p.textContent = line;
      host.appendChild(p);
    });
    if (sens.lowestCostChanges) {
      var p = document.createElement("p");
      var s = document.createElement("strong");
      s.textContent = "Lowest-cost scenario changes under different resale assumptions.";
      p.appendChild(s);
      host.appendChild(p);
    }

    var chartLabels = sens.rows.map(function (r) {
      return r.label;
    });
    var chartVals = sens.rows.map(function (r) {
      return r.netOwnershipCost;
    });
    $("sensitivity_chart").hidden = false;
    drawBarChart("sensitivity_chart", chartLabels, chartVals, "Net cost by resale assumption");
  }

  function renderBreakEven(compared) {
    var selA = $("be_purchase");
    var selB = $("be_reference");
    if (!selA || !selB) return;
    function fillSelect(sel, filter) {
      var cur = sel.value;
      sel.innerHTML = "";
      state.scenarios.forEach(function (s) {
        if (filter && !filter(s)) return;
        var opt = document.createElement("option");
        opt.value = s.id;
        opt.textContent = s.name;
        sel.appendChild(opt);
      });
      if (Array.from(sel.options).some(function (opt) { return opt.value === cur; })) sel.value = cur;
    }
    fillSelect(selA, function (s) {
      return s.transactionType !== "lease";
    });
    fillSelect(selB, function () {
      return true;
    });
    var out = $("be_result");
    if (!selA.value || !selB.value) {
      out.textContent = "";
      return;
    }
    var be = VOE.breakEvenResale(state, selA.value, selB.value);
    if (be.error) {
      out.textContent = "Break-even unavailable: " + (be.message || be.blocking?.[0]?.message || "Select two valid scenarios.");
      return;
    }
    if (be.negativeThreshold) {
      out.textContent = be.negativeThresholdMessage;
      return;
    }
    out.textContent =
      "Resale value needed on purchase scenario to match reference net ownership cost (" +
      fmtMoney(be.referenceNetOwnershipCost) +
      ", nominal): " +
      fmtMoney(be.breakEvenResaleValue);
  }

  function refreshSensitivityScenarioSelect() {
    var sel = $("sensitivity_scenario");
    if (!sel) return;
    var cur = state.global.sensitivityScenarioId;
    sel.replaceChildren(new Option("Select a purchase scenario", ""));
    state.scenarios.forEach(function (s) {
      if (s.transactionType === "lease") return;
      var opt = document.createElement("option");
      opt.value = s.id;
      opt.textContent = s.name || s.id;
      sel.appendChild(opt);
    });
    sel.value = Array.from(sel.options).some(function (opt) { return opt.value === cur; }) ? cur : "";
    state.global.sensitivityScenarioId = sel.value;
  }

  function bindGlobal() {
    [
      "comparison_horizon",
      "annual_km",
      "fuel_l100",
      "fuel_price",
      "annual_insurance",
      "annual_maintenance",
      "annual_other",
      "discount_rate",
      "depr_sensitivity_pct",
    ].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("input", onChange);
    });
    $("comparison_horizon_unit").addEventListener("change", function () {
      var months = num(state.global.comparisonHorizonMonths);
      if (months !== null) $("comparison_horizon").value = this.value === "years" ? months / 12 : months;
      onChange();
    });
    $("be_purchase").addEventListener("change", function () {
      syncStateFromForm();
      recalc();
    });
    $("be_reference").addEventListener("change", function () {
      syncStateFromForm();
      recalc();
    });
    var sensSel = $("sensitivity_scenario");
    if (sensSel) {
      sensSel.addEventListener("change", function () {
        state.global.sensitivityScenarioId = sensSel.value;
        onChange();
      });
    }
  }

  function applyGlobalToForm() {
    var g = state.global;
    var unit = g.comparisonHorizonUnit || "months";
    var months = num(g.comparisonHorizonMonths);
    var display = unit === "years" && months !== null ? months / 12 : g.comparisonHorizonMonths;
    $("comparison_horizon").value = display;
    $("comparison_horizon_unit").value = unit;
    $("annual_km").value = g.annualDrivingDistance != null ? g.annualDrivingDistance : "";
    $("fuel_l100").value = g.fuelConsumptionLPer100Km != null ? g.fuelConsumptionLPer100Km : "";
    $("fuel_price").value = g.fuelPricePerLitre != null ? g.fuelPricePerLitre : "";
    $("annual_insurance").value = g.annualInsurance != null ? g.annualInsurance : "";
    $("annual_maintenance").value = g.annualMaintenance != null ? g.annualMaintenance : "";
    $("annual_other").value = g.annualOtherOperating != null ? g.annualOtherOperating : "";
    $("discount_rate").value = g.discountRateAnnual != null ? g.discountRateAnnual : 0;
    $("depr_sensitivity_pct").value = g.depreciationSensitivityPct != null ? g.depreciationSensitivityPct : 15;
  }

  function initActions() {
    $("add_scenario_btn").addEventListener("click", function () {
      if (state.scenarios.length >= VOE.MAX_SCENARIOS) return;
      var sc = VOE.defaultScenario(state.scenarios.length);
      sc.id = VOE.generateScenarioId(state.scenarios);
      sc.name = "Scenario " + (state.scenarios.length + 1);
      state.scenarios.push(sc);
      activeScenarioIndex = state.scenarios.length - 1;
      renderScenarioPanels();
      renderScenarioTabs();
      recalc();
      saveState();
    });
    $("duplicate_scenario_btn").addEventListener("click", function () {
      if (state.scenarios.length >= VOE.MAX_SCENARIOS) return;
      syncStateFromForm();
      var copy = JSON.parse(JSON.stringify(state.scenarios[activeScenarioIndex]));
      copy.id = VOE.generateScenarioId(state.scenarios);
      copy.name = copy.name + " (copy)";
      state.scenarios.push(copy);
      activeScenarioIndex = state.scenarios.length - 1;
      renderScenarioPanels();
      renderScenarioTabs();
      recalc();
      saveState();
    });
    $("delete_scenario_btn").addEventListener("click", function () {
      if (state.scenarios.length <= 1) return;
      state.scenarios.splice(activeScenarioIndex, 1);
      activeScenarioIndex = Math.max(0, activeScenarioIndex - 1);
      renderScenarioPanels();
      renderScenarioTabs();
      recalc();
      saveState();
    });
    $("reset_btn").addEventListener("click", function () {
      if (!window.confirm("Reset all scenarios and settings?")) return;
      state = VOE.defaultState();
      try { window.localStorage.removeItem(STORAGE_KEY); } catch (e) { /* storage may be unavailable */ }
      activeScenarioIndex = 0;
      applyGlobalToForm();
      renderScenarioPanels();
      renderScenarioTabs();
      $("be_purchase").selectedIndex = -1;
      $("be_reference").selectedIndex = -1;
      recalc();
      $("be_reference").selectedIndex = 1;
      renderBreakEven();
      $("save_status").textContent = "Reset to defaults.";
    });
  }

  function init() {
    if (!VOE) return;
    loadState();
    applyGlobalToForm();
    renderScenarioPanels();
    renderScenarioTabs();
    bindGlobal();
    initActions();
    recalc();
    if ($("be_reference").options.length > 1) {
      $("be_reference").selectedIndex = 1;
      renderBreakEven();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();