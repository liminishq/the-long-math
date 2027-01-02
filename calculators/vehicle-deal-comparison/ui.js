(function () {
  "use strict";

  var STORAGE_KEY = "tlm_vehicle_deal_comparison_v2";
  var VDE = window.VehicleDealEngine;

  function $(id) {
    return document.getElementById(id);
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

  var state = VDE.defaultState();

  function rawVal(id) {
    var el = $(id);
    return el ? el.value : "";
  }

  function offerFromForm(index) {
    var p = "of_" + index + "_";
    var prev = state.offers[index];
    return {
      id: prev.id,
      name: $(p + "name").value || "Option " + (index + 1),
      transactionType: $(p + "type").value,
      priceTaxIncluded: rawVal(p + "price"),
      cashDown: rawVal(p + "cash_down"),
      signingFees: rawVal(p + "signing_fees"),
      financingRatePct: rawVal(p + "finance_rate"),
      contractTermMonths: rawVal(p + "term_months"),
      paymentFrequency: $(p + "frequency").value,
      quotedPayment: rawVal(p + "payment"),
      firstPaymentIncludedInUpfront: $(p + "first_in_upfront").checked,
      leaseRefundableDeposits: rawVal(p + "lease_deposit"),
      leaseReturnCharges: rawVal(p + "lease_return"),
      leaseBuyout: rawVal(p + "lease_buyout"),
      leaseEndChoice: $(p + "lease_end").value,
      leaseNegativeEquityMode: $(p + "lease_neg_eq").value,
    };
  }

  function readGlobal() {
    return {
      vehicleName: rawVal("vehicle_name"),
      opportunityCostRateAnnual: rawVal("opportunity_rate"),
      tradeInAllowance: rawVal("trade_allowance"),
      tradeInDebt: rawVal("trade_debt"),
    };
  }

  function syncStateFromForm() {
    state.global = readGlobal();
    for (var i = 0; i < state.offers.length; i += 1) {
      if ($("of_" + i + "_name")) state.offers[i] = offerFromForm(i);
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
      if (raw) state = VDE.normalizeLoadedState(JSON.parse(raw));
    } catch (e) {
      state = VDE.defaultState();
    }
    var defaultCount = VDE.DEFAULT_OFFER_COUNT || 3;
    while (state.offers.length > defaultCount) {
      var extra = state.offers[state.offers.length - 1];
      var unused = VDE.isBlank(extra.priceTaxIncluded) &&
        VDE.isBlank(extra.quotedPayment) &&
        VDE.isBlank(extra.cashDown) &&
        VDE.isBlank(extra.contractTermMonths);
      if (!unused) break;
      state.offers.pop();
    }
  }

  function updateAddButton() {
    var n = state.offers.length;
    $("add_offer_btn").disabled = n >= VDE.MAX_OFFERS;
    $("offers_row_extra").classList.toggle("hidden", n <= 3);
    var hint = document.querySelector(".add-offer-hint");
    if (hint) hint.classList.toggle("hidden", n >= VDE.MAX_OFFERS);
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
      '<option value="monthly"' + (v === "monthly" ? " selected" : "") + ">Monthly</option>" +
      '<option value="biweekly"' + (v === "biweekly" ? " selected" : "") + ">Biweekly (26/yr)</option>" +
      '<option value="semi_monthly"' + (v === "semi_monthly" ? " selected" : "") + ">Semi-monthly (24/yr)</option>" +
      '<option value="weekly"' + (v === "weekly" ? " selected" : "") + ">Weekly</option>" +
      "</select></div>"
    );
  }

  function fieldHtml(i, of) {
    var p = "of_" + i + "_";
    var title = of.name || "Option " + (i + 1);
    var removeBtn = state.offers.length > 1
      ? '<button type="button" class="btn-secondary btn-danger offer-remove" data-remove-index="' + i + '">Remove</button>'
      : "";
    return (
      '<article class="panel offer-card scenario-panel" data-offer-index="' + i + '">' +
      '<div class="offer-card-head">' +
      '<h2 class="section-title" id="' + p + 'heading">' + escapeAttr(title) + "</h2>" +
      removeBtn +
      "</div>" +
      '<div class="offer-fields">' +
      '<div class="field"><label for="' + p + 'name">Option name</label><input id="' + p + 'name" type="text" value="' + escapeAttr(of.name) + '" /></div>' +
      '<div class="field"><label for="' + p + 'type">Payment method</label><select data-offer-type id="' + p + 'type">' +
      '<option value="cash"' + (of.transactionType === "cash" ? " selected" : "") + ">Cash purchase</option>" +
      '<option value="finance"' + (of.transactionType === "finance" ? " selected" : "") + ">Finance</option>" +
      '<option value="lease"' + (of.transactionType === "lease" ? " selected" : "") + ">Lease</option>" +
      "</select></div>" +
      fieldNumber(p + "price", "Price / cap cost (tax included)", of.priceTaxIncluded) +
      fieldNumber(p + "cash_down", "Down payment / cash at signing (tax included)", of.cashDown) +
      fieldNumber(p + "signing_fees", "Separate signing fees (tax included)", of.signingFees) +
      fieldNumber(p + "term_months", "Contract term (months)", of.contractTermMonths) +
      fieldNumber(p + "finance_rate", "Financing rate (%) — use 0 for zero interest", of.financingRatePct) +
      fieldNumber(p + "payment", "Quoted payment (tax included, optional for finance)", of.quotedPayment) +
      fieldSelectFreq(p + "frequency", of.paymentFrequency) +
      '<div class="lease-block">' +
      '<p class="field-hint">Quoted lease payment required. Choose return or buy at the residual.</p>' +
      '<div class="field"><label for="' + p + 'lease_end">At lease end</label><select id="' + p + 'lease_end">' +
      '<option value="return"' + (of.leaseEndChoice !== "buy" ? " selected" : "") + ">Return the vehicle</option>" +
      '<option value="buy"' + (of.leaseEndChoice === "buy" ? " selected" : "") + ">Buy at residual / buyout</option>" +
      "</select></div>" +
      fieldNumber(p + "lease_buyout", "Residual / buyout (tax included)", of.leaseBuyout) +
      fieldNumber(p + "lease_deposit", "Refundable deposit", of.leaseRefundableDeposits) +
      fieldNumber(p + "lease_return", "Estimated return charges", of.leaseReturnCharges) +
      '<div class="field"><label><input id="' + p + 'first_in_upfront" type="checkbox"' +
      (of.firstPaymentIncludedInUpfront ? " checked" : "") +
      " /> First regular payment due at signing</label></div>" +
      '<div class="field"><label for="' + p + 'lease_neg_eq">Negative trade equity</label><select id="' + p + 'lease_neg_eq">' +
      '<option value="">Not applicable / none</option>' +
      '<option value="paid_at_signing">Paid at signing</option>' +
      '<option value="in_quote">Already in quoted payments</option>' +
      "</select></div>" +
      "</div></div></article>"
    );
  }

  function renderOfferPanels() {
    $("offer_row_primary").innerHTML = state.offers.slice(0, 3).map(function (of, i) {
      return fieldHtml(i, of);
    }).join("");
    $("offer_row_extra").innerHTML = state.offers.slice(3).map(function (of, i) {
      return fieldHtml(i + 3, of);
    }).join("");
    state.offers.forEach(function (of, i) {
      $("of_" + i + "_lease_neg_eq").value = of.leaseNegativeEquityMode;
    });
    bindOfferInputs();
    updateTypeVisibility();
    updateAddButton();
  }

  function updateTypeVisibility() {
    state.offers.forEach(function (_, i) {
      var type = $("of_" + i + "_type").value;
      var panel = document.querySelector('.scenario-panel[data-offer-index="' + i + '"]');
      if (!panel) return;
      panel.querySelector(".lease-block").classList.toggle("hidden", type !== "lease");
      $("of_" + i + "_cash_down").parentElement.classList.toggle("hidden", type === "cash");
      ["finance_rate"].forEach(function (key) {
        $("of_" + i + "_" + key).parentElement.classList.toggle("hidden", type !== "finance");
      });
      ["term_months", "payment", "frequency"].forEach(function (key) {
        $("of_" + i + "_" + key).parentElement.classList.toggle("hidden", type === "cash");
      });
      var priceLabel = $("of_" + i + "_price").previousElementSibling;
      if (type === "lease") priceLabel.textContent = "Capitalized cost (tax included, reference)";
      else if (type === "finance") priceLabel.textContent = "Purchase price for this offer (tax included)";
      else priceLabel.textContent = "Cash purchase price (tax included)";
      var payLabel = $("of_" + i + "_payment").previousElementSibling;
      payLabel.textContent = type === "lease"
        ? "Quoted lease payment (tax included)"
        : "Quoted payment (tax included, optional)";
    });
  }

  function bindOfferInputs() {
    state.offers.forEach(function (_, i) {
      $("of_" + i + "_type").addEventListener("change", onChange);
      $("of_" + i + "_name").addEventListener("input", function () {
        var heading = $("of_" + i + "_heading");
        if (heading) heading.textContent = this.value.trim() || "Option " + (i + 1);
      });
    });
    $("offers_box").querySelectorAll("input, select:not([data-offer-type])").forEach(function (el) {
      el.addEventListener(el.tagName === "SELECT" || el.type === "checkbox" ? "change" : "input", onChange);
    });
    $("offers_box").querySelectorAll("[data-remove-index]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var index = Number(btn.getAttribute("data-remove-index"));
        if (!Number.isInteger(index) || state.offers.length <= 1) return;
        syncStateFromForm();
        state.offers.splice(index, 1);
        renderOfferPanels();
        recalc();
        saveState();
      });
    });
  }

  function onChange() {
    recalc();
    saveState();
  }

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

  function renderWarnings(compared) {
    var blocks = [];
    var warns = [];
    compared.results.forEach(function (r) {
      var of = state.offers.find(function (o) { return o.id === r.offerId; });
      var label = of ? of.name : r.offerId;
      (r.blocking || []).forEach(function (b) { blocks.push(label + ": " + b.message); });
      (r.warnings || []).forEach(function (w) { warns.push(label + ": " + w.message); });
    });
    fillList($("blocking_messages"), "Incomplete offers", blocks, "blocking-list");
    fillList($("warning_messages"), "Notes", warns, "warning-list");
  }

  function renderComparisonTable(compared) {
    var table = $("comparison_table");
    table.replaceChildren();
    function cell(tr, text, scope, className) {
      var el = document.createElement(scope ? "th" : "td");
      if (scope) el.scope = scope;
      if (className) el.className = className;
      el.textContent = text;
      tr.appendChild(el);
    }
    var header = table.createTHead().insertRow();
    cell(header, "Metric", "col");
    compared.results.forEach(function (r, i) {
      cell(header, state.offers[i].name, "col");
    });
    var body = table.createTBody();
    var typeLabel = { cash: "Cash", finance: "Finance", lease: "Lease" };
    var freq = { monthly: "monthly", semi_monthly: "semi-monthly", biweekly: "biweekly", weekly: "weekly" };
    var showTv = compared.results.some(function (r) { return r.opportunityRateProvided; });
    var showAligned = showTv && compared.termsDiffer && compared.longestTermMonths > 0;

    function row(label, fmt) {
      var tr = body.insertRow();
      cell(tr, label, "row");
      compared.results.forEach(function (r) {
        cell(tr, fmt(r));
      });
    }

    row("Payment method", function (r) { return typeLabel[r.transactionType] || r.transactionType || "—"; });
    row("Contract term", function (r) {
      if (!r.valid) return "—";
      return r.termMonths ? r.termMonths + " months" : "Paid at signing";
    });
    row("Projected / quoted payment", function (r) {
      if (!r.valid || r.transactionType === "cash") return "—";
      var txt = fmtMoneyCents(r.contractualPayment);
      if (freq[r.paymentFrequency]) txt += " " + freq[r.paymentFrequency];
      return txt;
    });
    row("Projected amortizing payment", function (r) {
      if (!r.valid || r.transactionType !== "finance") return "—";
      return fmtMoneyCents(r.computedPayment);
    });
    row("Cash out over this term", function (r) {
      return r.valid ? fmtMoney(r.cashOutOverTerm) : "—";
    });
    if (showTv) {
      row("Terminal value of cash paid (this term)", function (r) {
        return r.valid ? fmtMoney(r.terminalValueAtOwnMaturity) : "—";
      });
    }
    if (showAligned) {
      row("Terminal value of cash paid at " + compared.longestTermMonths + " months (longest term on this page)", function (r) {
        return r.valid ? fmtMoney(r.terminalValueAtLongestTerm) : "—";
      });
    }
    row("Remaining loan at term", function (r) {
      if (!r.valid) return "—";
      if (r.transactionType !== "finance") return "—";
      return r.remainingKnown ? fmtMoney(r.remainingObligation) : "Not determined";
    });
    row("Residual / buyout (to keep a lease)", function (r) {
      if (!r.valid || r.transactionType !== "lease") return "—";
      return r.buyoutToKeep == null ? "—" : fmtMoney(r.buyoutToKeep);
    });
    row("You hold at term", function (r) {
      if (!r.valid) return "—";
      return r.ownsVehicleAtTerm ? "You own the vehicle" : "You own nothing";
    });
    var endRow = body.insertRow();
    cell(endRow, "Position at term", "row");
    compared.results.forEach(function (r) {
      cell(endRow, r.valid ? r.endingPositionLabel : "—", null, "ending-cell");
    });
  }

  function recalc() {
    syncStateFromForm();
    updateTypeVisibility();
    var compared = VDE.compareOffers(state);
    renderWarnings(compared);
    renderComparisonTable(compared);
  }

  function applyGlobalToForm() {
    $("vehicle_name").value = state.global.vehicleName || "";
    $("opportunity_rate").value = state.global.opportunityCostRateAnnual != null ? state.global.opportunityCostRateAnnual : "";
    $("trade_allowance").value = state.global.tradeInAllowance != null ? state.global.tradeInAllowance : "";
    $("trade_debt").value = state.global.tradeInDebt != null ? state.global.tradeInDebt : "";
  }

  function worksheetHasInput() {
    var g = state.global;
    if (
      !VDE.isBlank(g.vehicleName) ||
      !VDE.isBlank(g.opportunityCostRateAnnual) ||
      !VDE.isBlank(g.tradeInAllowance) ||
      !VDE.isBlank(g.tradeInDebt)
    ) {
      return true;
    }
    return state.offers.some(function (of) {
      return (
        !VDE.isBlank(of.priceTaxIncluded) ||
        !VDE.isBlank(of.cashDown) ||
        !VDE.isBlank(of.signingFees) ||
        !VDE.isBlank(of.financingRatePct) ||
        !VDE.isBlank(of.contractTermMonths) ||
        !VDE.isBlank(of.quotedPayment) ||
        !VDE.isBlank(of.leaseBuyout) ||
        !VDE.isBlank(of.leaseRefundableDeposits) ||
        !VDE.isBlank(of.leaseReturnCharges)
      );
    });
  }

  function paintState(status) {
    applyGlobalToForm();
    renderOfferPanels();
    recalc();
    $("save_status").textContent = status;
  }

  function initActions() {
    ["vehicle_name", "opportunity_rate", "trade_allowance", "trade_debt"].forEach(function (id) {
      $(id).addEventListener("input", onChange);
    });
    $("add_offer_btn").addEventListener("click", function () {
      if (state.offers.length >= VDE.MAX_OFFERS) return;
      syncStateFromForm();
      var of = VDE.defaultOffer(state.offers.length);
      of.id = VDE.generateOfferId(state.offers);
      of.name = "Option " + (state.offers.length + 1);
      of.transactionType = "finance";
      state.offers.push(of);
      renderOfferPanels();
      recalc();
      saveState();
    });
    $("example_btn").addEventListener("click", function () {
      syncStateFromForm();
      if (
        worksheetHasInput() &&
        !window.confirm("Replace the current worksheet with the labeled example? It is a demo, not a typical deal.")
      ) {
        return;
      }
      state = VDE.exampleState();
      paintState("Loaded example worksheet.");
      saveState();
      $("save_status").textContent = "Loaded example worksheet.";
    });
    $("reset_btn").addEventListener("click", function () {
      if (!window.confirm("Clear all offers and start from scratch?")) return;
      state = VDE.defaultState();
      try { window.localStorage.removeItem(STORAGE_KEY); } catch (e) { /* storage may be unavailable */ }
      paintState("Starting from scratch.");
    });
  }

  function init() {
    if (!VDE) return;
    loadState();
    applyGlobalToForm();
    renderOfferPanels();
    initActions();
    recalc();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
