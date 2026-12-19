import {
  fetchCalculatorManifest,
  loadCalculatorDataset,
  monthToOrdinal,
} from "../../lib/historical-data.js";
import {
  buildCsv,
  DEFAULTS,
  DEPLOYMENT_PRESETS,
  EQUITY_MARKETS,
  isLocaleMoneyInput,
  normalizeInputs,
  parseLocaleMoney,
  parseShareQuery,
  requiredExportIds,
  SCENARIO_PRESETS,
  serializeShareQuery,
  simulateScenario,
} from "./engine.js";
import { createCalcRunner } from "./calc-runner.js";

const IS_FR = /^fr/i.test(document.documentElement.lang || "");
const LOCALE = IS_FR ? "fr-CA" : "en-CA";

const TEXT = IS_FR
  ? {
      loading: "Calcul des fenêtres historiques…",
      invalidAmount: "Entrez un montant positif. Exemples : 10 000,50 ou 10000.50.",
      invalidRate: "Le taux annuel présumé doit être un pourcentage entre −50 % et 50 %.",
      invalidHorizon: "L'horizon d'évaluation ne peut pas être plus court que la période de déploiement.",
      invalidRange: "La plage de dates personnalisée est invalide. Le mois de fin doit suivre le mois de début.",
      corraUnavailable: "Le CORRA composé n'est pas disponible en dollars américains. Le rendement des bons du Trésor américains à un mois a été sélectionné.",
      ignoredUrl: "Certains paramètres d'adresse étaient invalides et n'ont pas été appliqués.",
      empty: "Aucune fenêtre historique complète pour ces paramètres.",
      lump: "Investissement forfaitaire",
      dca: "Investissement progressif",
      tie: "Égalité",
      wins: "gains historiques",
      of: "de",
      windows: "fenêtres",
      lossNominal: "Fréquence des pertes nominales : la valeur finale est sous le capital de départ.",
      lossReal: "Fréquence des pertes de pouvoir d'achat, en dollars du début de chaque fenêtre. Ce ne sont pas des dollars d'aujourd'hui.",
      cashZero: "Les liquidités non investies ne rapportent aucun intérêt. Hypothèse, pas une série historique.",
      cashAssumed: "Taux annuel effectif présumé sur les liquidités non investies. Hypothèse, pas une série historique.",
      cashCorra: "CORRA composé (indice officiel de la Banque du Canada), en dollars canadiens. Couverture beaucoup plus courte, à partir de juillet 2020. Ce n'est pas un compte d'épargne.",
      cashLibra: "Bons du Trésor canadiens à 3 mois (indice de recherche Libra), en dollars canadiens. Décembre 2024 et janvier 2025 sont absents et ne sont pas interpolés.",
      cashUs: "Bons du Trésor américains à un mois (Kenneth French). Rendements mensuels, pas des taux annualisés. La source sous-jacente passe à l'indice ICE BofA US 1-Month Treasury Bill en juin 2024.",
      reason: {
        fx_or_market_coverage: "La série boursière convertie en dollars canadiens n'offre pas une fenêtre continue.",
        market_coverage: "La série boursière sélectionnée ne couvre pas cette durée.",
        horizon_exceeds_history: "L'horizon demandé est plus long que l'historique continu disponible.",
        date_range: "La période historique choisie ne contient aucune fenêtre complète.",
        cpi_endpoints: "Les IPC de début ou de fin manquent pour les fenêtres autrement admissibles.",
        cash_coverage: "Des rendements de liquidités exigés pendant le déploiement sont manquants.",
        no_complete_window: "Aucune fenêtre ne réunit toutes les observations requises.",
      },
      recovery: {
        shorter_deployment: "Raccourcir le déploiement à 6 mois",
        shorter_horizon: "Évaluer à la fin du déploiement",
        expand_dates: "Utiliser tout l'historique",
        change_cash: "Utiliser un rendement de liquidités nul",
      },
      sampleNote: "Le nombre de fenêtres dépend du marché, de la devise, de l'inflation, des durées et des liquidités. Un changement de fréquence n'est pas attribuable seulement à l'hypothèse financière si l'échantillon change aussi.",
      advantageLump: (money, pct, capital) => `Sur les périodes historiques admissibles, l'avantage médian apparié du versement forfaitaire était de ${money}, soit ${pct} du capital initial de ${capital}.`,
      advantageDca: (money, pct, capital) => `Sur les périodes historiques admissibles, l'avantage médian apparié de l'investissement progressif était de ${money}, soit ${pct} du capital initial de ${capital}.`,
      advantageTie: "Sur les périodes historiques admissibles, la différence appariée médiane était une égalité.",
      copied: "Lien copié.",
      copyFailed: "Le lien n'a pas pu être copié.",
      nominal: "nominaux",
      real: "ajustés à l'inflation",
      deploymentEnd: "fin du déploiement",
      mostRecent: "Période admissible la plus récente",
      greatestLump: "Plus grand avantage forfaitaire",
      greatestDca: "Plus grand avantage progressif",
      noWinner: "Cette stratégie ne gagne dans aucune fenêtre de l'échantillon.",
      distributionNote: "Distribution des résultats historiques observés, pas une prévision.",
      advantageAxis: "Avantage en pourcentage du capital initial. Une valeur positive favorise le forfaitaire. Ce n'est pas le pourcentage dont un portefeuille dépasse l'autre.",
      loadError: "Les données historiques requises n'ont pas pu être chargées. Aucun résultat n'est affiché.",
      retry: "Réessayer",
      finalDeployMark: "Après la valorisation de fin de mois précédente · dernier versement au début du mois",
      capitalRef: "Capital initial",
    }
  : {
      loading: "Calculating historical windows…",
      invalidAmount: "Enter a positive amount. Examples: 10,000.50 or 10 000,50.",
      invalidRate: "The assumed annual cash return must be a percent from −50% to 50%.",
      invalidHorizon: "The evaluation horizon cannot be shorter than the deployment period.",
      invalidRange: "The custom date range is invalid. The ending month must be on or after the starting month.",
      corraUnavailable: "Compounded CORRA is not available for US dollars. US one-month Treasury bill returns were selected.",
      ignoredUrl: "Some address parameters were invalid and were not applied.",
      empty: "No complete historical window matches these settings.",
      lump: "Lump sum",
      dca: "DCA",
      tie: "Tie",
      wins: "historical wins",
      of: "of",
      windows: "windows",
      lossNominal: "Share of windows in which ending wealth was below the original capital.",
      lossReal: "Share of windows in which ending purchasing power was below the original capital, in the dollars of the start of that window. These are not today's dollars.",
      cashZero: "Undeployed cash earns no interest. This is an assumption, not a historical series.",
      cashAssumed: "Assumed effective annual return on undeployed cash. This is an assumption, not a historical series.",
      cashCorra: "Compounded CORRA (official Bank of Canada index), in Canadian dollars. Much shorter coverage, from July 2020. Not a retail savings account.",
      cashLibra: "Canadian 3-month Treasury bills (Libra research index), in Canadian dollars. December 2024 and January 2025 are missing and are not interpolated.",
      cashUs: "US one-month Treasury bills (Kenneth French). Monthly holding-period returns, not annualized yields. The underlying source changes to the ICE BofA US 1-Month Treasury Bill Index in June 2024.",
      reason: {
        fx_or_market_coverage: "The CAD-converted equity series does not contain a continuous window of this length.",
        market_coverage: "The selected equity series does not cover this length.",
        horizon_exceeds_history: "The requested horizon is longer than the continuous history available.",
        date_range: "The selected historical period contains no complete window.",
        cpi_endpoints: "Beginning or ending CPI is missing for windows that otherwise qualify.",
        cash_coverage: "A cash return required during deployment is missing.",
        no_complete_window: "No window has every required observation.",
      },
      recovery: {
        shorter_deployment: "Shorten deployment to 6 months",
        shorter_horizon: "Evaluate at the end of deployment",
        expand_dates: "Use all available history",
        change_cash: "Use a zero cash return",
      },
      sampleNote: "The window count depends on the market, currency, inflation, durations, and cash series. A change in win frequency is not explained by the financial assumption alone when the historical sample also changes.",
      advantageLump: (money, pct, capital) => `Across the eligible historical investment periods, the median paired lump-sum advantage was ${money}, equivalent to ${pct} of the initial ${capital}.`,
      advantageDca: (money, pct, capital) => `Across the eligible historical investment periods, the median paired DCA advantage was ${money}, equivalent to ${pct} of the initial ${capital}.`,
      advantageTie: "Across the eligible historical investment periods, the median paired difference was a tie.",
      copied: "Link copied.",
      copyFailed: "The link could not be copied.",
      nominal: "nominal",
      real: "inflation-adjusted",
      deploymentEnd: "end of deployment",
      mostRecent: "Most recent eligible period",
      greatestLump: "Greatest lump-sum advantage",
      greatestDca: "Greatest DCA advantage",
      noWinner: "This strategy does not win any window in the selected sample.",
      distributionNote: "Distribution of observed historical outcomes, not a forecast.",
      advantageAxis: "Advantage as a percentage of original capital. Positive values favour lump sum. This is not the percentage by which one portfolio exceeds the other.",
      loadError: "The required historical data could not be loaded. No results are shown.",
      retry: "Try again",
      finalDeployMark: "After prior month-end valuation · final tranche at month open",
      capitalRef: "Original capital",
    };

