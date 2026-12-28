// UI controller for RRSP Contribution Room & Tax Refund Calculator

import { computeScenario, parseNumber } from "./engine.js";
import { parseRrspRefundShareQuery, defaultRrspRefundTaxYear, buildRrspRefundShareScenario } from "./share.js";

(function () {

  const PROVINCES = [
    { code: "AB", name: "Alberta" },
    { code: "BC", name: "British Columbia" },
    { code: "MB", name: "Manitoba" },
    { code: "NB", name: "New Brunswick" },
    { code: "NL", name: "Newfoundland and Labrador" },
    { code: "NS", name: "Nova Scotia" },
    { code: "NT", name: "Northwest Territories" },
    { code: "NU", name: "Nunavut" },
    { code: "ON", name: "Ontario" },
    { code: "PE", name: "Prince Edward Island" },
    { code: "QC", name: "Quebec" },
    { code: "SK", name: "Saskatchewan" },
    { code: "YT", name: "Yukon" }
  ];

  const CALC_SLUG = "rrsp-contribution-room-tax-refund";

  let debounceTimer = null;
  let calculationGeneration = 0;
  let latestInputs = null;
  let latestScenario = null;
  let shareWired = false;

  function formatCurrency(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return "$–";
    return n.toLocaleString("en-CA", {
      style: "currency",
      currency: "CAD",
      maximumFractionDigits: 0
    });
  }

  function formatPercent(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return "–%";
    return (n * 100).toFixed(1).replace(/\.0$/, "") + "%";
  }

  function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  }

  function readInputs() {
    const taxYear = document.getElementById("tax_year").value || String(defaultRrspRefundTaxYear());
    const province = document.getElementById("province").value || "";

    const priorEarnedIncome = document.getElementById("prior_earned_income").value;
    const unusedRoom = document.getElementById("unused_room").value;
    const plannedContribution = document.getElementById("planned_contribution").value;
    const taxableBefore = document.getElementById("taxable_before").value;
    const pa = document.getElementById("pa").value;
    const par = document.getElementById("par").value;
    const pspa = document.getElementById("pspa").value;
    const craOverrideToggle = document.getElementById("cra_override_toggle").checked;
    const craLimit = document.getElementById("cra_limit").value;

    return {
      taxYear,
      province,
      priorEarnedIncome,
      unusedRoom,
      plannedContribution,
      taxableBefore,
      pa,
      par,
      pspa,
      craOverrideEnabled: craOverrideToggle,
      craLimit
    };
  }

  function scheduleRecalculate() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      recalculate().catch(err => {
        console.error("RRSP calculator error:", err);
      });
    }, 200);
  }

  function renderRoomResults(inputs, scenario) {
    const estimatedRoomDisplay = inputs.craOverrideEnabled
      ? scenario.room.estimatedAvailableRoom
      : scenario.room.availableRoomForDeduction;

    setText("out_estimated_room", formatCurrency(estimatedRoomDisplay));
    setText("out_planned_contribution", formatCurrency(scenario.inputs.plannedContribution));
    setText("out_deductible", formatCurrency(scenario.deduction.deductibleContribution));
    setText("out_remaining_room", formatCurrency(scenario.outputs.remainingRoom));
    setText("out_excess_contribution", formatCurrency(scenario.outputs.excessContribution));

    const overrideNote = document.getElementById("out_cra_override_note");
    if (overrideNote) {
      overrideNote.textContent = inputs.craOverrideEnabled
        ? "CRA RRSP deduction limit override is applied for the deductible cap. The internal room estimate is still shown for comparison. The deduction limit is not always the same as contribution room when prior contributions remain undeducted."
        : "Based on 18% of prior-year earned income (capped) plus carryforward and pension adjustments. This model assumes you have no previously made undeducted RRSP contributions.";
    }

    const overRow = document.getElementById("over_contribution_row");
    const overText = document.getElementById("out_over_contribution");
    if (scenario.outputs.excessContribution > 0) {
      overRow.classList.add("warning");
      overText.textContent =
        "Your planned contribution exceeds available RRSP room in this model. CRA over-contribution rules and penalties are not calculated here.";
    } else {
      overRow.classList.remove("warning");
      overText.textContent = "None based on this estimate.";
    }
  }

  function renderTaxUnavailable(message) {
    setText("out_refund", "$–");
    setText("out_after_tax_cost", "$–");
    setText("out_marginal_rate", "–%");
    setText("out_effective_refund", "–%");
    setText("out_tax_before", "$–");
    setText("out_tax_after", "$–");
    setText("out_federal_reduction", "$–");
    setText("out_provincial_reduction", "$–");
    setText("out_refund_method_note", message);
  }

  async function recalculate() {
    const generation = ++calculationGeneration;
    const provinceError = document.getElementById("province_error");
    const provinceSelect = document.getElementById("province");
    const calcError = document.getElementById("calc_error");

    const inputs = readInputs();

    if (!inputs.province) {
      if (provinceError) {
        provinceError.textContent = "Select a province/territory to estimate tax.";
      }
      provinceSelect.classList.add("is-invalid");
      renderEmptyResults();
      return;
    }

    if (provinceError) provinceError.textContent = "";
    provinceSelect.classList.remove("is-invalid");
    if (calcError) calcError.textContent = "";

    let scenario;
    try {
      scenario = await computeScenario(inputs);
    } catch (err) {
      if (generation !== calculationGeneration) return;
      if (calcError) {
        calcError.textContent = "Tax tables could not be loaded. Results were cleared.";
      }
      renderEmptyResults();
      console.error("RRSP calculator error:", err);
      return;
    }

    if (generation !== calculationGeneration) return;

    latestInputs = inputs;
    latestScenario = scenario;
    renderRoomResults(inputs, scenario);

    if (!scenario.tax.available) {
      const message = "Estimated income-tax reduction is unavailable for the current inputs.";
      renderTaxUnavailable(message);
      return;
    }

    setText("out_refund", formatCurrency(scenario.outputs.incomeTaxReduction));
    setText("out_after_tax_cost", formatCurrency(scenario.outputs.afterTaxCost));
    setText("out_marginal_rate", formatPercent(scenario.tax.marginalRate));
    setText("out_effective_refund", formatPercent(scenario.outputs.effectiveRefundRate));
    setText("out_tax_before", formatCurrency(scenario.tax.taxBefore));
    setText("out_tax_after", formatCurrency(scenario.tax.taxAfter));
    setText("out_federal_reduction", formatCurrency(scenario.tax.federalReduction));
    setText("out_provincial_reduction", formatCurrency(scenario.tax.provincialReduction));

    const refundNote = document.getElementById("out_refund_method_note");
    if (refundNote) {
      refundNote.textContent =
        "Estimated income-tax reduction = income tax without this RRSP deduction minus income tax with this RRSP deduction, using the shared personal tax engine. This is not a CRA refund cheque.";
    }
  }

  function renderEmptyResults() {
    setText("out_estimated_room", "$–");
    setText("out_planned_contribution", "$–");
    setText("out_deductible", "$–");
    setText("out_refund", "$–");
    setText("out_after_tax_cost", "$–");
    setText("out_remaining_room", "$–");
    setText("out_over_contribution", "–");
    setText("out_excess_contribution", "$–");
    setText("out_marginal_rate", "–%");
    setText("out_effective_refund", "–%");
    setText("out_tax_before", "$–");
    setText("out_tax_after", "$–");
    setText("out_federal_reduction", "$–");
    setText("out_provincial_reduction", "$–");
  }

  function initProvinceSelect() {
    const select = document.getElementById("province");
    if (!select) return;

    while (select.firstChild) {
      select.removeChild(select.firstChild);
    }

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Select...";
    select.appendChild(placeholder);

    PROVINCES.forEach(p => {
      const opt = document.createElement("option");
      opt.value = p.code;
      opt.textContent = p.name;
      select.appendChild(opt);
    });

    select.value = "ON";
  }

  let setContributionUIMode = null;

  function scenarioNeedsAdvancedMode(parsed) {
    if (!parsed) return false;
    if (parsed.craOverrideEnabled) return true;
    const advancedNums = [parsed.pa, parsed.par, parsed.pspa, parsed.taxableBefore, parsed.unusedRoom];
    return advancedNums.some(v => v != null && v !== 0);
  }

  function initModeToggle() {
    const simpleBtn = document.getElementById("mode_btn_simple");
    const advancedBtn = document.getElementById("mode_btn_advanced");
    const simpleHelper = document.getElementById("mode_helper_simple");
    const advancedHelper = document.getElementById("mode_helper_advanced");
    const advancedSections = document.querySelectorAll(".advanced-only");

    function setMode(mode) {
      if (mode === "advanced") {
        advancedBtn.classList.add("active");
        advancedBtn.setAttribute("aria-selected", "true");
        simpleBtn.classList.remove("active");
        simpleBtn.setAttribute("aria-selected", "false");
        advancedHelper.classList.remove("hidden");
        simpleHelper.classList.add("hidden");
        advancedSections.forEach(el => el.classList.remove("hidden"));
      } else {
        simpleBtn.classList.add("active");
        simpleBtn.setAttribute("aria-selected", "true");
        advancedBtn.classList.remove("active");
        advancedBtn.setAttribute("aria-selected", "false");
        simpleHelper.classList.remove("hidden");
        advancedHelper.classList.add("hidden");
        advancedSections.forEach(el => el.classList.add("hidden"));
      }
      scheduleRecalculate();
    }

    simpleBtn.addEventListener("click", () => setMode("simple"));
    advancedBtn.addEventListener("click", () => setMode("advanced"));
    setContributionUIMode = setMode;
  }

  function initCRAOverride() {
    const toggle = document.getElementById("cra_override_toggle");
    const field = document.getElementById("cra_override_field");
    if (!toggle || !field) return;

    function update() {
      if (toggle.checked) {
        field.classList.remove("hidden");
      } else {
        field.classList.add("hidden");
      }
      scheduleRecalculate();
    }

    toggle.addEventListener("change", update);
    update();
  }

  function attachInputHandlers() {
    const inputs = document.querySelectorAll(
      "#prior_earned_income, #unused_room, #planned_contribution, #taxable_before, #pa, #par, #pspa, #cra_limit"
    );
    inputs.forEach(input => {
      input.addEventListener("input", scheduleRecalculate);
      input.addEventListener("blur", () => {
        const n = parseNumber(input.value);
        if (!Number.isNaN(n) && input.value.trim() !== "") {
          input.value = n.toString();
        }
      });
    });

    const selects = document.querySelectorAll("#tax_year, #province");
    selects.forEach(sel => sel.addEventListener("change", scheduleRecalculate));
  }

  function setShareStatus(msg, isError) {
    const el = document.getElementById("rrsp_result_share_status");
    if (!el) return;
    el.textContent = msg || "";
    el.style.color = isError ? "var(--error)" : "";
  }

  function buildShareBundle() {
    if (!latestInputs || !latestScenario) return null;
    const scenario = buildRrspRefundShareScenario(latestInputs);
    const mainValue = latestScenario.tax.available
      ? formatCurrency(latestScenario.outputs.incomeTaxReduction)
      : "Unavailable";
    return {
      scenario,
      card: {
        title: "RRSP Contribution Room & Tax Refund Calculator | The Long Math",
        brand: "The Long Math",
        headline: "Estimated income-tax reduction from RRSP deduction",
        mainValue,
        subline:
          (latestInputs.taxYear || "") +
          (latestInputs.province ? ", " + latestInputs.province : ""),
        contextLines: [
          "Deductible contribution: " + formatCurrency(latestScenario.deduction.deductibleContribution),
          "Taxable income before deduction: " + formatCurrency(latestScenario.inputs.taxableBefore),
          "Income tax after deduction: " +
            (latestScenario.tax.available ? formatCurrency(latestScenario.tax.taxAfter) : "$–")
        ],
        shareText: "RRSP deduction tax reduction estimate: " + mainValue
      }
    };
  }

  function wireShareActions() {
    if (shareWired) return;
    shareWired = true;
    if (
      window.TLM &&
      window.TLM.shareCard &&
      typeof window.TLM.shareCard.wireCalculatorShare === "function"
    ) {
      window.TLM.shareCard.wireCalculatorShare(CALC_SLUG, buildShareBundle, {
        statusElementId: "rrsp_result_share_status",
        shareBtnId: "rrsp_share_result_btn",
        downloadBtnId: "rrsp_download_result_btn",
        copyBtnId: "rrsp_copy_result_link_btn",
        useFragmentScenario: true,
      });
    }
  }

  function scenarioParamsFromLocation() {
    if (window.TLM && window.TLM.shareCard && window.TLM.shareCard.scenarioParamsFromLocation) {
      return window.TLM.shareCard.scenarioParamsFromLocation();
    }
    const hash = String(window.location.hash || "").replace(/^#/, "");
    if (hash.indexOf("s=") === 0) {
      return new URLSearchParams(hash.slice(2));
    }
    return new URLSearchParams(window.location.search || "");
  }

  function applyScenarioFromUrl() {
    try {
      const parsed = parseRrspRefundShareQuery(scenarioParamsFromLocation());
      if (!parsed) return null;
      const taxYearEl = document.getElementById("tax_year");
      if (parsed.taxYear && taxYearEl) taxYearEl.value = parsed.taxYear;
      if (parsed.province) {
        const provEl = document.getElementById("province");
        if (provEl) provEl.value = parsed.province;
      }
      const setField = (id, val) => {
        if (val == null || !Number.isFinite(val)) return;
        const el = document.getElementById(id);
        if (el) el.value = String(val);
      };
      setField("prior_earned_income", parsed.priorEarnedIncome);
      setField("unused_room", parsed.unusedRoom);
      setField("planned_contribution", parsed.plannedContribution);
      setField("taxable_before", parsed.taxableBefore);
      setField("pa", parsed.pa);
      setField("par", parsed.par);
      setField("pspa", parsed.pspa);
      setField("cra_limit", parsed.craLimit);
      const craToggle = document.getElementById("cra_override_toggle");
      if (craToggle) craToggle.checked = !!parsed.craOverrideEnabled;
      return parsed;
    } catch (_err) {
      /* ignore malformed query */
    }
    return null;
  }

  function init() {
    const taxYearEl = document.getElementById("tax_year");
    if (taxYearEl) taxYearEl.value = String(defaultRrspRefundTaxYear());
    initProvinceSelect();
    const sharedScenario = applyScenarioFromUrl();
    initModeToggle();
    if (scenarioNeedsAdvancedMode(sharedScenario) && setContributionUIMode) {
      setContributionUIMode("advanced");
    }
    initCRAOverride();
    attachInputHandlers();
    renderEmptyResults();
    wireShareActions();
    scheduleRecalculate();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
