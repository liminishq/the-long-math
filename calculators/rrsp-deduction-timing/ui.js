import { SUPPORTED_TAX_YEARS, computeDeductionTiming, parseMoney } from "./engine.js";

(function () {
  "use strict";

  if (window.TLM && window.TLM.calculatorInDevelopment) {
    return;
  }

  const PROVINCES = [
    ["AB", "Alberta"],
    ["BC", "British Columbia"],
    ["MB", "Manitoba"],
    ["NB", "New Brunswick"],
    ["NL", "Newfoundland and Labrador"],
    ["NS", "Nova Scotia"],
    ["NT", "Northwest Territories"],
    ["NU", "Nunavut"],
    ["ON", "Ontario"],
    ["PE", "Prince Edward Island"],
    ["QC", "Quebec"],
    ["SK", "Saskatchewan"],
    ["YT", "Yukon"]
  ];

  const PROVINCES_FR = [
    ["AB", "Alberta"],
    ["BC", "Colombie-Britannique"],
    ["MB", "Manitoba"],
    ["NB", "Nouveau-Brunswick"],
    ["NL", "Terre-Neuve-et-Labrador"],
    ["NS", "Nouvelle-Écosse"],
    ["NT", "Territoires du Nord-Ouest"],
    ["NU", "Nunavut"],
    ["ON", "Ontario"],
    ["PE", "Île-du-Prince-Édouard"],
    ["QC", "Québec"],
    ["SK", "Saskatchewan"],
    ["YT", "Yukon"]
  ];

  const $ = (id) => document.getElementById(id);
  const IS_FR = (document.documentElement.lang || "").toLowerCase().startsWith("fr");

  const CORE_FIELDS = [
    "tax_year",
    "province",
    "deduction_amount",
    "current_income",
    "future_income",
    "years_to_wait",
    "inflation_rate",
    "refund_use",
    "annual_rate"
  ];

  const HOUSEHOLD_FIELDS = [
    "marital_status",
    "spouse_net_income",
    "spouse_working_income",
    "use_same_spouse_income_future",
    "spouse_future_net_income",
    "spouse_future_working_income",
    "number_of_children"
  ];

  const TEXT = IS_FR
    ? {
        incomeThisYear: (y) => `Revenu d'emploi en ${y}`,
        expectedIncomeIn: (y) => `Revenu d'emploi prévu en ${y}`,
        returnLabel: "Rendement annuel prévu (%)",
        debtLabel: "Taux d'intérêt de la dette (%)",
        returnHelp:
          "Utilisez le rendement annuel que vous prévoyez conserver après frais et impôts de placement applicables.",
        debtHelp:
          "Utilisez le taux d'intérêt annuel effectif évité en remboursant la dette.",
        claimTitle: "Réclamez la déduction complète maintenant",
        deferTitle: "Reportez la déduction complète",
        splitTitle: "Répartissez la déduction",
        closeTitle: "Écart modélisé faible",
        estimatedAdvantage: (m) => `Avantage estimé (dans ces hypothèses) : ${m}`,
        claimNowLine: (y, m) => `Réclamer en ${y} : ${m}`,
        carryForwardLine: (y, m) => `Reporter vers ${y} : ${m}`,
        carryForwardZero: "Reporter : 0 $",
        claimSentence: (deduction, nowYear, nowFv, laterYear, laterValue, endpoint) =>
          `Dans ces hypothèses, réclamer la déduction de ${deduction} en ${nowYear} a une valeur estimée de ${nowFv} au ${endpoint}, contre ${laterValue} si la déduction complète est reportée vers ${laterYear}.`,
        deferSentence: (laterYear, endpoint) =>
          `Dans ces hypothèses, réclamer la déduction en ${laterYear} produit assez de valeur économique (impôt + prestations) au ${endpoint} pour compenser la réception plus tôt des flux.`,
        splitSentence:
          "Une partie de la déduction est utile à votre situation actuelle, tandis que le reste vaut davantage s'il est gardé pour l'année à revenu plus élevé.",
        closeSentence:
          "L'écart modélisé est faible. La réponse pratique peut dépendre de la certitude du revenu futur, des besoins de trésorerie et de l'utilisation réelle des flux d'impôt et de prestations.",
        whySimilarRates: (rate, years) =>
          `Votre déduction a une valeur économique d'environ ${rate} chaque année. Comme l'avantage est semblable, recevoir et utiliser les flux ${years === 1 ? "un an" : `${years} ans`} plus tôt l'emporte.`,
        whyHigherFuture: (nowRate, laterRate) =>
          `Le taux effectif de valeur économique passe d'environ ${nowRate} à ${laterRate}, ce qui compense le coût d'attendre.`,
        whyClaimDespiteRates: (years) =>
          `Même avec un taux futur plus élevé, la valeur de recevoir les flux ${years === 1 ? "un an" : `${years} ans`} plus tôt l'emporte encore.`,
        strategyClaimNow: "Réclamer maintenant",
        strategyClaimLater: "Réclamer plus tard",
        strategySplit: "Répartir",
        strategyBracketExit: "Sortir de la tranche actuelle",
        bracketExitNote: (now, later, year) =>
          `Illustration : réclamez ${now} en ${year} pour atteindre le seuil de la tranche inférieure suivante, et reportez ${later}.`,
        bracketExitInsufficientNote: (needed, threshold, available) =>
          `Aucune répartition partielle ici : sortir de la tranche actuelle exigerait de réclamer environ ${needed} maintenant (pour atteindre ${threshold}). Avec seulement ${available} disponibles, cela équivaut à tout réclamer maintenant.`,
        resultSuffix: " · Résultat",
        compareLaterHeading: (y) => `Déduction en ${y}`,
        compareValueHeading: (label) => (label ? `Valeur au ${label}` : "Valeur à la date de comparaison"),
        endpointNote: (label) =>
          label
            ? `Les stratégies sont comparées au ${label} (30 juin de l'année d'imposition future + 2).`
            : "Les stratégies sont comparées à une date commune.",
        rateNow: (y) => `Taux effectif de valeur économique, ${y}`,
        rateLater: (y) => `Taux effectif de valeur économique, ${y}`,
        optimalAllNow: (m) => `Répartition modélisée : réclamez les ${m} complets maintenant.`,
        optimalAllLater: (m) => `Répartition modélisée : reportez les ${m} complets.`,
        projectionNotice: (year, inflation) =>
          `Les taux de ${year} sont projetés avec une inflation de ${inflation} et la législation fiscale actuelle. Les règles futures réelles peuvent différer.`,
        notAvailable: "Non disponible",
        year: "an",
        years: "ans",
        formulaUseInvest: "rendement retenu / intérêt évité",
        formulaUseDebt: "taux de remboursement de dette",
        formulaCurrentTax: "Économie d'impôt actuelle",
        formulaFutureTax: "Économie d'impôt future",
        formulaCurrentBenefits: "Prestations fédérales additionnelles (maintenant)",
        formulaFutureBenefits: "Prestations fédérales additionnelles (plus tard)",
        formulaCurrentNominal: "Valeur économique nominale (maintenant)",
        formulaFutureNominal: "Valeur économique nominale (plus tard)",
        formulaNow: "Valeur de la réclamation maintenant à la date de comparaison",
        formulaLater: "Valeur de la réclamation plus tard à la date de comparaison",
        formulaAdvantage: "Avantage du report (plus tard − maintenant)",
        formulaBreakEven: "Taux effectif futur de seuil (coin fiscal seulement)",
        formulaCashFlowsNow: "Flux — réclamation maintenant",
        formulaCashFlowsLater: "Flux — réclamation plus tard",
        cashFlowLine: (source, amount, receipt, growthYears, value) =>
          `  ${source}: ${amount} reçu le ${receipt} → ${growthYears} a → ${value}`,
        currentNoDeduction: "Revenu actuel, sans déduction REER",
        currentWithDeduction: "Revenu actuel, déduction réclamée maintenant",
        futureNoDeduction: "Revenu futur, sans déduction REER",
        futureWithDeduction: "Revenu futur, déduction réclamée plus tard",
        childAgeLabel: (i) => `Âge de l'enfant ${i}`,
        warningDeduction: "Entrez un montant de déduction REER supérieur à zéro.",
        warningProvince: "Sélectionnez une province ou un territoire.",
        warningIncome:
          "Le revenu futur n'est pas supérieur au revenu actuel. Le report est plus difficile à justifier sauf si une autre interaction fiscale ou de prestations s'applique.",
        warningNoTax:
          "La déduction de l'année actuelle ne produit aucune économie d'impôt ni hausse de prestations fédérales dans ce modèle.",
        warningLargeDeduction:
          "La déduction est supérieure au revenu net d'au moins une des années modélisées.",
        warningBadRate:
          "Le taux annuel doit être supérieur à −100 %. Un taux de −100 % ou moins rend la capitalisation indéfinie dans ce modèle.",
        warningFractionalYears:
          "Les années d'attente doivent être un nombre entier d'années d'imposition. Les valeurs fractionnaires ne sont pas acceptées.",
        warningYearsRange: "Les années d'attente doivent être un entier entre 1 et 40.",
        warningYearsRequired: "Entrez un nombre entier d'années d'attente (1 à 40).",
        warningYearsInvalid: "Les années d'attente doivent être un nombre entier valide.",
        warningSameYear:
          "Un délai de 0 an n'est pas une décision de calendrier de déduction REER.",
        validationTitle: "Entrée non valide",
        validationSentence:
          "Corrigez les années d'attente pour comparer la réclamation maintenant avec le report de la déduction.",
        calcUnavailable: "Calcul indisponible",
        calcUnavailableSentence:
          "Les données fiscales n'ont pas pu être chargées. Essayez d'actualiser la page.",
        officialTable: "Table officielle",
        projectedTable: "Table projetée",
        benefitsIncludedDefault:
          "Les prestations fédérales fondées sur le revenu sont incluses lorsqu'elles sont prises en charge (ACT, ACE, PCE). Les prestations provinciales et territoriales ne sont pas modélisées.",
        householdAssumptionDefault:
          "La structure familiale future est supposée inchangée, sauf que les âges des enfants avancent selon les années avant la réclamation future."
      }
    : {
        incomeThisYear: (y) => `Employment income this year (${y})`,
        expectedIncomeIn: (y) => `Expected employment income in ${y}`,
        returnLabel: "Expected annual return (%)",
        debtLabel: "Interest rate on debt (%)",
        returnHelp:
          "Use the annual return you expect to retain after fees and applicable investment taxes.",
        debtHelp: "Use the effective annual interest rate avoided by paying down the debt.",
        claimTitle: "Claim the full deduction now",
        deferTitle: "Carry the full deduction forward",
        splitTitle: "Split the deduction",
        closeTitle: "Mathematically close",
        estimatedAdvantage: (m) => `Estimated advantage (within assumptions): ${m}`,
        claimNowLine: (y, m) => `Claim in ${y}: ${m}`,
        carryForwardLine: (y, m) => `Carry forward to ${y}: ${m}`,
        carryForwardZero: "Carry forward: $0",
        claimSentence: (deduction, nowYear, nowFv, laterYear, laterValue, endpoint) =>
          `Within these assumptions, claiming the ${deduction} deduction in ${nowYear} has an estimated value of ${nowFv} at ${endpoint}, compared with ${laterValue} if the full deduction is deferred to ${laterYear}.`,
        deferSentence: (laterYear, endpoint) =>
          `Within these assumptions, claiming the deduction in ${laterYear} produces enough tax-plus-benefit economic value at ${endpoint} to outweigh receiving the cash flows earlier.`,
        splitSentence:
          "Part of the deduction is valuable in your current situation, while the remainder is worth more if saved for the higher-income year.",
        closeSentence:
          "The modeled difference is small. The cleaner answer may depend on certainty, cash-flow needs, and whether the tax and benefit cash flows would actually be used productively.",
        whySimilarRates: (rate, years) =>
          `Your deduction has about ${rate} economic value in either year. Because the benefit is similar, receiving and using the cash flows ${years === 1 ? "one year" : `${years} years`} earlier comes out ahead.`,
        whyHigherFuture: (nowRate, laterRate) =>
          `The effective economic value rate rises from about ${nowRate} to ${laterRate}, which more than offsets the cost of waiting.`,
        whyClaimDespiteRates: (years) =>
          `Even with a higher future rate, the value of receiving the cash flows ${years === 1 ? "one year" : `${years} years`} earlier still comes out ahead.`,
        strategyClaimNow: "Claim now",
        strategyClaimLater: "Claim later",
        strategySplit: "Split",
        strategyBracketExit: "Exit current bracket",
        bracketExitNote: (now, later, year) =>
          `Illustration: claim ${now} in ${year} to reach the next lower tax-bracket threshold, and carry ${later} forward.`,
        bracketExitInsufficientNote: (needed, threshold, available) =>
          `No partial split row here: exiting the current tax bracket would require claiming about ${needed} now (to reach ${threshold}). With only ${available} available, that path matches claiming all now.`,
        resultSuffix: " · Result",
        compareLaterHeading: (y) => `Deduction in ${y}`,
        compareValueHeading: (label) => (label ? `Value at ${label}` : "Value at comparison date"),
        endpointNote: (label) =>
          label
            ? `Strategies are compared at ${label} (30 June of future tax year + 2).`
            : "Strategies are compared at a common date.",
        rateNow: (y) => `Effective economic value rate, ${y}`,
        rateLater: (y) => `Effective economic value rate, ${y}`,
        optimalAllNow: (m) => `Modeled allocation: claim the full ${m} now.`,
        optimalAllLater: (m) => `Modeled allocation: carry forward the full ${m}.`,
        projectionNotice: (year, inflation) =>
          `${year} tax rates are projected using ${inflation} inflation and current tax law. Actual future tax rules may differ.`,
        notAvailable: "Not available",
        year: "year",
        years: "years",
        formulaUseInvest: "retained return / avoided interest",
        formulaUseDebt: "debt payoff rate",
        formulaCurrentTax: "Current tax saving",
        formulaFutureTax: "Future tax saving",
        formulaCurrentBenefits: "Additional federal benefits (now)",
        formulaFutureBenefits: "Additional federal benefits (later)",
        formulaCurrentNominal: "Nominal economic value (now)",
        formulaFutureNominal: "Nominal economic value (later)",
        formulaNow: "Value of claiming now at comparison date",
        formulaLater: "Value of claiming later at comparison date",
        formulaAdvantage: "Deferral advantage (later − now)",
        formulaBreakEven: "Break-even future effective rate (tax-only corner)",
        formulaCashFlowsNow: "Cash flows — claim now",
        formulaCashFlowsLater: "Cash flows — claim later",
        cashFlowLine: (source, amount, receipt, growthYears, value) =>
          `  ${source}: ${amount} received ${receipt} → ${growthYears} y → ${value}`,
        currentNoDeduction: "Current income, no RRSP deduction",
        currentWithDeduction: "Current income, deduction claimed now",
        futureNoDeduction: "Future income, no RRSP deduction",
        futureWithDeduction: "Future income, deduction claimed later",
        childAgeLabel: (i) => `Age of child ${i}`,
        warningDeduction: "Enter an RRSP deduction amount greater than zero.",
        warningProvince: "Select a province or territory.",
        warningIncome:
          "Future employment income is not higher than current employment income. Deferring is harder to justify unless another tax or benefit interaction applies.",
        warningNoTax:
          "The current-year deduction produces no income-tax saving or federal benefit increase in this model.",
        warningLargeDeduction:
          "The deduction is larger than at least one modeled year's net income.",
        warningBadRate:
          "The annual rate must be greater than -100%. A rate of -100% or lower makes compounding undefined in this model.",
        warningFractionalYears:
          "Years to wait must be a whole number of tax years. Fractional values are not accepted.",
        warningYearsRange: "Years to wait must be an integer between 1 and 40.",
        warningYearsRequired: "Enter a whole number of years to wait (1 to 40).",
        warningYearsInvalid: "Years to wait must be a valid whole number.",
        warningSameYear:
          "A 0-year delay is not an RRSP deduction-timing decision: both claims would belong to the same tax year.",
        validationTitle: "Invalid input",
        validationSentence:
          "Correct the years-to-wait field to compare claiming now with saving the deduction.",
        calcUnavailable: "Calculation unavailable",
        calcUnavailableSentence:
          "The tax data could not be loaded. Try refreshing the page.",
        officialTable: "Official table",
        projectedTable: "Projected table",
        benefitsIncludedDefault:
          "Federal income-tested benefits are included where supported (CWB, CCB, CGEB). Provincial and territorial income-tested benefits are not modeled.",
        householdAssumptionDefault:
          "Future household structure is assumed unchanged except that child ages advance by the years until the future claim."
      };

  function fmtMoney(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return "$–";
    return n.toLocaleString(IS_FR ? "fr-CA" : "en-CA", {
      style: "currency",
      currency: "CAD",
      maximumFractionDigits: 0
    });
  }

  function fmtMoneyCents(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return TEXT.notAvailable;
    return n.toLocaleString(IS_FR ? "fr-CA" : "en-CA", {
      style: "currency",
      currency: "CAD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function fmtSignedMoneyClean(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return TEXT.notAvailable;
    const abs = fmtMoney(Math.abs(n));
    if (Math.abs(n) < 0.5) return abs;
    return (n > 0 ? "+" : "−") + abs;
  }

  function fmtPercent(value, digits = 1) {
    const n = Number(value);
    if (!Number.isFinite(n)) return "–";
    const rounded = Number((n * 100).toFixed(digits));
    const out = String(rounded).replace(/\.0$/, "");
    return IS_FR ? out.replace(".", ",") + " %" : out + "%";
  }

  function fmtYearsFrac(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return "–";
    return (Math.round(n * 1000) / 1000).toLocaleString(IS_FR ? "fr-CA" : "en-CA", {
      maximumFractionDigits: 3
    });
  }

  function fmtReceipt(receipt) {
    if (!receipt || receipt.year == null) return "–";
    const y = receipt.year;
    const m = String(receipt.month || 1).padStart(2, "0");
    const d = String(receipt.day || 1).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function setText(id, value) {
    const node = $(id);
    if (node) node.textContent = value;
  }

  function setHidden(id, hidden) {
    const node = $(id);
    if (node) node.hidden = Boolean(hidden);
  }

  function clearStaleOutputs() {
    [
      "out_claim_now_at_endpoint",
      "out_claim_later_at_endpoint",
      "out_endpoint_difference",
      "out_now_tax_saved",
      "out_now_additional_benefits",
      "out_now_nominal_economic",
      "out_now_value_at_endpoint",
      "out_later_tax_saved",
      "out_later_additional_benefits",
      "out_later_nominal_economic",
      "out_later_value_at_endpoint",
      "out_now_cwb",
      "out_now_ccb",
      "out_now_cgeb",
      "out_later_cwb",
      "out_later_ccb",
      "out_later_cgeb",
      "out_current_blended_rate",
      "out_future_blended_rate",
      "out_break_even_return",
      "out_future_table_source",
      "out_future_tax_year",
      "formula_output",
      "endpoint_label_note"
    ].forEach((id) => {
      if (id === "formula_output" || id === "endpoint_label_note") setText(id, "");
      else setText(id, TEXT.notAvailable);
    });
    const tbody = $("compare_table_body");
    if (tbody) tbody.innerHTML = "";
    const taxBody = $("tax_table_body");
    if (taxBody) taxBody.innerHTML = "";
    setHidden("verdict_advantage", true);
    setHidden("verdict_allocation", true);
    setHidden("verdict_why", true);
    setHidden("optimal_note", true);
    setHidden("projection_warning", true);
    setHidden("benefit_projection_notice", true);
    setHidden("quebec_notice", true);
    setHidden("program_breakdown", true);
  }

  function populateControls() {
    const yearSelect = $("tax_year");
    if (yearSelect && yearSelect.options.length === 0) {
      SUPPORTED_TAX_YEARS.slice()
        .reverse()
        .forEach((year) => {
          const option = document.createElement("option");
          option.value = String(year);
          option.textContent = String(year);
          yearSelect.appendChild(option);
        });
      yearSelect.value = String(Math.max(...SUPPORTED_TAX_YEARS));
    }

    const provinceSelect = $("province");
    if (provinceSelect && provinceSelect.options.length === 0) {
      (IS_FR ? PROVINCES_FR : PROVINCES).forEach(([code, name]) => {
        const option = document.createElement("option");
        option.value = code;
        option.textContent = name;
        provinceSelect.appendChild(option);
      });
      provinceSelect.value = "ON";
    }
  }

  function readChildAges(count) {
    const ages = [];
    for (let i = 0; i < count; i++) {
      const el = $(`child_age_${i}`) || document.querySelector(`#child_age_fields [data-child-index="${i}"]`);
      ages.push(Math.max(0, Math.min(30, parseInt(el?.value, 10) || 0)));
    }
    return ages;
  }

  function readInputs() {
    const maritalStatus = $("marital_status")?.value === "married" ? "married" : "single";
    const numberOfChildren = Math.max(
      0,
      Math.min(12, parseInt($("number_of_children")?.value, 10) || 0)
    );
    const useSame =
      $("use_same_spouse_income_future") == null
        ? true
        : Boolean($("use_same_spouse_income_future").checked);

    return {
      taxYear: $("tax_year")?.value || "2026",
      province: $("province")?.value || "ON",
      deductionAmount: $("deduction_amount")?.value || "8500",
      currentIncome: $("current_income")?.value || "84000",
      futureIncome: $("future_income")?.value || "96000",
      yearsToWait: $("years_to_wait")?.value || "1",
      inflationRate: $("inflation_rate")?.value || "2.3",
      refundUse: $("refund_use")?.value || "invest",
      annualRate: $("annual_rate")?.value || "7.5",
      maritalStatus,
      spouseNetIncome: maritalStatus === "married" ? $("spouse_net_income")?.value || "0" : "0",
      spouseWorkingIncome:
        maritalStatus === "married" ? $("spouse_working_income")?.value || "0" : "0",
      spouseEmploymentIncome:
        maritalStatus === "married" ? $("spouse_working_income")?.value || "0" : "0",
      useSameSpouseIncomeInFuture: useSame,
      spouseFutureNetIncome: useSame ? "" : $("spouse_future_net_income")?.value || "0",
      spouseFutureWorkingIncome: useSame ? "" : $("spouse_future_working_income")?.value || "0",
      spouseFutureEmploymentIncome: useSame ? "" : $("spouse_future_working_income")?.value || "0",
      numberOfChildren,
      childAges: readChildAges(numberOfChildren)
    };
  }

  function syncHouseholdDisclosure() {
    const marital = $("marital_status")?.value || "single";
    const isCouple = marital === "married";
    setHidden("spouse_net_income_field", !isCouple);
    setHidden("spouse_working_income_field", !isCouple);
    setHidden("use_same_spouse_income_future_field", !isCouple);

    const useSame = $("use_same_spouse_income_future")?.checked !== false;
    const showFutureSpouse = isCouple && !useSame;
    setHidden("spouse_future_net_income_field", !showFutureSpouse);
    setHidden("spouse_future_working_income_field", !showFutureSpouse);

    const n = Math.max(0, Math.min(12, parseInt($("number_of_children")?.value, 10) || 0));
    const container = $("child_ages_container");
    const fields = $("child_age_fields");
    if (!container || !fields) return;

    if (n <= 0) {
      container.hidden = true;
      fields.innerHTML = "";
      return;
    }

    container.hidden = false;
    const existing = {};
    fields.querySelectorAll("input[data-child-index]").forEach((input) => {
      existing[input.getAttribute("data-child-index")] = input.value;
    });
    fields.innerHTML = "";
    for (let i = 0; i < n; i++) {
      const wrap = document.createElement("div");
      wrap.className = "field";
      const id = `child_age_${i}`;
      wrap.innerHTML = `
        <label for="${id}">${TEXT.childAgeLabel(i + 1)}</label>
        <input type="number" id="${id}" data-child-index="${i}" min="0" max="30" step="1" value="${existing[String(i)] ?? "0"}" inputmode="numeric">
      `;
      const input = wrap.querySelector("input");
      input.addEventListener("input", scheduleCalculate);
      input.addEventListener("change", scheduleCalculate);
      fields.appendChild(wrap);
    }
  }

  function restoreHouseholdDefaults() {
    const marital = $("marital_status");
    if (marital) marital.value = "single";
    const spouseNet = $("spouse_net_income");
    if (spouseNet) spouseNet.value = "";
    const spouseWork = $("spouse_working_income");
    if (spouseWork) spouseWork.value = "";
    const useSame = $("use_same_spouse_income_future");
    if (useSame) useSame.checked = true;
    const spouseFutureNet = $("spouse_future_net_income");
    if (spouseFutureNet) spouseFutureNet.value = "";
    const spouseFutureWork = $("spouse_future_working_income");
    if (spouseFutureWork) spouseFutureWork.value = "";
    const nChildren = $("number_of_children");
    if (nChildren) nChildren.value = "0";
    syncHouseholdDisclosure();
  }

  function hydrateFromUrl() {
    try {
      const params = new URLSearchParams(window.location.search || "");
      if (![...params.keys()].length) return;

      const allIds = CORE_FIELDS.concat(HOUSEHOLD_FIELDS);
      allIds.forEach((id) => {
        if (!params.has(id)) return;
        const node = $(id);
        if (!node) return;
        const raw = params.get(id);
        if (raw == null) return;
        if (node.type === "checkbox") {
          node.checked = raw === "1" || raw === "true" || raw === "on";
        } else {
          node.value = raw;
        }
      });

      // Child ages: child_age_0, child_age_1, … or child_ages=3,5,7
      if (params.has("child_ages")) {
        const ages = String(params.get("child_ages") || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const nNode = $("number_of_children");
        if (nNode && ages.length) {
          nNode.value = String(Math.min(12, ages.length));
          syncHouseholdDisclosure();
          ages.forEach((age, i) => {
            const el = $(`child_age_${i}`);
            if (el) el.value = age;
          });
        }
      } else {
        syncHouseholdDisclosure();
        for (let i = 0; i < 12; i++) {
          const key = `child_age_${i}`;
          if (!params.has(key)) continue;
          const el = $(key);
          if (el) el.value = params.get(key);
        }
      }
    } catch (_err) {
      /* ignore malformed query */
    }
  }

  function updateDynamicLabels() {
    const taxYear = Number($("tax_year")?.value) || 2026;
    const yearsRaw = $("years_to_wait")?.value;
    const years = Number(yearsRaw);
    const futureYear =
      Number.isInteger(years) && years >= 1 ? taxYear + years : taxYear + 1;

    const currentLabel = $("label_current_income");
    const futureLabel = $("label_future_income");
    if (currentLabel) currentLabel.textContent = TEXT.incomeThisYear(taxYear);
    if (futureLabel) futureLabel.textContent = TEXT.expectedIncomeIn(futureYear);

    const refundUse = $("refund_use")?.value || "invest";
    const rateLabel = $("label_annual_rate");
    const rateHelp = $("help_annual_rate");
    if (rateLabel) {
      rateLabel.textContent = refundUse === "debt" ? TEXT.debtLabel : TEXT.returnLabel;
    }
    if (rateHelp) {
      rateHelp.textContent = refundUse === "debt" ? TEXT.debtHelp : TEXT.returnHelp;
    }

    setText("compare_later_heading", TEXT.compareLaterHeading(futureYear));
  }

  function buildWhyCopy(result, kind) {
    const { current, future, inputs, comparison } = result;
    const nowRate = current.blendedRate;
    const laterRate = future.blendedRate;
    const years = inputs.yearsToWait;
    const similar = Math.abs(nowRate - laterRate) < 0.005;
    const endpoint =
      comparison.comparisonEndpointLabel || inputs.comparisonEndpointLabel || TEXT.notAvailable;

    if (kind === "split") return TEXT.splitSentence;
    if (kind === "close") return TEXT.closeSentence;
    if (kind === "defer") {
      return similar
        ? TEXT.deferSentence(inputs.futureTaxYear, endpoint)
        : TEXT.whyHigherFuture(fmtPercent(nowRate), fmtPercent(laterRate));
    }
    if (similar) return TEXT.whySimilarRates(fmtPercent(nowRate), years);
    if (laterRate > nowRate + 0.005) return TEXT.whyClaimDespiteRates(years);
    return TEXT.whySimilarRates(fmtPercent(nowRate), years);
  }

  function renderTaxTable(result) {
    const rows = [
      [
        TEXT.currentNoDeduction,
        result.current.before.totals.taxableIncome,
        result.current.before.totals.totalIncomeTax
      ],
      [
        TEXT.currentWithDeduction,
        result.current.after.totals.taxableIncome,
        result.current.after.totals.totalIncomeTax
      ],
      [
        TEXT.futureNoDeduction,
        result.future.before.totals.taxableIncome,
        result.future.before.totals.totalIncomeTax
      ],
      [
        TEXT.futureWithDeduction,
        result.future.after.totals.taxableIncome,
        result.future.after.totals.totalIncomeTax
      ]
    ];

    const tbody = $("tax_table_body");
    if (!tbody) return;
    tbody.innerHTML = "";
    rows.forEach(([label, taxableIncome, incomeTax]) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${label}</td><td>${fmtMoney(taxableIncome)}</td><td>${fmtMoney(incomeTax)}</td>`;
      tbody.appendChild(tr);
    });
  }

  function renderWarnings(warnings) {
    const box = $("warning_box");
    const list = $("warning_list");
    if (!box || !list) return;

    list.innerHTML = "";
    if (!warnings.length) {
      box.hidden = true;
      return;
    }

    const warningText = {
      deduction: TEXT.warningDeduction,
      province: TEXT.warningProvince,
      income: TEXT.warningIncome,
      noTax: TEXT.warningNoTax,
      largeDeduction: TEXT.warningLargeDeduction,
      badRate: TEXT.warningBadRate,
      fractionalYears: TEXT.warningFractionalYears,
      yearsRange: TEXT.warningYearsRange,
      yearsRequired: TEXT.warningYearsRequired,
      yearsInvalid: TEXT.warningYearsInvalid,
      sameYear: TEXT.warningSameYear
    };

    warnings.forEach((warning) => {
      const li = document.createElement("li");
      li.textContent = warningText[warning] || warning;
      list.appendChild(li);
    });
    box.hidden = false;
  }

  function appendCashFlowLines(lines, title, cashFlows) {
    lines.push(title);
    if (!Array.isArray(cashFlows) || !cashFlows.length) {
      lines.push(`  ${TEXT.notAvailable}`);
      return;
    }
    cashFlows.forEach((flow) => {
      lines.push(
        TEXT.cashFlowLine(
          flow.source || "—",
          fmtMoneyCents(flow.amount),
          fmtReceipt(flow.receipt),
          fmtYearsFrac(flow.growthYears),
          fmtMoneyCents(flow.valueAtComparison)
        )
      );
    });
  }

  function renderFormula(result) {
    const { current, future, comparison, inputs } = result;
    const useLabel = inputs.refundUse === "debt" ? TEXT.formulaUseDebt : TEXT.formulaUseInvest;
    const claimFv =
      comparison.claimNowValueAtComparisonDate ?? comparison.claimNowFutureValue;
    const laterFv =
      comparison.claimLaterValueAtComparisonDate ?? comparison.deferValue;
    const advantage = comparison.deferAdvantage ?? comparison.differenceAtComparisonDate;
    const endpoint = comparison.comparisonEndpointLabel || inputs.comparisonEndpointLabel || "";

    const lines = [
      `${TEXT.formulaCurrentTax} = ${fmtMoney(current.taxSaved)}`,
      `${TEXT.formulaCurrentBenefits} = ${fmtMoney(current.additionalBenefits)}`,
      `${TEXT.formulaCurrentNominal} = ${fmtMoney(current.nominalEconomicValue)}`,
      `${TEXT.formulaFutureTax} = ${fmtMoney(future.taxSaved)}`,
      `${TEXT.formulaFutureBenefits} = ${fmtMoney(future.additionalBenefits)}`,
      `${TEXT.formulaFutureNominal} = ${fmtMoney(future.nominalEconomicValue)}`,
      claimFv == null
        ? `${TEXT.formulaNow} = ${TEXT.notAvailable}`
        : `${TEXT.formulaNow}${endpoint ? ` (${endpoint})` : ""} = ${fmtMoney(claimFv)}`,
      laterFv == null
        ? `${TEXT.formulaLater} = ${TEXT.notAvailable}`
        : `${TEXT.formulaLater}${endpoint ? ` (${endpoint})` : ""} = ${fmtMoney(laterFv)}`,
      advantage == null
        ? `${TEXT.formulaAdvantage} = ${TEXT.notAvailable}`
        : `${TEXT.formulaAdvantage} = ${fmtMoney(laterFv)} − ${fmtMoney(claimFv)} = ${fmtMoney(advantage)}`,
      `${TEXT.formulaBreakEven} = ${fmtPercent(comparison.requiredFutureBlendedRate)}`
    ];

    lines.push("");
    appendCashFlowLines(lines, TEXT.formulaCashFlowsNow, current.economic?.cashFlows);
    lines.push("");
    appendCashFlowLines(lines, TEXT.formulaCashFlowsLater, future.economic?.cashFlows);

    setText("formula_use_label", useLabel);
    setText("formula_output", lines.join("\n"));
  }

  function renderComparison(result, kind) {
    const opt = result.optimization;
    const inputs = result.inputs;
    const comparison = result.comparison || {};
    const tbody = $("compare_table_body");
    if (!tbody || !opt) return;

    const laterYear = inputs.futureTaxYear;
    const endpointLabel =
      comparison.comparisonEndpointLabel || inputs.comparisonEndpointLabel || "";
    const rows = [
      {
        key: "all_now",
        label: TEXT.strategyClaimNow,
        now: opt.allNow.claimNow,
        later: opt.allNow.carryForward,
        value: opt.allNow.totalFutureValue,
        isResult: kind === "all_now" || kind === "claim"
      },
      {
        key: "all_later",
        label: TEXT.strategyClaimLater,
        now: opt.allLater.claimNow,
        later: opt.allLater.carryForward,
        value: opt.allLater.totalFutureValue,
        isResult: kind === "all_later" || kind === "defer"
      }
    ];

    if (kind === "split") {
      rows.push({
        key: "split",
        label: TEXT.strategySplit,
        now: opt.optimal.claimNow,
        later: opt.optimal.carryForward,
        value: opt.optimal.totalFutureValue,
        isResult: true
      });
    } else if (opt.bracketExitSplit) {
      rows.push({
        key: "bracket_exit",
        label: TEXT.strategyBracketExit,
        now: opt.bracketExitSplit.claimNow,
        later: opt.bracketExitSplit.carryForward,
        value: opt.bracketExitSplit.totalFutureValue,
        isResult: false
      });
    }

    tbody.innerHTML = "";
    rows.forEach((row) => {
      const tr = document.createElement("tr");
      if (row.isResult) tr.classList.add("is-result");
      const label = row.isResult ? `${row.label}${TEXT.resultSuffix}` : row.label;
      tr.innerHTML = `
        <td>${label}</td>
        <td>${fmtMoney(row.now)}</td>
        <td>${fmtMoney(row.later)}</td>
        <td>${fmtMoney(row.value)}</td>
      `;
      tbody.appendChild(tr);
    });

    setText("compare_later_heading", TEXT.compareLaterHeading(laterYear));
    setText("compare_value_heading", TEXT.compareValueHeading(endpointLabel));

    const note = $("optimal_note");
    if (!note) return;
    const info = opt.bracketExitInfo;
    const insufficientForExit =
      info &&
      info.targetThreshold != null &&
      Number(info.neededClaim) > Number(info.availableDeduction) + 1;
    if (kind === "all_now" || kind === "claim") {
      note.hidden = false;
      if (opt.bracketExitSplit) {
        note.textContent =
          TEXT.optimalAllNow(fmtMoney(inputs.deductionAmount)) +
          " " +
          TEXT.bracketExitNote(
            fmtMoney(opt.bracketExitSplit.claimNow),
            fmtMoney(opt.bracketExitSplit.carryForward),
            inputs.taxYear
          );
      } else if (insufficientForExit) {
        note.textContent =
          TEXT.optimalAllNow(fmtMoney(inputs.deductionAmount)) +
          " " +
          TEXT.bracketExitInsufficientNote(
            fmtMoney(info.neededClaim),
            fmtMoney(info.targetThreshold),
            fmtMoney(info.availableDeduction)
          );
      } else {
        note.textContent = TEXT.optimalAllNow(fmtMoney(inputs.deductionAmount));
      }
    } else if (kind === "all_later" || kind === "defer") {
      note.hidden = false;
      if (opt.bracketExitSplit) {
        note.textContent =
          TEXT.optimalAllLater(fmtMoney(inputs.deductionAmount)) +
          " " +
          TEXT.bracketExitNote(
            fmtMoney(opt.bracketExitSplit.claimNow),
            fmtMoney(opt.bracketExitSplit.carryForward),
            inputs.taxYear
          );
      } else if (insufficientForExit) {
        note.textContent =
          TEXT.optimalAllLater(fmtMoney(inputs.deductionAmount)) +
          " " +
          TEXT.bracketExitInsufficientNote(
            fmtMoney(info.neededClaim),
            fmtMoney(info.targetThreshold),
            fmtMoney(info.availableDeduction)
          );
      } else {
        note.textContent = TEXT.optimalAllLater(fmtMoney(inputs.deductionAmount));
      }
    } else {
      note.hidden = true;
      note.textContent = "";
    }
  }

  function renderHero(result, kind) {
    const { comparison, inputs, optimization } = result;
    const verdict = $("verdict_card");
    if (verdict) {
      verdict.classList.remove("claim", "defer", "neutral", "split");
      verdict.classList.add(
        kind === "split"
          ? "split"
          : kind === "defer" || kind === "all_later"
            ? "defer"
            : kind === "close"
              ? "neutral"
              : "claim"
      );
    }

    const nowYear = inputs.taxYear;
    const laterYear = inputs.futureTaxYear;
    const deduction = fmtMoney(inputs.deductionAmount);
    const endpoint =
      comparison.comparisonEndpointLabel || inputs.comparisonEndpointLabel || TEXT.notAvailable;
    const claimFv =
      comparison.claimNowValueAtComparisonDate ?? comparison.claimNowFutureValue;
    const laterValue =
      optimization?.allLater?.totalFutureValue ??
      comparison.claimLaterValueAtComparisonDate ??
      comparison.deferValue;
    const allNowValue =
      optimization?.allNow?.totalFutureValue ?? claimFv;

    // Prefer engine recommendation label when present.
    const rec = comparison.recommendation;
    let title = TEXT.closeTitle;
    let advantageAbs = 0;
    let advantageLabel = TEXT.estimatedAdvantage(TEXT.notAvailable);

    if (kind === "split") {
      title = rec?.label || TEXT.splitTitle;
      const vsNow = Number(optimization?.advantageVersusAllNow) || 0;
      const vsLater = Number(optimization?.advantageVersusAllLater) || 0;
      advantageAbs = Math.max(vsNow, vsLater, 0);
      advantageLabel = TEXT.estimatedAdvantage(fmtMoney(advantageAbs));
    } else if (kind === "defer" || kind === "all_later") {
      title = rec?.label || TEXT.deferTitle;
      advantageAbs = Math.max(0, Number(laterValue) - Number(allNowValue) || 0);
      if (!Number.isFinite(advantageAbs)) {
        advantageAbs = Math.max(0, Number(comparison.deferAdvantage) || 0);
      }
      advantageLabel = TEXT.estimatedAdvantage(fmtMoney(advantageAbs));
    } else if (kind === "claim" || kind === "all_now") {
      title = rec?.label || TEXT.claimTitle;
      advantageAbs = Math.max(0, Number(allNowValue) - Number(laterValue) || 0);
      if (!Number.isFinite(advantageAbs) && comparison.deferAdvantage != null) {
        advantageAbs = Math.max(0, -Number(comparison.deferAdvantage));
      }
      advantageLabel = TEXT.estimatedAdvantage(fmtMoney(advantageAbs));
    } else if (rec?.label) {
      title = rec.label;
    }

    setText("verdict_label", title);

    const advNode = $("verdict_advantage");
    if (advNode) {
      if (kind === "close" || !Number.isFinite(advantageAbs)) {
        advNode.hidden = true;
      } else {
        advNode.hidden = false;
        advNode.textContent = advantageLabel;
      }
    }

    let sentence = TEXT.closeSentence;
    if (kind === "split") {
      sentence = "";
    } else if (kind === "defer" || kind === "all_later") {
      sentence = TEXT.deferSentence(laterYear, endpoint);
    } else if (kind === "claim" || kind === "all_now") {
      sentence = TEXT.claimSentence(
        deduction,
        nowYear,
        claimFv == null ? TEXT.notAvailable : fmtMoney(claimFv),
        laterYear,
        fmtMoney(laterValue),
        endpoint
      );
    }
    if (rec?.sentence && (kind === "close" || kind === "split")) {
      // Keep brief; split explanation lives in verdict_why.
      if (kind === "close") sentence = rec.sentence;
    }
    const sentenceNode = $("verdict_sentence");
    if (sentenceNode) {
      sentenceNode.hidden = !sentence;
      sentenceNode.textContent = sentence;
    }

    const alloc = $("verdict_allocation");
    if (alloc) {
      alloc.hidden = false;
      const claimAmt =
        kind === "split"
          ? optimization.optimal.claimNow
          : kind === "defer" || kind === "all_later"
            ? 0
            : inputs.deductionAmount;
      const carryAmt =
        kind === "split"
          ? optimization.optimal.carryForward
          : kind === "defer" || kind === "all_later"
            ? inputs.deductionAmount
            : 0;
      const claimLabel = IS_FR ? `Réclamer en ${nowYear}` : `Claim in ${nowYear}`;
      const carryLabel =
        carryAmt === 0
          ? IS_FR
            ? "Reporter"
            : "Carry forward"
          : IS_FR
            ? `Reporter vers ${laterYear}`
            : `Carry forward to ${laterYear}`;
      alloc.innerHTML = `
        <li><span>${claimLabel}</span><span>${fmtMoney(claimAmt)}</span></li>
        <li><span>${carryLabel}</span><span>${fmtMoney(carryAmt)}</span></li>
      `;
    }

    const why = $("verdict_why");
    if (why) {
      why.hidden = false;
      why.textContent = buildWhyCopy(
        result,
        kind === "all_now" ? "claim" : kind === "all_later" ? "defer" : kind
      );
    }
  }

  function renderEndpointSummary(result) {
    const { comparison, inputs, current, future } = result;
    const endpoint =
      comparison.comparisonEndpointLabel || inputs.comparisonEndpointLabel || "";
    setText("endpoint_label_note", TEXT.endpointNote(endpoint));
    setText("out_now_endpoint_label", TEXT.compareValueHeading(endpoint));
    setText("out_later_endpoint_label", TEXT.compareValueHeading(endpoint));

    const claimNow =
      comparison.claimNowValueAtComparisonDate ??
      current.valueAtComparisonDate ??
      comparison.claimNowFutureValue;
    const claimLater =
      comparison.claimLaterValueAtComparisonDate ??
      future.valueAtComparisonDate ??
      comparison.deferValue;
    const diff =
      comparison.differenceAtComparisonDate ??
      comparison.deferAdvantage ??
      (claimNow != null && claimLater != null ? claimLater - claimNow : null);

    setText(
      "out_claim_now_at_endpoint",
      claimNow == null ? TEXT.notAvailable : fmtMoney(claimNow)
    );
    setText(
      "out_claim_later_at_endpoint",
      claimLater == null ? TEXT.notAvailable : fmtMoney(claimLater)
    );
    setText(
      "out_endpoint_difference",
      diff == null ? TEXT.notAvailable : fmtSignedMoneyClean(diff)
    );
  }

  function renderScenarioBreakdown(result) {
    const { current, future, inputs } = result;
    const nowYear = inputs.taxYear;
    const laterYear = inputs.futureTaxYear;

    setText("breakdown_now_title", IS_FR ? `Réclamer en ${nowYear}` : `Claim in ${nowYear}`);
    setText(
      "breakdown_later_title",
      IS_FR ? `Réclamer en ${laterYear}` : `Claim in ${laterYear}`
    );
    setText("rate_now_label", TEXT.rateNow(nowYear));
    setText("rate_later_label", TEXT.rateLater(laterYear));

    setText("out_now_tax_saved", fmtMoney(current.taxSaved));
    setText("out_now_additional_benefits", fmtMoney(current.additionalBenefits));
    setText("out_now_nominal_economic", fmtMoney(current.nominalEconomicValue));
    setText(
      "out_now_value_at_endpoint",
      current.valueAtComparisonDate == null
        ? TEXT.notAvailable
        : fmtMoney(current.valueAtComparisonDate)
    );

    setText("out_later_tax_saved", fmtMoney(future.taxSaved));
    setText("out_later_additional_benefits", fmtMoney(future.additionalBenefits));
    setText("out_later_nominal_economic", fmtMoney(future.nominalEconomicValue));
    setText(
      "out_later_value_at_endpoint",
      future.valueAtComparisonDate == null
        ? TEXT.notAvailable
        : fmtMoney(future.valueAtComparisonDate)
    );

    setText("out_current_blended_rate", fmtPercent(current.blendedRate));
    setText("out_future_blended_rate", fmtPercent(future.blendedRate));
    setText(
      "out_break_even_return",
      result.comparison.breakEvenAnnualRate == null
        ? TEXT.notAvailable
        : fmtPercent(result.comparison.breakEvenAnnualRate)
    );

    const nowCwb = Number(current.cwbIncrease) || 0;
    const nowCcb = Number(current.ccbIncrease) || 0;
    const nowCgeb = Number(current.cgebIncrease) || 0;
    const laterCwb = Number(future.cwbIncrease) || 0;
    const laterCcb = Number(future.ccbIncrease) || 0;
    const laterCgeb = Number(future.cgebIncrease) || 0;
    const anyProgram =
      nowCwb > 0 || nowCcb > 0 || nowCgeb > 0 || laterCwb > 0 || laterCcb > 0 || laterCgeb > 0;

    setText("out_now_cwb", fmtMoney(nowCwb));
    setText("out_now_ccb", fmtMoney(nowCcb));
    setText("out_now_cgeb", fmtMoney(nowCgeb));
    setText("out_later_cwb", fmtMoney(laterCwb));
    setText("out_later_ccb", fmtMoney(laterCcb));
    setText("out_later_cgeb", fmtMoney(laterCgeb));
    setHidden("program_breakdown", !anyProgram);
  }

  function renderNotices(result) {
    const futureMeta = result.taxTables?.future;
    const projection = $("projection_warning");
    if (projection) {
      if (futureMeta?.projected) {
        projection.hidden = false;
        projection.textContent = TEXT.projectionNotice(
          futureMeta.year,
          fmtPercent(futureMeta.inflationRate ?? result.inputs.inflationRate)
        );
      } else {
        projection.hidden = true;
        projection.textContent = "";
      }
    }

    const benefits = result.benefits || {};
    const includedNode = $("benefits_included_notice");
    if (includedNode) {
      // Prefer localized UI copy; engine strings are English-only metadata.
      includedNode.textContent = TEXT.benefitsIncludedDefault;
    }

    const benefitProj = $("benefit_projection_notice");
    if (benefitProj) {
      if (benefits.projected && benefits.projectionDisclosure) {
        benefitProj.hidden = false;
        benefitProj.textContent = benefits.projectionDisclosure;
      } else {
        benefitProj.hidden = true;
        benefitProj.textContent = "";
      }
    }

    const hhNote = $("household_assumption_notice");
    if (hhNote) {
      hhNote.textContent = TEXT.householdAssumptionDefault;
    }

    const isQc = String(result.inputs.province || "").toUpperCase() === "QC";
    setHidden("quebec_notice", !isQc);

    setText(
      "out_future_table_source",
      futureMeta?.projected ? TEXT.projectedTable : TEXT.officialTable
    );
    setText("out_future_tax_year", String(result.inputs.futureTaxYear));
  }

  function resolveKind(result) {
    const opt = result.optimization;
    const rec = result.comparison?.recommendation;
    if (result.sameYearComparison || result.inputs?.yearsToWait === 0) {
      if (opt?.strategyKind === "split") return "split";
      if (rec?.tone === "defer") return "defer";
      if (rec?.tone === "claim") return "claim";
      return "close";
    }
    if (opt?.strategyKind === "split") return "split";
    if (opt?.strategyKind === "all_later") return "all_later";
    if (opt?.strategyKind === "all_now") return "all_now";
    if (rec?.tone === "defer") return "defer";
    if (rec?.tone === "claim") return "claim";
    if (rec?.tone === "neutral") return "close";
    return "all_now";
  }

  function renderValidationError(result) {
    const verdict = $("verdict_card");
    if (verdict) {
      verdict.classList.remove("claim", "defer", "neutral", "split");
      verdict.classList.add("neutral");
    }
    setText("verdict_label", TEXT.validationTitle);
    setText("verdict_sentence", result.error?.message || TEXT.validationSentence);
    clearStaleOutputs();
    renderWarnings(result.warnings || []);
  }

  function isUserFacingYearsInvalid(rawYears) {
    if (rawYears == null || String(rawYears).trim() === "") return "yearsRequired";
    const n = typeof rawYears === "number" ? rawYears : Number(String(rawYears).trim());
    if (!Number.isFinite(n)) return "yearsInvalid";
    if (!Number.isInteger(n)) return "fractionalYears";
    if (n < 1 || n > 40) return "yearsRange";
    return null;
  }

  function renderResult(result) {
    if (result.error) {
      renderValidationError(result);
      return;
    }

    updateDynamicLabels();
    const kind = resolveKind(result);
    renderHero(result, kind);
    renderEndpointSummary(result);
    renderScenarioBreakdown(result);
    renderComparison(result, kind);
    renderNotices(result);
    renderTaxTable(result);
    renderWarnings(result.warnings);
    renderFormula(result);
  }

  let timer = null;
  function scheduleCalculate() {
    updateDynamicLabels();
    clearTimeout(timer);
    timer = setTimeout(calculate, 150);
  }

  async function calculate() {
    const button = $("calculate_btn");
    if (button) button.disabled = true;

    try {
      const inputs = readInputs();
      const yearsError = isUserFacingYearsInvalid(inputs.yearsToWait);
      if (yearsError) {
        renderValidationError({
          error: {
            code: yearsError,
            field: "yearsToWait",
            raw: inputs.yearsToWait,
            message:
              yearsError === "fractionalYears"
                ? TEXT.warningFractionalYears
                : yearsError === "yearsRequired"
                  ? TEXT.warningYearsRequired
                  : yearsError === "yearsInvalid"
                    ? TEXT.warningYearsInvalid
                    : TEXT.warningYearsRange
          },
          warnings: [yearsError]
        });
        return;
      }
      const result = await computeDeductionTiming(inputs);
      renderResult(result);
    } catch (error) {
      console.error(error);
      setText("verdict_label", TEXT.calcUnavailable);
      setText("verdict_sentence", TEXT.calcUnavailableSentence);
      clearStaleOutputs();
    } finally {
      if (button) button.disabled = false;
    }
  }

  function attachEvents() {
    CORE_FIELDS.concat(HOUSEHOLD_FIELDS).forEach((id) => {
      const node = $(id);
      if (!node) return;
      const handler = () => {
        if (
          id === "marital_status" ||
          id === "number_of_children" ||
          id === "use_same_spouse_income_future"
        ) {
          syncHouseholdDisclosure();
        }
        scheduleCalculate();
      };
      node.addEventListener("input", handler);
      node.addEventListener("change", handler);
    });

    const button = $("calculate_btn");
    if (button) button.addEventListener("click", calculate);

    const resetBtn = $("reset_btn");
    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        restoreHouseholdDefaults();
        scheduleCalculate();
      });
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    populateControls();
    syncHouseholdDisclosure();
    hydrateFromUrl();
    syncHouseholdDisclosure();
    attachEvents();
    updateDynamicLabels();
    if ($("deduction_amount") && parseMoney($("deduction_amount").value) === 0) {
      $("deduction_amount").value = "8500";
    }
    calculate();
  });
})();