const state = {
  lastValidInvestment: DEFAULTS.initialCapital,
  lastValidCashPct: 0,
  amountValid: true,
  cashRateValid: true,
  result: null,
  loading: false,
  loadFailed: false,
  recalcGeneration: 0,
  scenarioStart: null,
  notice: "",
  manifest: null,
  datasets: {},
  runner: null,
};

function $(id) {
  return document.getElementById(id);
}

function cssVar(name, fallback) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function fmtMoney(value, currency, fractionDigits = null) {
  if (!Number.isFinite(value)) return "–";
  const digits = fractionDigits == null ? (Math.abs(value) >= 100 ? 0 : 2) : fractionDigits;
  return new Intl.NumberFormat(LOCALE, {
    style: "currency",
    currency: currency || "USD",
    currencyDisplay: "code",
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  }).format(value);
}

function fmtPctRatio(value) {
  if (!Number.isFinite(value)) return "–";
  return new Intl.NumberFormat(LOCALE, { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

function fmtNumber(value) {
  if (!Number.isFinite(value)) return "–";
  return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 }).format(value);
}

function formatMonth(ym) {
  if (!ym) return "–";
  const [year, month] = ym.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(LOCALE, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatInputAmount(value) {
  return value.toLocaleString(LOCALE, { maximumFractionDigits: 2 });
}

function cashBenchmark(inputs) {
  if (inputs.cashMode === "zero") return TEXT.cashZero;
  if (inputs.cashMode === "assumed_annual") return TEXT.cashAssumed;
  if (inputs.cashMode === "historical_corra") return TEXT.cashCorra;
  return inputs.currency === "CAD" ? TEXT.cashLibra : TEXT.cashUs;
}

function cashHeadlineLabel(inputs) {
  if (inputs.cashMode === "zero") return IS_FR ? "Rendement des liquidités nul" : "Zero cash returns";
  if (inputs.cashMode === "assumed_annual") {
    const pct = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 4 }).format(inputs.assumedAnnualCashReturn * 100);
    return IS_FR
      ? `Taux annuel présumé de ${pct} % sur les liquidités non investies`
      : `Assumed annual cash return of ${pct}%`;
  }
  if (inputs.cashMode === "historical_corra") {
    return IS_FR ? "CORRA composé historique" : "Historical CORRA compounded returns";
  }
  return inputs.currency === "CAD"
    ? (IS_FR ? "Bons du Trésor canadiens historiques" : "Historical Canadian Treasury bill returns")
    : (IS_FR ? "Bons du Trésor américains historiques" : "Historical US Treasury bill returns");
}

function invalidatePendingCalculation() {
  state.runner?.guard.begin();
  state.loading = false;
  state.loadFailed = false;
  state.result = null;
  setResultsPending(false);
  $("download_csv").disabled = true;
  $("results_stack").hidden = true;
  $("results_detail").hidden = true;
  $("dataset_disclosure").hidden = true;
}

function showRetryControl() {
  const actions = $("recovery_actions");
  if (!actions) return;
  actions.hidden = false;
  actions.innerHTML = "";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ghost-btn";
  button.textContent = TEXT.retry;
  button.addEventListener("click", () => {
    state.loadFailed = false;
    recalculate();
  });
  actions.appendChild(button);
}

function renderLoadError() {
  invalidatePendingCalculation();
  state.loadFailed = true;
  $("empty_state").hidden = true;
  setStatus(TEXT.loadError, true);
  showRetryControl();
}

function setStatus(message, isError) {
  const node = $("status_banner");
  if (!node) return;
  if (!message) {
    node.hidden = true;
    node.textContent = "";
    node.classList.remove("is-error");
    return;
  }
  node.hidden = false;
  node.textContent = message;
  node.classList.toggle("is-error", Boolean(isError));
}

function readRaw() {
  const cashPct = Number(String($("cash_annual_pct")?.value || "0").replace(/\s/g, "").replace(",", "."));
  return {
    marketId: $("market")?.value,
    currency: $("currency")?.value,
    inflationAdjusted: Boolean($("inflation_adjusted")?.checked),
    initialCapital: state.amountValid ? state.lastValidInvestment : null,
    deploymentMonths: Number($("deployment_months")?.value),
    evaluationMode: $("eval_custom")?.checked ? "custom" : "deployment_end",
    horizonMonths: Number($("horizon_months")?.value),
    cashMode: $("cash_mode")?.value,
    assumedAnnualCashReturn: Number.isFinite(cashPct) ? cashPct / 100 : NaN,
    periodPreset: $("period_preset")?.value,
    customStartMonth: $("custom_start")?.value,
    customEndMonth: $("custom_end")?.value,
    scenarioStartMonth: state.scenarioStart,
  };
}

function applyInputs(inputs) {
  if ($("market")) $("market").value = inputs.marketId;
  if ($("currency")) $("currency").value = inputs.currency;
  if ($("inflation_adjusted")) $("inflation_adjusted").checked = inputs.inflationAdjusted;
  if ($("initial_investment")) {
    state.lastValidInvestment = inputs.initialCapital;
    $("initial_investment").value = formatInputAmount(inputs.initialCapital);
    $("initial_investment").classList.remove("is-invalid");
  }
  if ($("deployment_months")) $("deployment_months").value = String(inputs.deploymentMonths);
  if ($("eval_custom")) $("eval_custom").checked = inputs.evaluationMode === "custom";
  if ($("eval_deployment")) $("eval_deployment").checked = inputs.evaluationMode !== "custom";
  if ($("horizon_months")) $("horizon_months").value = String(inputs.horizonMonths);
  if ($("cash_mode")) $("cash_mode").value = inputs.cashMode;
  if ($("cash_annual_pct")) {
    state.lastValidCashPct = inputs.assumedAnnualCashReturn * 100;
    $("cash_annual_pct").value = String(Number(state.lastValidCashPct.toFixed(6)));
  }
  if ($("period_preset")) $("period_preset").value = inputs.periodPreset;
  if ($("custom_start") && inputs.customStartMonth) $("custom_start").value = inputs.customStartMonth;
  if ($("custom_end") && inputs.customEndMonth) $("custom_end").value = inputs.customEndMonth;
  state.scenarioStart = inputs.scenarioStartMonth;
  syncConditionalFields();
  syncPresetPressed();
}

function syncConditionalFields() {
  const custom = $("period_preset")?.value === "custom";
  if ($("custom_dates")) $("custom_dates").hidden = !custom;
  const assumed = $("cash_mode")?.value === "assumed_annual";
  if ($("cash_annual_wrap")) $("cash_annual_wrap").hidden = !assumed;
  const customHorizon = Boolean($("eval_custom")?.checked);
  if ($("horizon_wrap")) $("horizon_wrap").hidden = !customHorizon;
  const corra = $("cash_mode")?.querySelector('option[value="historical_corra"]');
  const usd = $("currency")?.value === "USD";
  if (corra) corra.disabled = usd;
  if (usd && $("cash_mode")?.value === "historical_corra") {
    $("cash_mode").value = "historical_tbill";
    state.notice = TEXT.corraUnavailable;
  }
  if ($("cash_mode")?.value !== "assumed_annual") state.cashRateValid = true;
  const draft = normalizeInputs(readRaw());
  const label = $("cash_benchmark");
  if (label && draft.inputs) label.textContent = cashBenchmark(draft.inputs);
}

function syncPresetPressed() {
  const current = Number($("deployment_months")?.value);
  document.querySelectorAll("[data-deploy]").forEach((button) => {
    button.setAttribute("aria-pressed", String(Number(button.dataset.deploy) === current));
  });
}

function setResultsPending(pending) {
  for (const id of ["results_stack", "results_detail"]) {
    const el = $(id);
    if (!el) continue;
    el.classList.toggle("is-pending", pending);
    el.setAttribute("aria-busy", pending ? "true" : "false");
  }
}

function setShareUrl(inputs, { force = false } = {}) {
  if (!force && state.loading) return;
  const params = serializeShareQuery({ ...inputs, scenarioStartMonth: state.scenarioStart });
  const url = `${window.location.pathname}?${params.toString()}`;
  if (`${window.location.pathname}${window.location.search}` !== url) history.replaceState({}, "", url);
  document.querySelectorAll('a[href*="/historical-dca-vs-lump-sum"]').forEach((link) => {
    try {
      const next = new URL(link.getAttribute("href"), window.location.origin);
      if (next.pathname !== window.location.pathname) {
        next.search = window.location.search;
        link.href = next.pathname + next.search;
      }
    } catch {
      /* ignore malformed links */
    }
  });
  for (const id of ["lang-link-en", "lang-link-fr"]) {
    const link = document.getElementById(id);
    if (!link) continue;
    const next = new URL(link.getAttribute("href"), window.location.origin);
    next.search = window.location.search;
    link.href = `${next.pathname}${next.search}`;
  }
}

function csvEnabled(result) {
  const assumed = $("cash_mode")?.value === "assumed_annual";
  return Boolean(
    result?.ok
    && !result.summary?.emptySample
    && !state.loading
    && !state.loadFailed
    && state.amountValid
    && (!assumed || state.cashRateValid)
  );
}

async function ensureDatasets(inputs) {
  if (!state.manifest) state.manifest = await fetchCalculatorManifest();
  const ids = requiredExportIds(inputs);
  const loaded = {};
  for (const id of ids) {
    if (!state.datasets[id]) {
      state.datasets[id] = await loadCalculatorDataset(id, { manifest: state.manifest });
    }
    loaded[id] = state.datasets[id];
  }
  const market = EQUITY_MARKETS.find((row) => row.id === inputs.marketId) || EQUITY_MARKETS[0];
  return {
    equity: loaded[market.exportId],
    fx: loaded["calc-fx-usd-month-end"] || null,
    cpi: loaded[inputs.currency === "CAD" ? "calc-cpi-canada-monthly-index" : "calc-cpi-usa-monthly-index"] || null,
    cash: loaded[ids.find((id) => id.includes("tbill") || id.includes("risk-free") || id.includes("corra"))] || null,
  };
}

function populateMarkets() {
  const select = $("market");
  if (!select || select.options.length) return;
  for (const market of EQUITY_MARKETS) {
    const option = document.createElement("option");
    option.value = market.id;
    option.textContent = IS_FR ? market.nameFr : market.nameEn;
    if (market.default) option.selected = true;
    select.appendChild(option);
  }
}

function renderBlocked(normalized) {
  invalidatePendingCalculation();
  const code = normalized.error;
  if (code === "horizon_shorter_than_deployment") setStatus(TEXT.invalidHorizon, true);
  else if (code === "invalid_date_range") setStatus(TEXT.invalidRange, true);
  else if (code === "invalid_cash_rate") setStatus(TEXT.invalidRate, true);
  else if (code === "invalid_capital") setStatus(TEXT.invalidAmount, true);
  else setStatus(TEXT.empty, true);
  const box = $("empty_state");
  if (box) {
    box.hidden = false;
    box.textContent = "";
  }
}

function renderRecoveries(result) {
  const box = $("empty_state");
  const actions = $("recovery_actions");
  if (!box || !actions) return;
  box.hidden = false;
  const reasons = (result.reasons || []).map((id) => TEXT.reason[id] || id).join(" ");
  box.textContent = `${TEXT.empty} ${reasons}`;
  actions.hidden = false;
  actions.innerHTML = "";
  for (const id of result.recoveries || []) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost-btn";
    button.textContent = TEXT.recovery[id] || id;
    button.addEventListener("click", () => applyRecovery(id));
    actions.appendChild(button);
  }
}

function applyRecovery(id) {
  if (id === "shorter_deployment") $("deployment_months").value = "6";
  if (id === "shorter_horizon") {
    $("eval_deployment").checked = true;
    $("eval_custom").checked = false;
  }
  if (id === "expand_dates") $("period_preset").value = "all";
  if (id === "change_cash") $("cash_mode").value = "zero";
  syncConditionalFields();
  recalculate();
}

function renderHeadline(result) {
  const summary = result.summary;
  const inputs = result.inputs;
  const currency = inputs.currency;
  $("results_stack").hidden = false;
  $("empty_state").hidden = true;
  $("recovery_actions").hidden = true;
  const n = summary.validWindowCount;
  $("metric_lump_win").textContent = `${fmtPctRatio(summary.lumpWinFrequency)}`;
  $("metric_lump_win_note").textContent = `${fmtNumber(summary.lumpWins)} ${TEXT.of} ${fmtNumber(n)} ${TEXT.windows}`;
  $("metric_dca_win").textContent = `${fmtPctRatio(summary.dcaWinFrequency)}`;
  $("metric_dca_win_note").textContent = `${fmtNumber(summary.dcaWins)} ${TEXT.of} ${fmtNumber(n)} ${TEXT.windows}`;
  const tieCard = $("metric_tie_card");
  if (summary.ties > 0) {
    tieCard.hidden = false;
    $("metric_tie").textContent = fmtPctRatio(summary.tieFrequency);
    $("metric_tie_note").textContent = `${fmtNumber(summary.ties)} ${TEXT.of} ${fmtNumber(n)}`;
  } else {
    tieCard.hidden = true;
  }
  $("metric_lump_median").textContent = fmtMoney(summary.lump.median.endingValue, currency);
  $("metric_dca_median").textContent = fmtMoney(summary.dca.median.endingValue, currency);
  const advantage = summary.paired.median;
  const abs = Math.abs(advantage);
  const pct = fmtPctRatio(abs / inputs.initialCapital);
  const money = fmtMoney(abs, currency);
  const capitalDigits = Math.abs(inputs.initialCapital % 1) > 1e-8 ? 2 : 0;
  const capital = fmtMoney(inputs.initialCapital, currency, capitalDigits);
  let sentence = TEXT.advantageTie;
  if (advantage > inputs.initialCapital * 1e-12) sentence = TEXT.advantageLump(money, pct, capital);
  else if (advantage < -inputs.initialCapital * 1e-12) sentence = TEXT.advantageDca(money, pct, capital);
  $("advantage_sentence").textContent = sentence;
  $("metric_lump_loss").textContent = fmtPctRatio(summary.lump.lossFrequency);
  $("metric_dca_loss").textContent = fmtPctRatio(summary.dca.lossFrequency);
  $("metric_loss_note").textContent = inputs.inflationAdjusted ? TEXT.lossReal : TEXT.lossNominal;
  const marketName = IS_FR ? result.market.nameFr : result.market.nameEn;
  const horizonLabel = inputs.evaluationMode === "deployment_end"
    ? `${inputs.deploymentMonths} ${IS_FR ? "mois" : "months"} (${TEXT.deploymentEnd})`
    : `${inputs.horizonMonths} ${IS_FR ? "mois" : "months"}`;
  const cashLabel = cashHeadlineLabel(inputs);
  $("headline_context").textContent = [
    marketName,
    currency,
    inputs.inflationAdjusted ? TEXT.real : TEXT.nominal,
    `${IS_FR ? "déploiement" : "deployment"} ${inputs.deploymentMonths}`,
    horizonLabel,
    cashLabel,
    `${fmtNumber(n)} ${TEXT.windows}`,
    `${formatMonth(summary.firstStartMonth)} – ${formatMonth(summary.lastStartMonth)}`,
  ].join(" · ");
  $("sample_note").textContent = TEXT.sampleNote;
  const resultCash = $("result_cash_assumption");
  if (resultCash) resultCash.textContent = cashLabel;
  if ($("cash_benchmark")) $("cash_benchmark").textContent = cashBenchmark(inputs);
  $("market_source").textContent = IS_FR ? result.market.sourceFr : result.market.sourceEn;
  const coverage = result.coverage;
  $("market_history").textContent = coverage.equityFirst
    ? `${formatMonth(coverage.equityFirst)} – ${formatMonth(coverage.equityLast)} · ${fmtNumber(coverage.equityCount)}`
    : "";
  const disclosure = $("dataset_disclosure");
  const prints = $("dataset_fingerprints");
  const fp = result.fingerprints;
  if (disclosure) disclosure.hidden = false;
  prints.innerHTML = "";
  const labelMarket = IS_FR ? "Marché" : "Market";
  const labelCash = IS_FR ? "Liquidités" : "Cash";
  const labelFx = IS_FR ? "Change" : "FX";
  const labelCpi = IS_FR ? "IPC" : "CPI";
  for (const [label, datasetId, value] of [
    [labelMarket, fp.marketDatasetId, fp.marketFingerprint],
    [labelCash, fp.cashDatasetId, fp.cashDatasetId ? fp.cashFingerprint : null],
    [labelFx, fp.fxDatasetId, fp.fxDatasetId ? fp.fxFingerprint : null],
    [labelCpi, fp.cpiDatasetId, fp.cpiDatasetId ? fp.cpiFingerprint : null],
  ]) {
    if (!value) continue;
    const item = document.createElement("li");
    item.textContent = `${label} ${datasetId || ""} ${value}`.trim();
    prints.appendChild(item);
  }
}

function renderStats(result) {
  const body = $("stats_table_body");
  body.innerHTML = "";
  const currency = result.inputs.currency;
  const rows = [
    ["best", IS_FR ? "Meilleure valeur finale" : "Best ending value"],
    ["p90", IS_FR ? "90e centile" : "90th percentile"],
    ["p75", IS_FR ? "75e centile" : "75th percentile"],
    ["median", IS_FR ? "Médiane" : "Median"],
    ["p25", IS_FR ? "25e centile" : "25th percentile"],
    ["p10", IS_FR ? "10e centile" : "10th percentile"],
    ["worst", IS_FR ? "Pire valeur finale" : "Worst ending value"],
    ["mean", IS_FR ? "Moyenne" : "Mean ending value"],
  ];
  for (const [key, label] of rows) {
    const tr = document.createElement("tr");
    const lump = result.summary.lump[key];
    const dca = result.summary.dca[key];
    const lumpDate = lump.startMonth ? `${formatMonth(lump.startMonth)} → ${formatMonth(lump.endMonth)}` : "";
    const dcaDate = dca.startMonth ? `${formatMonth(dca.startMonth)} → ${formatMonth(dca.endMonth)}` : "";
    tr.innerHTML = `<th scope="row">${label}</th><td>${fmtMoney(lump.endingValue, currency)} ${lumpDate}</td><td>${fmtMoney(dca.endingValue, currency)} ${dcaDate}</td>`;
    body.appendChild(tr);
  }
  const loss = document.createElement("tr");
  loss.innerHTML = `<th scope="row">${IS_FR ? "Fréquence des pertes" : "Historical loss frequency"}</th><td>${fmtPctRatio(result.summary.lump.lossFrequency)}</td><td>${fmtPctRatio(result.summary.dca.lossFrequency)}</td>`;
  body.appendChild(loss);
  const paired = result.summary.paired;
  const lines = [];
  lines.push(`${IS_FR ? "Avantage apparié médian" : "Median paired advantage"}: ${fmtMoney(paired.median, currency)}`);
  lines.push(`${IS_FR ? "Avantage apparié moyen" : "Mean paired advantage"}: ${fmtMoney(paired.mean, currency)}`);
  lines.push(paired.greatestLumpAdvantage
    ? `${TEXT.greatestLump}: ${fmtMoney(paired.greatestLumpAdvantage.advantage, currency)} (${formatMonth(paired.greatestLumpAdvantage.startMonth)})`
    : `${TEXT.greatestLump}: ${TEXT.noWinner}`);
  lines.push(paired.greatestDcaAdvantage
    ? `${TEXT.greatestDca}: ${fmtMoney(Math.abs(paired.greatestDcaAdvantage.advantage), currency)} (${formatMonth(paired.greatestDcaAdvantage.startMonth)})`
    : `${TEXT.greatestDca}: ${TEXT.noWinner}`);
  $("paired_summary").textContent = lines.join(" · ");
}

function renderScenarioControls(result) {
  const select = $("scenario_start");
  const previous = state.scenarioStart;
  select.innerHTML = "";
  for (const row of result.windows) {
    const option = document.createElement("option");
    option.value = row.startMonth;
    option.textContent = formatMonth(row.startMonth);
    select.appendChild(option);
  }
  const eligible = new Set(result.windows.map((row) => row.startMonth));
  const preferred = eligible.has(previous) ? previous : result.summary.lastStartMonth;
  select.value = preferred;
  state.scenarioStart = preferred;
  const presets = $("scenario_presets");
  presets.innerHTML = "";
  const add = (label, month) => {
    if (!month || !eligible.has(month)) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost-btn";
    button.textContent = label;
    button.addEventListener("click", () => {
      select.value = month;
      onScenarioChange();
    });
    presets.appendChild(button);
  };
  add(TEXT.mostRecent, result.summary.lastStartMonth);
  add(TEXT.greatestLump, result.summary.paired.greatestLumpAdvantage?.startMonth);
  add(TEXT.greatestDca, result.summary.paired.greatestDcaAdvantage?.startMonth);
  for (const preset of SCENARIO_PRESETS) {
    add(IS_FR ? preset.labelFr : preset.labelEn, preset.id);
  }
}

function renderScenario(result) {
  const scenario = simulateScenario(result, state.scenarioStart, result.inputs.initialCapital);
  const node = $("scenario_summary");
  if (!scenario) {
    node.textContent = "";
    return;
  }
  const currency = result.inputs.currency;
  const winner = scenario.winner === "lump" ? TEXT.lump : scenario.winner === "dca" ? TEXT.dca : TEXT.tie;
  node.textContent = [
    `${IS_FR ? "Début" : "Start"} ${formatMonth(scenario.startMonth)}`,
    `${IS_FR ? "Dernier déploiement" : "Final deployment"} ${formatMonth(scenario.deploymentEndMonth)}`,
    `${IS_FR ? "Évaluation" : "Evaluation"} ${formatMonth(scenario.endMonth)}`,
    `${TEXT.lump} ${fmtMoney(scenario.lumpEnding, currency)}`,
    `${TEXT.dca} ${fmtMoney(scenario.dcaEnding, currency)}`,
    `${IS_FR ? "Écart" : "Difference"} ${fmtMoney(scenario.pairedAdvantage, currency)}`,
    winner,
  ].join(" · ");
  drawScenarioChart(result, scenario);
}

function niceStep(span, targetTicks = 5) {
  if (!Number.isFinite(span) || span <= 0) return 1;
  const rough = span / targetTicks;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const residual = rough / magnitude;
  let nice = 10;
  if (residual <= 1) nice = 1;
  else if (residual <= 2) nice = 2;
  else if (residual <= 5) nice = 5;
  return nice * magnitude;
}

function tickValues(min, max, targetTicks = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) return [min];
  const step = niceStep(max - min, targetTicks);
  const start = Math.ceil(min / step) * step;
  const ticks = [];
  for (let value = start; value <= max + step * 0.001; value += step) ticks.push(value);
  if (!ticks.length) ticks.push(min, max);
  return ticks;
}

function drawLightGrid(ctx, yTicks, mapY, left, right, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.35;
  for (const value of yTicks) {
    const y = mapY(value);
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
  }
  ctx.restore();
}

function chartTheme() {
  return {
    text: cssVar("--text", "#eef2f7"),
    muted: cssVar("--muted", "rgba(238,242,247,.72)"),
    accent: cssVar("--accent", "#d9b46a"),
    border: cssVar("--border", "rgba(238,242,247,.18)"),
    compare: "#7ea2c8",
    surface: cssVar("--surface", "#111"),
  };
}

function setupCanvas(canvas) {
  if (!canvas) return null;
  const ctx = canvas.getContext("2d");
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const width = Math.max(280, rect.width);
  const height = Math.max(220, rect.height);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height, pad: { top: 16, right: 64, bottom: 32, left: 72 } };
}

function drawAdvantageChart(result) {
  const canvas = $("chart_advantage");
  const setup = setupCanvas(canvas);
  const readout = $("chart_advantage_readout");
  if (!setup) return;
  const { ctx, width, height, pad } = setup;
  const theme = chartTheme();
  ctx.clearRect(0, 0, width, height);
  const windows = result.windows;
  const capital = result.inputs.initialCapital;
  const values = windows.map((row) => (row.lumpUnit - row.dcaUnit) * 100);
  let yMin = Math.min(0, ...values);
  let yMax = Math.max(0, ...values);
  if (yMin === yMax) {
    yMin -= 1;
    yMax += 1;
  }
  const padY = (yMax - yMin) * 0.08;
  yMin -= padY;
  yMax += padY;
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const t0 = monthToOrdinal(windows[0].startMonth);
  const t1 = monthToOrdinal(windows[windows.length - 1].startMonth);
  const span = Math.max(1, t1 - t0);
  const mapX = (month) => pad.left + ((monthToOrdinal(month) - t0) / span) * innerW;
  const mapY = (value) => pad.top + innerH - ((value - yMin) / (yMax - yMin)) * innerH;
  const yTicks = tickValues(yMin, yMax, 5);
  drawLightGrid(ctx, yTicks, mapY, pad.left, width - pad.right, theme.border);
  ctx.strokeStyle = theme.text;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(pad.left, mapY(0));
  ctx.lineTo(width - pad.right, mapY(0));
  ctx.stroke();
  ctx.fillStyle = theme.muted;
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  for (const tick of yTicks) {
    ctx.fillText(`${tick.toFixed(Math.abs(tick) < 10 ? 1 : 0)}%`, pad.left - 6, mapY(tick) + 4);
  }
  const points = [];
  let prev = null;
  ctx.lineWidth = 1.5;
  for (const row of windows) {
    const value = (row.lumpUnit - row.dcaUnit) * 100;
    const x = mapX(row.startMonth);
    const y = mapY(value);
    const contiguous = prev && monthToOrdinal(row.startMonth) === monthToOrdinal(prev.startMonth) + 1;
    ctx.strokeStyle = value >= 0 ? theme.accent : theme.compare;
    ctx.setLineDash(value >= 0 ? [] : [5, 4]);
    ctx.beginPath();
    if (contiguous) {
      const prevValue = (prev.lumpUnit - prev.dcaUnit) * 100;
      ctx.moveTo(mapX(prev.startMonth), mapY(prevValue));
      ctx.lineTo(x, y);
      ctx.stroke();
    } else {
      ctx.fillStyle = value >= 0 ? theme.accent : theme.compare;
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.setLineDash([]);
    points.push({ x, y, row, value });
    prev = row;
  }
  const mark = (extreme, downward) => {
    if (!extreme) return;
    const x = mapX(extreme.startMonth);
    const y = mapY((result.windows.find((row) => row.startMonth === extreme.startMonth).lumpUnit
      - result.windows.find((row) => row.startMonth === extreme.startMonth).dcaUnit) * 100);
    ctx.fillStyle = theme.text;
    ctx.beginPath();
    if (downward) {
      ctx.moveTo(x, y + 7);
      ctx.lineTo(x - 5, y - 3);
      ctx.lineTo(x + 5, y - 3);
    } else {
      ctx.moveTo(x, y - 7);
      ctx.lineTo(x - 5, y + 3);
      ctx.lineTo(x + 5, y + 3);
    }
    ctx.fill();
  };
  mark(result.summary.paired.greatestLumpAdvantage, false);
  mark(result.summary.paired.greatestDcaAdvantage, true);
  ctx.fillStyle = theme.muted;
  ctx.textAlign = "center";
  const xLabelMonths = windows.length <= 2
    ? windows.map((row) => row.startMonth)
    : [windows[0].startMonth, windows[Math.floor(windows.length / 2)].startMonth, windows[windows.length - 1].startMonth];
  for (const month of xLabelMonths) {
    ctx.fillText(formatMonth(month), mapX(month), height - 8);
  }
  canvas._hdca = { points, readout, kind: "advantage", capital, currency: result.inputs.currency };
  if (readout) {
    readout.textContent = `${TEXT.advantageAxis} ${IS_FR ? "Dénominateur :" : "Denominator:"} ${TEXT.capitalRef}.`;
  }
}

function drawDistributionChart(result) {
  const canvas = $("chart_distribution");
  const setup = setupCanvas(canvas);
  if (!setup) return;
  const { ctx, width, height, pad } = setup;
  const theme = chartTheme();
  ctx.clearRect(0, 0, width, height);
  const currency = result.inputs.initialCapital;
  const lump = result.summary.lump;
  const dca = result.summary.dca;
  const values = [lump.worst.endingValue, lump.best.endingValue, dca.worst.endingValue, dca.best.endingValue, result.inputs.initialCapital];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const innerW = width - pad.left - pad.right;
  const mapX = (value) => pad.left + ((value - min) / span) * innerW;
  const rows = [
    { label: TEXT.lump, stat: lump, y: pad.top + 48 },
    { label: TEXT.dca, stat: dca, y: pad.top + 118 },
  ];
  const capitalX = mapX(result.inputs.initialCapital);
  ctx.strokeStyle = theme.text;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(capitalX, pad.top);
  ctx.lineTo(capitalX, height - pad.bottom);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = theme.muted;
  ctx.font = "10px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(TEXT.capitalRef, capitalX, pad.top + 10);
  for (const row of rows) {
    const s = row.stat;
    ctx.strokeStyle = theme.muted;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(mapX(s.worst.endingValue), row.y);
    ctx.lineTo(mapX(s.best.endingValue), row.y);
    ctx.stroke();
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(mapX(s.p10.endingValue), row.y);
    ctx.lineTo(mapX(s.p90.endingValue), row.y);
    ctx.stroke();
    ctx.fillStyle = theme.text;
    ctx.beginPath();
    ctx.arc(mapX(s.median.endingValue), row.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = "12px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(row.label, 8, row.y - 16);
  }
  ctx.fillStyle = theme.muted;
  ctx.textAlign = "center";
  ctx.font = "11px sans-serif";
  const moneyTicks = tickValues(min, max, 4);
  for (const tick of moneyTicks) {
    ctx.fillText(fmtMoney(tick, result.inputs.currency, 0), mapX(tick), height - 8);
  }
  const readout = $("chart_distribution_readout");
  if (readout) {
    readout.textContent = `${TEXT.distributionNote} ${TEXT.lump} ${fmtMoney(lump.median.endingValue, result.inputs.currency)}; ${TEXT.dca} ${fmtMoney(dca.median.endingValue, result.inputs.currency)}.`;
  }
  void currency;
}

function drawScenarioChart(result, scenario) {
  const canvas = $("chart_scenario");
  const setup = setupCanvas(canvas);
  if (!setup || !scenario?.path?.length) return;
  const { ctx, width, height, pad } = setup;
  const theme = chartTheme();
  ctx.clearRect(0, 0, width, height);
  const path = scenario.path;
  const finite = path.flatMap((point) => [point.lumpWealth, point.dcaWealth, point.cash].filter((value) => Number.isFinite(value)));
  let min = Math.min(...finite, result.inputs.initialCapital);
  let max = Math.max(...finite, result.inputs.initialCapital);
  if (min === max) max = min + 1;
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const mapX = (index) => pad.left + (index / Math.max(1, path.length - 1)) * innerW;
  const mapY = (value) => pad.top + innerH - ((value - min) / (max - min)) * innerH;
  const strokeSeries = (pick, color, dash) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.setLineDash(dash);
    let open = false;
    ctx.beginPath();
    path.forEach((point, index) => {
      const value = pick(point);
      if (!Number.isFinite(value)) {
        open = false;
        return;
      }
      const x = mapX(index);
      const y = mapY(value);
      if (!open) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      open = true;
    });
    ctx.stroke();
    ctx.setLineDash([]);
  };
  const yTicks = tickValues(min, max, 5);
  drawLightGrid(ctx, yTicks, mapY, pad.left, width - pad.right, theme.border);
  ctx.fillStyle = theme.muted;
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  for (const tick of yTicks) {
    ctx.fillText(fmtMoney(tick, result.inputs.currency, 0), pad.left - 6, mapY(tick) + 4);
  }
  strokeSeries((point) => point.cash, theme.muted, [2, 3]);
  strokeSeries((point) => point.lumpWealth, theme.accent, []);
  strokeSeries((point) => point.dcaWealth, theme.compare, [6, 4]);
  const deployIndex = path.findIndex((point) => point.month === scenario.deploymentEndMonth && point.point === "month_end");
  if (deployIndex > 0) {
    const priorMonthEndX = mapX(deployIndex - 1);
    const finalMonthEndX = mapX(deployIndex);
    const markerX = priorMonthEndX + Math.max(1, (finalMonthEndX - priorMonthEndX) * 0.04);
    ctx.strokeStyle = theme.text;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(markerX, pad.top);
    ctx.lineTo(markerX, height - pad.bottom);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = theme.muted;
    ctx.font = "10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(TEXT.finalDeployMark, markerX, pad.top + 10);
  }
  ctx.fillStyle = theme.muted;
  ctx.font = "11px sans-serif";
  ctx.textAlign = "center";
  const midIndex = Math.floor((path.length - 1) / 2);
  for (const index of [...new Set([0, midIndex, path.length - 1])]) {
    ctx.fillText(formatMonth(path[index].month), mapX(index), height - 8);
  }
  canvas._hdca = { path, mapX, kind: "scenario", currency: result.inputs.currency, readout: $("chart_scenario_readout") };
}

function describeAdvantage(point, currency, capital) {
  const row = point.row;
  const lump = row.lumpUnit * capital;
  const dca = row.dcaUnit * capital;
  const winner = row.winner === "lump" ? TEXT.lump : row.winner === "dca" ? TEXT.dca : TEXT.tie;
  return [
    formatMonth(row.startMonth),
    formatMonth(row.endMonth),
    `${TEXT.lump} ${fmtMoney(lump, currency)}`,
    `${TEXT.dca} ${fmtMoney(dca, currency)}`,
    fmtMoney(lump - dca, currency),
    `${point.value.toFixed(2)}%`,
    winner,
  ].join(" · ");
}

function pointerIndex(canvas, event) {
  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const data = canvas._hdca;
  if (!data) return -1;
  if (data.kind === "scenario" && data.path?.length) {
    let best = 0;
    let bestDist = Infinity;
    data.path.forEach((point, index) => {
      const dist = Math.abs(data.mapX(index) - x);
      if (dist < bestDist) {
        best = index;
        bestDist = dist;
      }
    });
    return best;
  }
  if (!data.points?.length) return -1;
  let best = 0;
  let bestDist = Infinity;
  data.points.forEach((point, index) => {
    const dist = Math.abs(point.x - x);
    if (dist < bestDist) {
      best = index;
      bestDist = dist;
    }
  });
  return best;
}

function bindChartPointer(canvas) {
  if (!canvas) return;
  canvas.tabIndex = 0;
  let index = 0;
  const show = (next) => {
    const data = canvas._hdca;
    if (!data) return;
    if (data.kind === "advantage" && data.points[next]) {
      index = next;
      data.readout.textContent = describeAdvantage(data.points[next], data.currency, data.capital);
    } else if (data.kind === "scenario" && data.path?.[next]) {
      index = next;
      const point = data.path[next];
      data.readout.textContent = [
        formatMonth(point.month),
        Number.isFinite(point.lumpWealth) ? `${TEXT.lump} ${fmtMoney(point.lumpWealth, data.currency)}` : (IS_FR ? "IPC manquant" : "CPI missing"),
        Number.isFinite(point.dcaWealth) ? `${TEXT.dca} ${fmtMoney(point.dcaWealth, data.currency)}` : "",
        Number.isFinite(point.cash) ? `${IS_FR ? "Liquidités" : "Cash"} ${fmtMoney(point.cash, data.currency)}` : "",
      ].filter(Boolean).join(" · ");
    }
  };
  canvas.addEventListener("pointermove", (event) => show(pointerIndex(canvas, event)));
  canvas.addEventListener("pointerdown", (event) => show(pointerIndex(canvas, event)));
  canvas.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const max = (canvas._hdca?.points?.length || canvas._hdca?.path?.length || 1) - 1;
    show(Math.min(max, Math.max(0, index + delta)));
  });
}

function renderResult(result) {
  $("download_csv").disabled = !csvEnabled(result);
  if (!result?.ok || result.summary?.emptySample) {
    $("results_stack").hidden = true;
    $("results_detail").hidden = true;
    if (result?.inputs) setShareUrl(result.inputs);
    $("recovery_actions").hidden = false;
    renderRecoveries(result || { reasons: ["no_complete_window"], recoveries: [] });
    return;
  }
  $("results_stack").hidden = false;
  $("results_detail").hidden = false;
  $("empty_state").hidden = true;
  $("recovery_actions").hidden = true;
  renderHeadline(result);
  renderStats(result);
  renderScenarioControls(result);
  renderScenario(result);
  drawAdvantageChart(result);
  drawDistributionChart(result);
  setShareUrl(result.inputs, { force: true });
}

async function recalculate() {
  const generation = ++state.recalcGeneration;
  syncConditionalFields();
  syncPresetPressed();
  if (!state.amountValid) {
    invalidatePendingCalculation();
    setStatus(TEXT.invalidAmount, true);
    $("recovery_actions").hidden = true;
    return;
  }
  const deployment = Number($("deployment_months")?.value);
  if (!Number.isInteger(deployment) || deployment < 1 || deployment > 60) {
    invalidatePendingCalculation();
    setStatus(IS_FR ? "Le déploiement doit être un nombre entier de mois entre 1 et 60." : "Deployment must be a whole number of months from 1 to 60.", true);
    $("recovery_actions").hidden = true;
    return;
  }
  if ($("eval_custom")?.checked) {
    const horizon = Number($("horizon_months")?.value);
    if (!Number.isInteger(horizon) || horizon < deployment || horizon > 480) {
      invalidatePendingCalculation();
      setStatus(horizon < deployment ? TEXT.invalidHorizon : (IS_FR ? "L'horizon doit être un nombre entier de mois, au plus 480." : "The horizon must be a whole number of months, at most 480."), true);
      $("recovery_actions").hidden = true;
      return;
    }
  }
  if ($("cash_mode")?.value === "assumed_annual" && !state.cashRateValid) {
    invalidatePendingCalculation();
    setStatus(TEXT.invalidRate, true);
    $("recovery_actions").hidden = true;
    return;
  }
  const normalized = normalizeInputs(readRaw());
  if (!normalized.ok) {
    renderBlocked(normalized);
    setShareUrl(normalized.inputs);
    $("recovery_actions").hidden = true;
    return;
  }
  state.loadFailed = false;
  if (state.notice) setStatus(state.notice, false);
  $("recovery_actions").hidden = true;
  state.loading = true;
  setResultsPending(true);
  $("download_csv").disabled = true;
  if (!state.notice) setStatus(TEXT.loading, false);
  try {
    const outcome = await state.runner.run(normalized.inputs, {
      onCacheHit() {
        if (generation !== state.recalcGeneration) return;
        state.loading = false;
        setResultsPending(false);
        if (!state.notice) setStatus("", false);
        $("download_csv").disabled = true;
      },
      onLoading() {
        if (generation !== state.recalcGeneration) return;
        state.loading = true;
        setResultsPending(true);
        $("download_csv").disabled = true;
        if (!state.notice) setStatus(TEXT.loading, false);
      },
    });
    if (outcome.stale || generation !== state.recalcGeneration) return;
    state.loading = false;
    setResultsPending(false);
    if (outcome.loadError) {
      renderLoadError();
      return;
    }
    state.result = outcome.result;
    if (!state.notice) setStatus("", false);
    state.notice = "";
    renderResult(outcome.result);
  } catch (error) {
    console.error(error);
    if (generation !== state.recalcGeneration) return;
    renderLoadError();
  } finally {
    if (generation === state.recalcGeneration && state.loading) {
      state.loading = false;
      setResultsPending(false);
    }
  }
}

function onScenarioChange() {
  if (state.loading) return;
  state.scenarioStart = $("scenario_start")?.value || state.scenarioStart;
  if (state.result?.ok) {
    renderScenario(state.result);
    setShareUrl(state.result.inputs);
  }
}

function downloadCsvFile() {
  if (!csvEnabled(state.result)) return;
  const csv = buildCsv(state.result);
  if (!csv) return;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  window.__TLM_DCA_LAST_CSV = csv;
  window.__TLM_DCA_LAST_URL = url;
  const link = document.createElement("a");
  link.href = url;
  link.download = "historical-dca-vs-lump-sum.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function init() {
  populateMarkets();
  state.runner = createCalcRunner(ensureDatasets);
  const parsed = parseShareQuery(window.location.search);
  const normalized = normalizeInputs({ ...DEFAULTS, ...parsed.raw });
  applyInputs(normalized.inputs);
  const shareWarnings = [...parsed.warnings, ...normalized.notices.filter((code) =>
    ["invalid_market", "invalid_currency", "invalid_eval", "invalid_start", "invalid_end", "invalid_cash_rate", "invalid_cash_mode", "invalid_capital", "invalid_deployment", "invalid_horizon", "invalid_period", "ignored_cash_annual_pct"].includes(code)
  )];
  if (shareWarnings.length || normalized.notices.includes("corra_unavailable_usd")) {
    if (normalized.notices.includes("corra_unavailable_usd")) state.notice = TEXT.corraUnavailable;
    else if (shareWarnings.length) state.notice = TEXT.ignoredUrl;
  }
  const inputs = ["market", "currency", "inflation_adjusted", "deployment_months", "horizon_months", "cash_mode", "cash_annual_pct", "period_preset", "custom_start", "custom_end"];
  for (const id of inputs) {
    $(id)?.addEventListener("change", () => recalculate());
    $(id)?.addEventListener("input", () => {
      if (id === "deployment_months" || id === "horizon_months") recalculate();
    });
  }
  $("initial_investment")?.addEventListener("input", () => {
    const raw = $("initial_investment").value.trim();
    if (isLocaleMoneyInput(raw)) {
      state.amountValid = true;
      state.lastValidInvestment = parseLocaleMoney(raw);
      $("initial_investment").classList.remove("is-invalid");
      recalculate();
    } else {
      state.amountValid = false;
      invalidatePendingCalculation();
      $("initial_investment").classList.add("is-invalid");
      setStatus(TEXT.invalidAmount, true);
      $("recovery_actions").hidden = true;
    }
  });
  $("initial_investment")?.addEventListener("blur", () => {
    if (!state.amountValid) {
      state.amountValid = true;
      $("initial_investment").value = formatInputAmount(state.lastValidInvestment);
      $("initial_investment").classList.remove("is-invalid");
      recalculate();
    } else {
      $("initial_investment").value = formatInputAmount(state.lastValidInvestment);
    }
  });
  $("cash_annual_pct")?.addEventListener("input", () => {
    if ($("cash_mode")?.value !== "assumed_annual") {
      state.cashRateValid = true;
      return;
    }
    const pct = Number(String($("cash_annual_pct").value).replace(/\s/g, "").replace(",", "."));
    state.cashRateValid = Number.isFinite(pct) && pct >= -50 && pct <= 50;
    $("cash_annual_pct").classList.toggle("is-invalid", !state.cashRateValid);
    recalculate();
  });
  $("eval_deployment")?.addEventListener("change", () => recalculate());
  $("eval_custom")?.addEventListener("change", () => recalculate());
  document.querySelectorAll("[data-deploy]").forEach((button) => {
    button.addEventListener("click", () => {
      $("deployment_months").value = button.dataset.deploy;
      recalculate();
    });
  });
  $("scenario_start")?.addEventListener("change", onScenarioChange);
  $("download_csv")?.addEventListener("click", downloadCsvFile);
  $("copy_result_link_btn")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setStatus(TEXT.copied, false);
    } catch {
      setStatus(TEXT.copyFailed, true);
    }
  });
  bindChartPointer($("chart_advantage"));
  bindChartPointer($("chart_scenario"));
  window.addEventListener("resize", () => {
    if (state.result?.ok) {
      drawAdvantageChart(state.result);
      drawDistributionChart(state.result);
      renderScenario(state.result);
    }
  });
  new MutationObserver(() => {
    if (state.result?.ok) {
      drawAdvantageChart(state.result);
      drawDistributionChart(state.result);
      renderScenario(state.result);
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const header = document.getElementById("site-header");
  if (header) {
    new MutationObserver(() => {
      if (!state.loading && state.result?.inputs) setShareUrl(state.result.inputs);
    }).observe(header, { childList: true, subtree: true });
  }
  recalculate();
}

init();
