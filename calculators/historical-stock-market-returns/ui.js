import {
  fetchCalculatorManifest,
  loadCalculatorDataset,
} from "/lib/historical-data.js";
import {
  buildCsv,
  computeHistoricalReturns,
  DEFAULTS,
  EQUITY_MARKETS,
  HORIZON_REFERENCE_YEARS,
  marketById,
  headlineLossFrequencyDisplay,
  isLocaleMoneyInput,
  normalizeInputs,
  parseLocaleMoney,
  parseShareQuery,
  primaryWindowCount,
  requiredDatasets,
  rescaleResult,
  serializeShareQuery,
} from "./engine.js";
import { createCalcRunner } from "./calc-runner.js";

const $ = (id) => document.getElementById(id);
const IS_FR = (document.documentElement.lang || "").toLowerCase().startsWith("fr");
const LOCALE = IS_FR ? "fr-CA" : "en-CA";
const PAGE_SIZE = 25;

const TEXT = IS_FR
  ? {
      loading: "Chargement des données historiques…",
      loadError: "Impossible de charger les données historiques requises. Aucun résultat n'est affiché.",
      noWindows: "Aucune fenêtre de placement historique complète n'est disponible pour cette combinaison d'entrées.",
      noLosses: "Aucune perte observée dans l'échantillon historique disponible.",
      noLossesNote: "L'absence de perte dans cet échantillon historique n'implique pas qu'une perte future soit impossible.",
      comparisonDisabled: "Sans comparaison",
      usdNominal: "USD nominal",
      usdReal: "USD rajusté à l'inflation",
      cadNominal: "CAD nominal",
      cadReal: "CAD rajusté à l'inflation",
      sourceHistory: (first, last, count) =>
        `Observations mensuelles disponibles : ${first} à ${last} (${count} mois).`,
      usable: (first, last, count) =>
        `Fenêtres utilisables : début ${first} à ${last}. ${count} fenêtres valides.`,
      sampleChanged:
        "La comparaison restreint l'échantillon aux fenêtres historiques valides pour les deux perspectives. Les résultats principaux peuvent donc changer lorsque la comparaison change.",
      lossChart: "Fréquence historique des pertes selon la période de détention",
      shortfallChart: (pct) =>
        `Fréquence historique des rendements annualisés inférieurs à ${pct} selon la période de détention`,
      distChart: "Distribution historique des rendements annualisés selon la période de détention",
      rollChart: "Résultats historiques glissants pour la période de détention choisie",
      distExplain:
        "Les bandes décrivent des résultats historiques observés. Ce ne sont pas des intervalles de confiance ni des prévisions.",
      lossExplain:
        "La fréquence historique n'est pas une probabilité prospective. Les fenêtres qui se chevauchent ne sont pas des observations indépendantes.",
      currencyNote:
        "Un montant de départ identique en CAD et en USD représente deux placements hypothétiques distincts, non un même capital converti.",
      realValueNote:
        "Les valeurs finales rajustées à l'inflation sont exprimées en pouvoir d'achat des dollars du début de chaque fenêtre, et non automatiquement en dollars d'aujourd'hui.",
      copied: "Lien copié.",
      copyFail: "Impossible de copier le lien.",
      csvDownloaded: "CSV téléchargé.",
      page: (page, pages, n) => `Page ${page} sur ${pages} · ${n} fenêtres`,
      bestWorst: (kind, start, end) => `${kind} : ${start} → ${end}`,
      interpolated: "Les percentiles interpolés ne correspondent pas nécessairement à une fenêtre historique particulière.",
      tooltipDist: (years, n) => `${years} ans · ${n} fenêtres historiques`,
      below: "sous le seuil",
      of: "sur",
      windows: "fenêtres",
      primary: "Principal",
      comparison: "Comparaison",
      unavailable: "Non disponible",
      horizonUnavailable: (y, available) =>
        `Aucune fenêtre complète de ${y} ans pour la période et les perspectives choisies. Périodes prises en charge : ${available.join(", ")} ans.`,
      invalidRange: "La plage de dates ne contient aucun rendement mensuel d'actions valide.",
      insufficientHistory: "Historique insuffisant pour cette combinaison de période et de perspectives.",
      noValidWindows: "Aucune fenêtre de placement valide pour les paramètres actuels.",
      recoveryUse: (y) => `Utiliser ${y} ans`,
      fingerprints: "Empreintes des jeux de données",
      interpolatedEnding: "Valeur finale correspondant au rendement de ce centile (interpolé).",
      zeroLossQual: "Aucune perte observée dans l'échantillon disponible.",
      chartUnavailable: "indisponible",
      invalidAmount: "Montant invalide. Restauré au dernier montant valide.",
      lossFrequencyLabel: "Fréquence historique des pertes",
      shortfallMeta: (pct, primary, comparison) =>
        `Fréquence sous ${pct} : ${primary}${comparison != null ? ` · comparaison ${comparison}` : ""}`,
    }
  : {
      loading: "Loading historical data…",
      loadError: "The required historical data could not be loaded. No results are shown.",
      noWindows: "No complete historical investment windows are available for this combination of inputs.",
      noLosses: "No losses observed in the available historical sample.",
      noLossesNote: "No observed historical loss does not imply that future losses are impossible.",
      comparisonDisabled: "None",
      usdNominal: "USD nominal",
      usdReal: "USD inflation-adjusted",
      cadNominal: "CAD nominal",
      cadReal: "CAD inflation-adjusted",
      sourceHistory: (first, last, count) =>
        `Available monthly observations: ${first} to ${last} (${count} months).`,
      usable: (first, last, count) =>
        `Usable windows start ${first} through ${last}. ${count} valid windows.`,
      sampleChanged:
        "Comparison restricts the sample to historical windows that are valid in both perspectives. Primary results can therefore change when comparison settings change.",
      lossChart: "Historical loss frequency by holding period",
      shortfallChart: (pct) =>
        `Historical frequency of annualized returns below ${pct} by holding period`,
      distChart: "Historical annualized-return distribution by holding period",
      rollChart: "Rolling historical outcomes for the selected holding period",
      distExplain:
        "Percentile bands describe observed historical outcomes. They are not confidence intervals or forecasts of future returns.",
      lossExplain:
        "Historical frequency is not a forward-looking probability. Overlapping windows are not independent observations.",
      currencyNote:
        "The same numerical starting amount in CAD and USD represents two separately denominated hypothetical investments, not one converted capital amount.",
      realValueNote:
        "Inflation-adjusted ending values are purchasing power in the dollars of the beginning of each investment window, not automatically today's dollars.",
      copied: "Link copied.",
      copyFail: "Could not copy the link.",
      csvDownloaded: "CSV downloaded.",
      page: (page, pages, n) => `Page ${page} of ${pages} · ${n} windows`,
      bestWorst: (kind, start, end) => `${kind}: ${start} → ${end}`,
      interpolated: "Interpolated percentiles do not necessarily correspond to a particular historical window.",
      tooltipDist: (years, n) => `${years}-year holding period · ${n} historical windows`,
      below: "below threshold",
      of: "of",
      windows: "windows",
      primary: "Primary",
      comparison: "Comparison",
      unavailable: "Unavailable",
      horizonUnavailable: (y, available) =>
        `No complete ${y}-year windows for the selected period and return perspectives. Supported horizons here: ${available.join(", ")} years.`,
      invalidRange: "The selected date range contains no valid monthly equity returns.",
      insufficientHistory: "Insufficient history for this period and return-perspective combination.",
      noValidWindows: "No valid investment windows for the current settings.",
      recoveryUse: (y) => `Use ${y} years`,
      fingerprints: "Dataset fingerprints",
      interpolatedEnding: "Ending value for that percentile return (interpolated).",
      zeroLossQual: "No losses observed in the available sample.",
      chartUnavailable: "unavailable",
      invalidAmount: "Invalid amount. Restored to the last valid value.",
      shortfallMeta: (pct, primary, comparison) =>
        `Below ${pct} frequency: ${primary}${comparison != null ? ` · comparison ${comparison}` : ""}`,
    };

const state = {
  manifest: null,
  datasets: {},
  result: null,
  lastComputeKey: null,
  page: 1,
  loading: false,
  calcToken: 0,
  recalcGeneration: 0,
  lastValidInvestment: DEFAULTS.initialInvestment,
};

const calcRunner = createCalcRunner(async (inputs) => ensureDatasets(inputs));

function cssVar(name, fallback) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function fmtPercent(decimal, digits = 2) {
  if (!Number.isFinite(decimal)) return "–";
  const pct = (decimal * 100).toLocaleString(LOCALE, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return IS_FR ? `${pct} %` : `${pct}%`;
}

function fmtMoney(value, currency) {
  if (!Number.isFinite(value)) return "–";
  return value.toLocaleString(LOCALE, {
    style: "currency",
    currency: currency || "USD",
    currencyDisplay: "code",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

function fmtNumber(value, digits = 0) {
  if (!Number.isFinite(value)) return "–";
  return value.toLocaleString(LOCALE, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function perspectiveLabel(id) {
  if (id === "usd_nominal") return TEXT.usdNominal;
  if (id === "usd_real") return TEXT.usdReal;
  if (id === "cad_nominal") return TEXT.cadNominal;
  if (id === "cad_real") return TEXT.cadReal;
  return TEXT.comparisonDisabled;
}

function formatInvestmentInput(value) {
  if (!Number.isFinite(value)) return "";
  return value.toLocaleString(LOCALE, { maximumFractionDigits: 2 });
}

function readInputs() {
  const inputEl = $("initial_investment");
  const rawAmount = inputEl?.value ?? "";
  const trimmed = String(rawAmount).trim();
  let initialInvestment = state.lastValidInvestment;
  if (!trimmed) {
    initialInvestment = state.lastValidInvestment;
    inputEl?.classList.remove("is-invalid");
  } else if (isLocaleMoneyInput(trimmed)) {
    initialInvestment = parseLocaleMoney(trimmed);
    state.lastValidInvestment = initialInvestment;
    inputEl?.classList.remove("is-invalid");
  } else {
    inputEl?.classList.add("is-invalid");
  }
  const thresholdPct = Number(String($("annualized_threshold")?.value || "0").replace(",", "."));
  return normalizeInputs({
    marketId: $("market")?.value,
    currency: $("currency")?.value,
    inflationAdjusted: Boolean($("inflation_adjusted")?.checked),
    comparison: $("comparison")?.value,
    initialInvestment,
    holdingYears: Number($("holding_years")?.value),
    periodPreset: $("period_preset")?.value,
    customStartMonth: $("custom_start")?.value,
    customEndMonth: $("custom_end")?.value,
    annualizedThreshold: Number.isFinite(thresholdPct) ? thresholdPct / 100 : 0,
  });
}

function applyInputs(inputs) {
  const normalized = normalizeInputs(inputs);
  if ($("market")) $("market").value = normalized.marketId;
  if ($("currency")) $("currency").value = normalized.currency;
  if ($("inflation_adjusted")) $("inflation_adjusted").checked = normalized.inflationAdjusted;
  if ($("comparison")) $("comparison").value = normalized.comparison;
  if ($("initial_investment")) {
    state.lastValidInvestment = normalized.initialInvestment;
    $("initial_investment").value = formatInvestmentInput(normalized.initialInvestment);
    $("initial_investment").classList.remove("is-invalid");
  }
  if ($("holding_years")) $("holding_years").value = String(normalized.holdingYears);
  if ($("period_preset")) $("period_preset").value = normalized.periodPreset;
  if ($("custom_start") && normalized.customStartMonth) $("custom_start").value = normalized.customStartMonth;
  if ($("custom_end") && normalized.customEndMonth) $("custom_end").value = normalized.customEndMonth;
  if ($("annualized_threshold")) {
    $("annualized_threshold").value = String(Number((normalized.annualizedThreshold * 100).toFixed(4)));
  }
  syncCustomDates();
  syncComparisonOptions();
}

function syncCustomDates() {
  const wrap = $("custom_dates");
  if (!wrap) return;
  wrap.hidden = $("period_preset")?.value !== "custom";
}

function syncComparisonOptions() {
  const currency = $("currency")?.value === "CAD" ? "CAD" : "USD";
  const real = Boolean($("inflation_adjusted")?.checked);
  const primaryId = `${currency.toLowerCase()}_${real ? "real" : "nominal"}`;
  const select = $("comparison");
  if (!select) return;
  for (const option of select.options) {
    if (option.value === "none") continue;
    option.disabled = option.value === primaryId;
  }
  if (select.value === primaryId) select.value = "none";
}

function computeKey(inputs, amountSensitive) {
  const base = [
    inputs.marketId,
    inputs.currency,
    inputs.inflationAdjusted,
    inputs.comparison,
    inputs.holdingYears,
    inputs.periodPreset,
    inputs.customStartMonth,
    inputs.customEndMonth,
    inputs.annualizedThreshold,
  ];
  if (amountSensitive) base.push(inputs.initialInvestment);
  return base.join("|");
}

function setStatus(message, isError) {
  const node = $("status_banner");
  if (!node) return;
  if (!message) {
    node.hidden = true;
    node.textContent = "";
    return;
  }
  node.hidden = false;
  node.textContent = message;
  node.classList.toggle("is-error", Boolean(isError));
}

function setShareUrl(inputs) {
  const params = serializeShareQuery(inputs);
  const url = `${window.location.pathname}?${params.toString()}`;
  if (`${window.location.pathname}${window.location.search}` !== url) {
    history.replaceState({}, "", url);
  }
  return window.location.origin + url;
}

async function ensureDatasets(inputs) {
  if (!state.manifest) {
    state.manifest = await fetchCalculatorManifest();
  }
  const need = requiredDatasets(inputs);
  const get = async (exportId) => {
    if (!state.datasets[exportId]) {
      state.datasets[exportId] = await loadCalculatorDataset(exportId, { manifest: state.manifest });
    }
    return state.datasets[exportId];
  };
  return {
    equity: await get(need.equityExportId),
    fx: need.needFx ? await get(need.fxExportId) : null,
    usaCpi: need.needUsaCpi ? await get(need.usaCpiExportId) : null,
    canadaCpi: need.needCanadaCpi ? await get(need.canadaCpiExportId) : null,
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

function updateMarketHelp(result) {
  const market = result?.market || marketById($("market")?.value);
  const coverage = result?.equityCoverage;
  const source = $("market_source");
  const history = $("market_history");
  if (source) source.textContent = IS_FR ? market.sourceFr : market.sourceEn;
  if (history && coverage) {
    history.textContent = TEXT.sourceHistory(
      coverage.firstObservation,
      coverage.lastCompletedObservation || coverage.lastObservation,
      coverage.observationCount
    );
  }
}

function updatePresets(result) {
  const select = $("period_preset");
  if (!select || !result?.presets) return;
  for (const option of select.options) {
    if (option.value === "all" || option.value === "custom") {
      option.disabled = false;
      continue;
    }
    option.disabled = result.presets[option.value] === false;
  }
}

function setMetric(id, value, compare, note) {
  const valueNode = $(id);
  if (valueNode) valueNode.textContent = value;
  const compareNode = $(`${id}_compare`);
  if (compareNode) {
    compareNode.hidden = !compare;
    compareNode.textContent = compare || "";
  }
  const noteNode = $(`${id}_note`);
  if (noteNode) {
    noteNode.hidden = !note;
    noteNode.textContent = note || "";
  }
}

function frequencyForSummary(summary, threshold) {
  if (summary.emptySample) return null;
  return Math.abs(threshold) <= 1e-12 ? summary.lossFrequency : summary.shortfallFrequency;
}

function renderHeadline(result) {
  const primary = result.primary;
  const comparison = result.comparison;
  const summary = primary.summary;
  const currency = primary.currency;
  const threshold = result.inputs.annualizedThreshold;

  const banner = $("perspective_banner");
  if (banner) {
    banner.hidden = false;
    $("primary_perspective_label").textContent = perspectiveLabel(primary.perspectiveId);
    const compareRow = $("comparison_perspective_row");
    if (comparison) {
      compareRow.hidden = false;
      $("comparison_perspective_label").textContent = perspectiveLabel(comparison.perspectiveId);
    } else if (compareRow) compareRow.hidden = true;
  }

  const ctx = $("headline_context");
  if (ctx) {
    const usable =
      summary.firstStartMonth && summary.lastEndMonth
        ? `${summary.firstStartMonth} → ${summary.lastEndMonth}`
        : IS_FR
          ? "couverture indisponible"
          : "coverage unavailable";
    ctx.textContent = `${IS_FR ? "Période de détention" : "Holding period"}: ${result.inputs.holdingYears} ${
      IS_FR ? "ans" : "years"
    } · ${fmtNumber(summary.validWindowCount)} ${IS_FR ? "fenêtres valides" : "valid windows"} · ${
      IS_FR ? "Fenêtres utilisables" : "Usable windows"
    }: ${usable}`;
  }

  const shared = $("results_shared_note");
  if (shared) {
    const notes = [];
    if (primary.inflationAdjusted || comparison?.inflationAdjusted) notes.push(TEXT.realValueNote);
    else notes.push(TEXT.currencyNote);
    if (summary.noLossesObserved && !summary.emptySample) notes.push(TEXT.zeroLossQual);
    shared.hidden = !notes.length;
    shared.textContent = notes.join(" ");
  }

  const lossHeadline = headlineLossFrequencyDisplay(result);
  const lossPrimary =
    lossHeadline.primary == null ? "–" : lossHeadline.primary === 0 ? fmtPercent(0) : fmtPercent(lossHeadline.primary);
  const lossCompare =
    comparison && lossHeadline.comparison != null
      ? lossHeadline.comparison === 0
        ? fmtPercent(0)
        : fmtPercent(lossHeadline.comparison)
      : comparison
        ? "–"
        : "";
  setMetric(
    "metric_loss",
    lossPrimary,
    lossCompare,
    summary.emptySample ? "" : `${fmtNumber(summary.lossCount)} / ${fmtNumber(summary.validWindowCount)}`
  );
  $("metric_loss_note")?.toggleAttribute("hidden", !summary.noLossesObserved || summary.emptySample);
  if ($("metric_loss_note") && summary.noLossesObserved && !summary.emptySample) {
    $("metric_loss_note").textContent = TEXT.noLossesNote;
  }

  setMetric(
    "metric_median",
    fmtPercent(summary.percentiles?.median?.annualizedReturn),
    comparison ? fmtPercent(comparison.summary.percentiles?.median?.annualizedReturn) : ""
  );
  const worstCompare =
    comparison?.summary.worst?.annualizedReturn != null
      ? `${fmtPercent(comparison.summary.worst.annualizedReturn)} · ${comparison.summary.worst.startMonth} → ${comparison.summary.worst.endMonth}`
      : comparison
        ? fmtPercent(comparison.summary.worst?.annualizedReturn)
        : "";
  setMetric(
    "metric_worst",
    fmtPercent(summary.worst?.annualizedReturn),
    worstCompare,
    summary.worst ? TEXT.bestWorst(IS_FR ? "Pire" : "Worst", summary.worst.startMonth, summary.worst.endMonth) : ""
  );
  const bestCompare =
    comparison?.summary.best?.annualizedReturn != null
      ? `${fmtPercent(comparison.summary.best.annualizedReturn)} · ${comparison.summary.best.startMonth} → ${comparison.summary.best.endMonth}`
      : comparison
        ? fmtPercent(comparison.summary.best?.annualizedReturn)
        : "";
  setMetric(
    "metric_best",
    fmtPercent(summary.best?.annualizedReturn),
    bestCompare,
    summary.best ? TEXT.bestWorst(IS_FR ? "Meilleur" : "Best", summary.best.startMonth, summary.best.endMonth) : ""
  );

  setMetric(
    "metric_ending",
    fmtMoney(summary.percentiles?.median?.endingValue, currency),
    comparison ? fmtMoney(comparison.summary.percentiles?.median?.endingValue, comparison.currency) : "",
    ""
  );
  $("metric_ending_note")?.setAttribute("hidden", "hidden");

  const meta = $("result_meta");
  if (meta) {
    const items = [
      `${IS_FR ? "Période d'analyse" : "Analysis period"}: ${result.bounds.firstIncludedReturnMonth} → ${result.bounds.lastIncludedReturnMonth}`,
      result.availableHoldingYears?.length
        ? `${IS_FR ? "Horizons pris en charge" : "Supported horizons"}: ${result.availableHoldingYears.join(", ")}`
        : TEXT.noValidWindows,
    ];
    if (Math.abs(threshold) > 1e-12) {
      const pShort = lossHeadline.primaryShortfall == null ? "–" : fmtPercent(lossHeadline.primaryShortfall);
      const cShort =
        comparison && lossHeadline.comparisonShortfall != null ? fmtPercent(lossHeadline.comparisonShortfall) : null;
      items.splice(
        1,
        0,
        TEXT.shortfallMeta(fmtPercent(threshold, 1), pShort, comparison ? cShort : null)
      );
    }
    meta.innerHTML = items.map((item) => `<li>${item}</li>`).join("");
  }
  const sampleNote = $("sample_note");
  if (sampleNote) {
    sampleNote.hidden = !result.sampleRestrictedByComparison;
    sampleNote.textContent = result.sampleRestrictedByComparison ? TEXT.sampleChanged : "";
  }

  const primaryLegend = $("legend_primary_label");
  const medianLegend = $("legend_median_label");
  if (primaryLegend) primaryLegend.textContent = perspectiveLabel(primary.perspectiveId);
  if (medianLegend) medianLegend.textContent = perspectiveLabel(primary.perspectiveId);
  const statsPrimaryGroup = $("stats_primary_group");
  const statsComparisonGroup = $("stats_comparison_group");
  if (statsPrimaryGroup) statsPrimaryGroup.textContent = perspectiveLabel(primary.perspectiveId);
  if (statsComparisonGroup && comparison) statsComparisonGroup.textContent = perspectiveLabel(comparison.perspectiveId);
  updateChartLegends(result);
}

function updateChartLegends(result) {
  const freqLeg = $("chart_frequency_legend");
  if (freqLeg) {
    const primary = perspectiveLabel(result.primary.perspectiveId);
    let html = `<span><i class="swatch swatch-median" aria-hidden="true"></i> ${primary}</span>`;
    if (result.comparison) {
      html += `<span><i class="swatch swatch-compare" aria-hidden="true"></i> ${perspectiveLabel(result.comparison.perspectiveId)}</span>`;
    }
    freqLeg.innerHTML = html;
  }
  const rollLeg = $("chart_rolling_legend");
  if (rollLeg) {
    const primary = perspectiveLabel(result.primary.perspectiveId);
    let html = `<span><i class="swatch swatch-median" aria-hidden="true"></i> ${primary}</span>`;
    if (result.comparison) {
      html += `<span><i class="swatch swatch-compare" aria-hidden="true"></i> ${perspectiveLabel(result.comparison.perspectiveId)}</span>`;
    }
    rollLeg.innerHTML = html;
  }
  const compareLabel = $("legend_compare_label");
  if (compareLabel && result.comparison) {
    compareLabel.textContent = perspectiveLabel(result.comparison.perspectiveId);
  }
}

function renderStatsTable(result) {
  const body = $("stats_table_body");
  if (!body) return;
  const order = ["best", "p90", "p75", "median", "p25", "p10", "worst"];
  const labels = IS_FR
    ? { best: "Meilleur", p90: "90e centile", p75: "75e centile", median: "Médiane", p25: "25e centile", p10: "10e centile", worst: "Pire" }
    : { best: "Best", p90: "90th percentile", p75: "75th percentile", median: "Median", p25: "25th percentile", p10: "10th percentile", worst: "Worst" };
  const rows = [];
  for (const key of order) {
    const primary = result.primary.summary.percentiles?.[key];
    const comparison = result.comparison?.summary.percentiles?.[key];
    if (!primary) continue;
    const primaryDates = primary.startMonth ? `${primary.startMonth} → ${primary.endMonth}` : TEXT.interpolated;
    const comparisonDates = comparison
      ? comparison.startMonth
        ? `${comparison.startMonth} → ${comparison.endMonth}`
        : TEXT.interpolated
      : "";
    const endingNote = primary.interpolated ? TEXT.interpolatedEnding : "";
    rows.push(`<tr>
      <th scope="row">${labels[key]}</th>
      <td>${fmtPercent(primary.annualizedReturn)}</td>
      <td>${fmtPercent(primary.cumulativeReturn)}</td>
      <td title="${endingNote}">${fmtMoney(primary.endingValue, result.primary.currency)}</td>
      <td>${primaryDates}</td>
      ${
        comparison
          ? `<td>${fmtPercent(comparison.annualizedReturn)}</td>
             <td>${fmtPercent(comparison.cumulativeReturn)}</td>
             <td title="${comparison.interpolated ? TEXT.interpolatedEnding : ""}">${fmtMoney(comparison.endingValue, result.comparison.currency)}</td>
             <td>${comparisonDates}</td>`
          : ""
      }
    </tr>`);
  }
  body.innerHTML = rows.join("");
  document.querySelectorAll("[data-compare-col]").forEach((node) => {
    node.hidden = !result.comparison;
  });
  const legendCompare = document.querySelectorAll("[data-legend-compare]");
  legendCompare.forEach((node) => {
    node.hidden = !result.comparison;
  });
}

function renderHorizonReferenceTable(result) {
  const body = $("horizon_ref_body");
  if (!body || !result?.horizons) return;
  const threshold = result.inputs.annualizedThreshold;
  const yearsSet = new Set(HORIZON_REFERENCE_YEARS);
  if (!yearsSet.has(result.inputs.holdingYears)) yearsSet.add(result.inputs.holdingYears);
  const years = [...yearsSet].sort((a, b) => a - b);
  const byYear = new Map(result.horizons.map((row) => [row.holdingYears, row]));
  const primaryCol = $("horizon_ref_primary_col");
  if (primaryCol) primaryCol.textContent = perspectiveLabel(result.primary.perspectiveId);
  const compareCol = $("horizon_ref_compare_col");
  if (compareCol && result.comparison) compareCol.textContent = perspectiveLabel(result.comparison.perspectiveId);

  body.innerHTML = years
    .map((y) => {
      const row = byYear.get(y);
      if (!row || !row.windowCount) {
        return `<tr class="is-unavailable"><td>${y} ${IS_FR ? "ans" : "years"}</td><td>0</td><td colspan="${result.comparison ? 2 : 1}">${TEXT.unavailable}</td></tr>`;
      }
      const pFreq = frequencyForSummary(row.primary, threshold);
      const cFreq = row.comparison ? frequencyForSummary(row.comparison, threshold) : null;
      const selected = y === result.inputs.holdingYears ? " aria-current=\"true\"" : "";
      return `<tr${selected}>
        <td>${y} ${IS_FR ? "ans" : "years"}</td>
        <td>${fmtNumber(row.windowCount)}</td>
        <td>${pFreq == null ? "–" : fmtPercent(pFreq)}</td>
        ${
          result.comparison
            ? `<td>${cFreq == null ? "–" : fmtPercent(cFreq)}</td>`
            : ""
        }
      </tr>`;
    })
    .join("");
}

function renderFingerprints(result) {
  const list = $("dataset_fingerprints");
  const fps = result?.datasetFingerprints;
  if (!list || !fps) return;
  const items = [];
  if (fps.equity) items.push(`${IS_FR ? "Actions" : "Equity"}: ${fps.equity.slice(0, 12)}…`);
  if (fps.fx) items.push(`FX: ${fps.fx.slice(0, 12)}…`);
  if (fps.usaCpi) items.push(`${IS_FR ? "IPC US" : "US CPI"}: ${fps.usaCpi.slice(0, 12)}…`);
  if (fps.canadaCpi) items.push(`${IS_FR ? "IPC CA" : "CA CPI"}: ${fps.canadaCpi.slice(0, 12)}…`);
  list.hidden = !items.length;
  list.innerHTML = [`<li><strong>${TEXT.fingerprints}</strong></li>`, ...items.map((item) => `<li>${item}</li>`)].join("");
}

function updateHoldingYearsControls(result) {
  const input = $("holding_years");
  if (!input || !result) return;
  const available = result.availableHoldingYears || [];
  if (available.length) {
    input.min = String(available[0]);
    input.max = String(available[available.length - 1]);
  }
  let help = document.getElementById("holding_years_help");
  if (!help) {
    help = document.createElement("p");
    help.id = "holding_years_help";
    help.className = "help-text";
    input.parentElement?.appendChild(help);
  }
  help.textContent = available.length
    ? `${IS_FR ? "Horizons avec fenêtres valides" : "Horizons with valid windows"}: ${available.join(", ")}`
    : TEXT.noValidWindows;
}

function renderWindowsTable(result) {
  const body = $("windows_table_body");
  const pager = $("windows_pager");
  if (!body) return;
  const windows = result.primary.windows;
  const pages = Math.max(1, Math.ceil(windows.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * PAGE_SIZE;
  const slice = windows.slice(start, start + PAGE_SIZE);
  body.innerHTML = slice
    .map((row, i) => {
      const other = result.comparison?.windows.find((w) => w.startMonth === row.startMonth);
      return `<tr>
        <td>${row.startMonth}</td>
        <td>${row.endMonth}</td>
        <td>${fmtPercent(row.annualizedReturn)}</td>
        <td>${fmtPercent(row.cumulativeReturn)}</td>
        <td>${fmtMoney(row.endingValue, result.primary.currency)}</td>
        ${
          other
            ? `<td>${fmtPercent(other.annualizedReturn)}</td>
               <td>${fmtMoney(other.endingValue, result.comparison.currency)}</td>`
            : ""
        }
      </tr>`;
    })
    .join("");
  if (pager) pager.textContent = TEXT.page(state.page, pages, windows.length);
  const prev = $("windows_prev");
  const next = $("windows_next");
  if (prev) prev.disabled = state.page <= 1;
  if (next) next.disabled = state.page >= pages;
}

function chartTheme() {
  return {
    text: cssVar("--text", "#eef2f7"),
    muted: cssVar("--muted", "rgba(238,242,247,.72)"),
    accent: cssVar("--accent", "#d9b46a"),
    border: cssVar("--border", "rgba(238,242,247,.14)"),
    compare: "#7ea2c8",
  };
}

function setupCanvas(canvas) {
  if (!canvas) return null;
  const ctx = canvas.getContext("2d");
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height, pad: { top: 18, right: 14, bottom: 36, left: 58 } };
}

function niceMax(value) {
  if (!(value > 0)) return 0.1;
  const mag = 10 ** Math.floor(Math.log10(value));
  const n = value / mag;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return nice * mag;
}

function drawDistributionChart(result) {
  const canvas = $("chart_distribution");
  const setup = setupCanvas(canvas);
  const readout = $("chart_distribution_readout");
  if (!setup) return;
  const { ctx, width, height, pad } = setup;
  const theme = chartTheme();
  ctx.clearRect(0, 0, width, height);
  const points = result.horizons.map((row) => ({
    years: row.holdingYears,
    n: row.windowCount,
    best: row.primary.percentiles?.best?.annualizedReturn,
    p90: row.primary.percentiles?.p90?.annualizedReturn,
    median: row.primary.percentiles?.median?.annualizedReturn,
    p10: row.primary.percentiles?.p10?.annualizedReturn,
    worst: row.primary.percentiles?.worst?.annualizedReturn,
    cMedian: row.comparison?.percentiles?.median?.annualizedReturn,
    cP90: row.comparison?.percentiles?.p90?.annualizedReturn,
    cP10: row.comparison?.percentiles?.p10?.annualizedReturn,
    cBest: row.comparison?.percentiles?.best?.annualizedReturn,
    cWorst: row.comparison?.percentiles?.worst?.annualizedReturn,
  }));
  if (!points.length) return;
  const showOuter = $("show_outer_range")?.checked !== false;
  const ys = points.flatMap((p) => {
    const keys = showOuter
      ? [p.best, p.worst, p.median, p.p90, p.p10, p.cBest, p.cWorst, p.cMedian, p.cP90, p.cP10]
      : [p.median, p.p90, p.p10, p.cMedian, p.cP90, p.cP10];
    return keys.filter(Number.isFinite);
  });
  const yMin = Math.min(0, ...ys);
  const yMax = Math.max(0.01, ...ys);
  const yPad = Math.max(Math.abs(yMin), yMax) * 0.08;
  const domain = { min: yMin - yPad, max: yMax + yPad };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const xMax = points[points.length - 1].years;
  const mapX = (years) => pad.left + ((years - 1) / Math.max(1, xMax - 1)) * innerW;
  const mapY = (y) => pad.top + innerH - ((y - domain.min) / (domain.max - domain.min)) * innerH;

  ctx.strokeStyle = theme.border;
  ctx.beginPath();
  const zeroY = mapY(0);
  ctx.moveTo(pad.left, zeroY);
  ctx.lineTo(width - pad.right, zeroY);
  ctx.stroke();

  const fillBand = (topKey, bottomKey, color) => {
    let segment = [];
    const flush = () => {
      if (segment.length < 2) {
        segment = [];
        return;
      }
      ctx.beginPath();
      segment.forEach((p, i) => {
        const x = mapX(p.years);
        const y = mapY(p[topKey]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      for (let i = segment.length - 1; i >= 0; i -= 1) {
        const p = segment[i];
        ctx.lineTo(mapX(p.years), mapY(p[bottomKey]));
      }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      segment = [];
    };
    for (const p of points) {
      if (
        !p.n ||
        !Number.isFinite(p[topKey]) ||
        !Number.isFinite(p[bottomKey])
      ) {
        flush();
        continue;
      }
      segment.push(p);
    }
    flush();
  };
  if (showOuter) fillBand("best", "worst", "rgba(217,180,106,0.12)");
  fillBand("p90", "p10", "rgba(217,180,106,0.28)");

  const strokeSeries = (key, color, dash) => {
    ctx.setLineDash(dash || []);
    ctx.strokeStyle = color;
    ctx.lineWidth = key === "median" || key === "cMedian" ? 2.25 : 1.25;
    let started = false;
    const flushStroke = () => {
      if (started) {
        ctx.stroke();
        started = false;
      }
    };
    for (const p of points) {
      if (!p.n) {
        flushStroke();
        continue;
      }
      if (!Number.isFinite(p[key])) {
        flushStroke();
        continue;
      }
      const x = mapX(p.years);
      const y = mapY(p[key]);
      if (!started) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        started = true;
      } else ctx.lineTo(x, y);
    }
    flushStroke();
    ctx.setLineDash([]);
  };
  strokeSeries("median", theme.accent);
  if (result.comparison) {
    strokeSeries("cP90", theme.compare, [2, 3]);
    strokeSeries("cMedian", theme.compare, [6, 4]);
    strokeSeries("cP10", theme.compare, [2, 3]);
  }

  const selectedX = mapX(result.inputs.holdingYears);
  ctx.strokeStyle = theme.text;
  ctx.globalAlpha = 0.35;
  ctx.beginPath();
  ctx.moveTo(selectedX, pad.top);
  ctx.lineTo(selectedX, height - pad.bottom);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = theme.muted;
  ctx.font = "11px sans-serif";
  ctx.textAlign = "center";
  for (let y = 1; y <= xMax; y += xMax > 20 ? 5 : 1) {
    ctx.fillText(String(y), mapX(y), height - 12);
  }
  ctx.textAlign = "right";
  const ticks = 4;
  for (let i = 0; i <= ticks; i += 1) {
    const v = domain.min + (i / ticks) * (domain.max - domain.min);
    ctx.fillText(fmtPercent(v, 0), pad.left - 8, mapY(v) + 3);
  }

  canvas._hsr = { points, mapX, mapY, kind: "dist", result };
  if (readout) readout.textContent = `${TEXT.distExplain} ${TEXT.tooltipDist(result.inputs.holdingYears, result.primary.summary.validWindowCount)}`;
}

function drawFrequencyChart(result) {
  const canvas = $("chart_frequency");
  const setup = setupCanvas(canvas);
  const readout = $("chart_frequency_readout");
  const title = $("chart_frequency_title");
  if (!setup) return;
  const threshold = result.inputs.annualizedThreshold;
  if (title) {
    title.textContent = Math.abs(threshold) <= 1e-12 ? TEXT.lossChart : TEXT.shortfallChart(fmtPercent(threshold, 1));
  }
  const { ctx, width, height, pad } = setup;
  const theme = chartTheme();
  ctx.clearRect(0, 0, width, height);
  const points = result.horizons.map((row) => ({
    years: row.holdingYears,
    n: row.windowCount,
    freq:
      row.windowCount && !row.primary.emptySample
        ? Math.abs(threshold) <= 1e-12
          ? row.primary.lossFrequency
          : row.primary.shortfallFrequency
        : null,
    count: Math.abs(threshold) <= 1e-12 ? row.primary.lossCount : row.primary.shortfallCount,
    cFreq:
      row.comparison && row.windowCount && !row.comparison.emptySample
        ? Math.abs(threshold) <= 1e-12
          ? row.comparison.lossFrequency
          : row.comparison.shortfallFrequency
        : null,
    cCount: row.comparison
      ? Math.abs(threshold) <= 1e-12
        ? row.comparison.lossCount
        : row.comparison.shortfallCount
      : null,
  }));
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const xMax = points[points.length - 1]?.years || 1;
  const yMax = niceMax(Math.max(0.05, ...points.map((p) => Math.max(p.freq || 0, p.cFreq || 0))));
  const mapX = (years) => pad.left + ((years - 1) / Math.max(1, xMax - 1)) * innerW;
  const mapY = (y) => pad.top + innerH - (y / yMax) * innerH;

  ctx.strokeStyle = theme.border;
  ctx.beginPath();
  ctx.moveTo(pad.left, mapY(0));
  ctx.lineTo(width - pad.right, mapY(0));
  ctx.stroke();

  const strokeSeries = (key, color, dash) => {
    ctx.setLineDash(dash || []);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    let started = false;
    const flushStroke = () => {
      if (started) {
        ctx.stroke();
        started = false;
      }
    };
    for (const p of points) {
      if (!p.n) {
        flushStroke();
        continue;
      }
      if (!Number.isFinite(p[key])) {
        flushStroke();
        continue;
      }
      const x = mapX(p.years);
      const y = mapY(p[key]);
      if (!started) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        started = true;
      } else ctx.lineTo(x, y);
    }
    flushStroke();
    ctx.setLineDash([]);
  };
  strokeSeries("freq", theme.accent);
  if (result.comparison) strokeSeries("cFreq", theme.compare, [6, 4]);

  const selectedX = mapX(result.inputs.holdingYears);
  ctx.strokeStyle = theme.text;
  ctx.globalAlpha = 0.35;
  ctx.beginPath();
  ctx.moveTo(selectedX, pad.top);
  ctx.lineTo(selectedX, height - pad.bottom);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = theme.muted;
  ctx.font = "11px sans-serif";
  ctx.textAlign = "center";
  for (let y = 1; y <= xMax; y += xMax > 20 ? 5 : 1) ctx.fillText(String(y), mapX(y), height - 12);
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i += 1) {
    const v = (i / 4) * yMax;
    ctx.fillText(fmtPercent(v, 0), pad.left - 8, mapY(v) + 3);
  }
  canvas._hsr = { points, mapX, kind: "freq", result };
  const selected = points.find((p) => p.years === result.inputs.holdingYears);
  if (readout && selected) {
    readout.textContent = `${TEXT.lossExplain} ${fmtPercent(selected.freq)} ${TEXT.below} · ${fmtNumber(selected.count)} ${TEXT.of} ${fmtNumber(selected.n)} ${TEXT.windows}.`;
  }
}

function drawRollingChart(result) {
  const canvas = $("chart_rolling");
  const setup = setupCanvas(canvas);
  const readout = $("chart_rolling_readout");
  if (!setup) return;
  const { ctx, width, height, pad } = setup;
  const theme = chartTheme();
  ctx.clearRect(0, 0, width, height);
  const windows = result.primary.windows;
  if (!windows.length) return;
  const compare = result.comparison?.windows || [];
  const values = windows.map((w) => w.annualizedReturn).concat(compare.map((w) => w.annualizedReturn));
  const yMin = Math.min(0, ...values);
  const yMax = Math.max(0.01, ...values);
  const padY = Math.max(Math.abs(yMin), yMax) * 0.08;
  const domain = { min: yMin - padY, max: yMax + padY };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const t0 = Date.parse(`${windows[0].startMonth}-01`);
  const t1 = Date.parse(`${windows[windows.length - 1].startMonth}-01`);
  const span = Math.max(1, t1 - t0);
  const mapX = (month) => pad.left + ((Date.parse(`${month}-01`) - t0) / span) * innerW;
  const mapY = (y) => pad.top + innerH - ((y - domain.min) / (domain.max - domain.min)) * innerH;

  ctx.strokeStyle = theme.border;
  ctx.beginPath();
  ctx.moveTo(pad.left, mapY(0));
  ctx.lineTo(width - pad.right, mapY(0));
  ctx.stroke();
  if (Math.abs(result.inputs.annualizedThreshold) > 1e-12) {
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = theme.muted;
    ctx.beginPath();
    ctx.moveTo(pad.left, mapY(result.inputs.annualizedThreshold));
    ctx.lineTo(width - pad.right, mapY(result.inputs.annualizedThreshold));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const drawSeries = (rows, color, dash) => {
    ctx.strokeStyle = color;
    ctx.setLineDash(dash || []);
    ctx.lineWidth = 1.4;
    let prev = null;
    ctx.beginPath();
    for (const row of rows) {
      const x = mapX(row.startMonth);
      const y = mapY(row.annualizedReturn);
      const contiguous = prev && Date.parse(`${row.startMonth}-01`) - Date.parse(`${prev.startMonth}-01`) < 40 * 24 * 3600 * 1000;
      if (!prev || !contiguous) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      prev = row;
    }
    ctx.stroke();
    ctx.setLineDash([]);
  };
  drawSeries(windows, theme.accent);
  if (compare.length) drawSeries(compare, theme.compare, [5, 4]);

  const mark = (row, label) => {
    if (!row) return;
    ctx.fillStyle = theme.text;
    ctx.beginPath();
    ctx.arc(mapX(row.startMonth), mapY(row.annualizedReturn), 4, 0, Math.PI * 2);
    ctx.fill();
  };
  mark(result.primary.summary.best);
  mark(result.primary.summary.worst);
  if (result.comparison?.summary.best) mark(result.comparison.summary.best);
  if (result.comparison?.summary.worst) mark(result.comparison.summary.worst);

  ctx.fillStyle = theme.muted;
  ctx.font = "11px sans-serif";
  ctx.textAlign = "center";
  const tickMonths = [windows[0].startMonth, windows[Math.floor(windows.length / 2)].startMonth, windows[windows.length - 1].startMonth];
  for (const month of tickMonths) {
    ctx.fillText(month, mapX(month), height - 12);
  }
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i += 1) {
    const v = domain.min + (i / 4) * (domain.max - domain.min);
    ctx.fillText(fmtPercent(v, 0), pad.left - 8, mapY(v) + 3);
  }
  canvas._hsr = { windows, compare, mapX, kind: "roll", result };
  if (readout) {
    const best = result.primary.summary.best;
    const worst = result.primary.summary.worst;
    readout.textContent = `${TEXT.bestWorst(IS_FR ? "Meilleur" : "Best", best.startMonth, best.endMonth)}; ${TEXT.bestWorst(IS_FR ? "Pire" : "Worst", worst.startMonth, worst.endMonth)}.`;
  }
}

function bindChartHover(canvas, handler) {
  if (!canvas) return;
  const move = (event) => {
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX || event.touches?.[0]?.clientX) - rect.left;
    handler(x, canvas._hsr);
  };
  canvas.addEventListener("mousemove", move);
  canvas.addEventListener("click", move);
  canvas.addEventListener("touchstart", move, { passive: true });
}

function renderCharts(result) {
  drawDistributionChart(result);
  drawFrequencyChart(result);
  drawRollingChart(result);
}

function renderResult(result) {
  const empty = $("empty_state");
  const results = $("results_stack");
  const detail = $("results_detail");
  const horizonBox = $("horizon_unavailable");

  $("download_csv")?.toggleAttribute(
    "disabled",
    state.loading || !result?.selectedHorizonValid || primaryWindowCount(result) === 0
  );

  if (!result?.ok) {
    if (results) results.hidden = true;
    if (detail) detail.hidden = true;
    if (horizonBox) horizonBox.hidden = true;
    if (empty) {
      empty.hidden = false;
      if (result?.error === "invalid_date_range") empty.textContent = TEXT.invalidRange;
      else if (result?.error?.startsWith("missing_")) empty.textContent = TEXT.loadError;
      else empty.textContent = TEXT.loadError;
    }
    return;
  }

  if (empty) empty.hidden = true;
  if (results) results.hidden = false;
  updateMarketHelp(result);
  updatePresets(result);
  updateHoldingYearsControls(result);
  renderFingerprints(result);

  const validHorizon = result.selectedHorizonValid;
  if (horizonBox) {
    if (!validHorizon && result.availableHoldingYears?.length) {
      horizonBox.hidden = false;
      $("horizon_unavailable_text").textContent = TEXT.horizonUnavailable(
        result.inputs.holdingYears,
        result.availableHoldingYears
      );
      const recovery = result.availableHoldingYears[result.availableHoldingYears.length - 1];
      const btn = $("horizon_recovery_btn");
      if (btn && recovery) {
        btn.hidden = false;
        btn.textContent = TEXT.recoveryUse(recovery);
        btn.onclick = () => {
          $("holding_years").value = String(recovery);
          recalculate();
        };
      }
    } else if (!result.availableHoldingYears?.length) {
      horizonBox.hidden = false;
      $("horizon_unavailable_text").textContent = TEXT.insufficientHistory;
      $("horizon_recovery_btn").hidden = true;
    } else {
      horizonBox.hidden = true;
    }
  }

  renderHeadline(result);
  if (detail) detail.hidden = !validHorizon;
  if (!validHorizon) return;

  renderStatsTable(result);
  renderHorizonReferenceTable(result);
  renderWindowsTable(result);
  renderCharts(result);
}

async function recalculate() {
  const inputs = readInputs();
  syncComparisonOptions();
  syncCustomDates();
  setShareUrl(inputs);
  const key = computeKey(inputs, false);
  const generation = ++state.recalcGeneration;

  if (state.result?.ok && state.lastComputeKey === key) {
    if (generation !== state.recalcGeneration) return;
    state.loading = false;
    setStatus("", false);
    state.result = rescaleResult(state.result, inputs.initialInvestment);
    state.page = 1;
    renderResult(state.result);
    return;
  }

  setStatus(TEXT.loading, false);
  state.loading = true;
  $("download_csv")?.toggleAttribute("disabled", true);
  try {
    const run = await calcRunner.run(inputs);
    if (run.stale || generation !== state.recalcGeneration) return;
    state.calcToken = run.token;
    const result = run.result;
    state.result = result;
    state.lastComputeKey = key;
    state.page = 1;
    state.loading = false;
    if (!result.ok) {
      setStatus(result.error === "invalid_date_range" ? TEXT.invalidRange : TEXT.loadError, true);
      renderResult(result);
      return;
    }
    setStatus("", false);
    renderResult(result);
  } catch (error) {
    console.error(error);
    if (generation !== state.recalcGeneration) return;
    state.loading = false;
    state.result = null;
    setStatus(TEXT.loadError, true);
    renderResult(null);
  } finally {
    if (generation === state.recalcGeneration && state.loading) state.loading = false;
  }
}

function downloadCsv() {
  if (!state.result?.ok || state.loading || !state.result.selectedHorizonValid || !primaryWindowCount(state.result)) return;
  const csv = buildCsv(state.result, { localeNote: `locale=${LOCALE}` });
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `historical-stock-market-returns-${state.result.inputs.holdingYears}y.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  setStatus(TEXT.csvDownloaded, false);
}

async function copyShareLink() {
  const url = setShareUrl(readInputs());
  try {
    await navigator.clipboard.writeText(url);
    setStatus(TEXT.copied, false);
  } catch {
    setStatus(TEXT.copyFail, true);
  }
}

function initChartsHover() {
  bindChartHover($("chart_distribution"), (x, data) => {
    if (!data?.points) return;
    const nearest = data.points.reduce((best, p) => {
      const dx = Math.abs(data.mapX(p.years) - x);
      return dx < best.dx ? { dx, p } : best;
    }, { dx: Infinity, p: data.points[0] });
    const p = nearest.p;
    const bits = [
      TEXT.tooltipDist(p.years, p.n),
      p.n ? "" : TEXT.chartUnavailable,
      `${IS_FR ? "Médiane" : "Median"} ${fmtPercent(p.median)}`,
      `P10–P90 ${fmtPercent(p.p10)}–${fmtPercent(p.p90)}`,
      `${IS_FR ? "Pire/meilleur" : "Worst/best"} ${fmtPercent(p.worst)}–${fmtPercent(p.best)}`,
    ];
    if (data.result?.comparison) {
      bits.push(
        `${perspectiveLabel(data.result.comparison.perspectiveId)} ${IS_FR ? "médiane" : "median"} ${fmtPercent(p.cMedian)}`,
        `P10–P90 ${fmtPercent(p.cP10)}–${fmtPercent(p.cP90)}`,
        `${IS_FR ? "Pire/meilleur" : "Worst/best"} ${fmtPercent(p.cWorst)}–${fmtPercent(p.cBest)}`
      );
    }
    $("chart_distribution_readout").textContent = bits.filter(Boolean).join(". ") + ".";
  });
  bindChartHover($("chart_frequency"), (x, data) => {
    if (!data?.points) return;
    const nearest = data.points.reduce((best, p) => {
      const dx = Math.abs(data.mapX(p.years) - x);
      return dx < best.dx ? { dx, p } : best;
    }, { dx: Infinity, p: data.points[0] });
    const p = nearest.p;
    const comparePart =
      data.result?.comparison && Number.isFinite(p.cFreq)
        ? ` · ${perspectiveLabel(data.result.comparison.perspectiveId)} ${fmtPercent(p.cFreq)} (${fmtNumber(p.cCount)} ${TEXT.of} ${fmtNumber(p.n)})`
        : "";
    $("chart_frequency_readout").textContent = p.n
      ? `${p.years} ${IS_FR ? "ans" : "years"}: ${fmtPercent(p.freq)} (${fmtNumber(p.count)} ${TEXT.of} ${fmtNumber(p.n)})${comparePart}. ${TEXT.lossExplain}`
      : `${p.years} ${IS_FR ? "ans" : "years"}: ${TEXT.chartUnavailable}. ${TEXT.lossExplain}`;
  });
  bindChartHover($("chart_rolling"), (x, data) => {
    if (!data?.windows?.length) return;
    const nearest = data.windows.reduce((best, row) => {
      const dx = Math.abs(data.mapX(row.startMonth) - x);
      return dx < best.dx ? { dx, row } : best;
    }, { dx: Infinity, row: data.windows[0] });
    const row = nearest.row;
    const other = data.compare.find((item) => item.startMonth === row.startMonth);
    $("chart_rolling_readout").textContent =
      `${row.startMonth} → ${row.endMonth} · ${data.result.inputs.holdingYears} ${IS_FR ? "ans" : "years"} · ${fmtPercent(row.annualizedReturn)} ${IS_FR ? "annualisé" : "annualized"} · ${fmtPercent(row.cumulativeReturn)} ${IS_FR ? "cumulé" : "cumulative"} · ${fmtMoney(row.endingValue, data.result.primary.currency)}${
        other
          ? ` · ${perspectiveLabel(data.result.comparison.perspectiveId)} ${fmtPercent(other.annualizedReturn)} · ${fmtPercent(other.cumulativeReturn)} ${IS_FR ? "cumulé" : "cumulative"} · ${fmtMoney(other.endingValue, data.result.comparison.currency)}`
          : ""
      }`;
  });
}

function init() {
  if (window.TLM && window.TLM.calculatorInDevelopment) return;
  populateMarkets();
  applyInputs(parseShareQuery(window.location.search));
  [
    "market",
    "currency",
    "inflation_adjusted",
    "comparison",
    "initial_investment",
    "holding_years",
    "period_preset",
    "custom_start",
    "custom_end",
    "annualized_threshold",
  ].forEach((id) => {
    const node = $(id);
    if (!node) return;
    node.addEventListener("change", recalculate);
    if (node.tagName === "INPUT" && node.type !== "checkbox") {
      node.addEventListener("input", () => {
        if (id === "initial_investment") recalculate();
      });
      if (id === "initial_investment") {
        node.addEventListener("blur", () => {
          const trimmed = String(node.value || "").trim();
          if (!trimmed || !isLocaleMoneyInput(trimmed)) {
            setStatus(TEXT.invalidAmount, true);
            node.value = formatInvestmentInput(state.lastValidInvestment);
            node.classList.remove("is-invalid");
          } else {
            node.value = formatInvestmentInput(parseLocaleMoney(trimmed));
            setStatus("", false);
          }
        });
      }
    }
  });
  $("windows_prev")?.addEventListener("click", () => {
    state.page -= 1;
    if (state.result) renderWindowsTable(state.result);
  });
  $("windows_next")?.addEventListener("click", () => {
    state.page += 1;
    if (state.result) renderWindowsTable(state.result);
  });
  $("download_csv")?.addEventListener("click", downloadCsv);
  $("copy_result_link_btn")?.addEventListener("click", copyShareLink);
  window.addEventListener("resize", () => {
    if (state.result?.ok) renderCharts(state.result);
  });
  initChartsHover();
  $("show_outer_range")?.addEventListener("change", () => {
    if (state.result?.ok) drawDistributionChart(state.result);
  });
  for (const canvas of [$("chart_distribution"), $("chart_frequency"), $("chart_rolling")]) {
    canvas?.setAttribute("tabindex", "0");
  }
  document.querySelectorAll('a[href*="/historical-stock-market-returns"]').forEach((link) => {
    if (!link.href) return;
    try {
      const url = new URL(link.href, window.location.origin);
      if (url.pathname !== window.location.pathname) {
        url.search = window.location.search;
        link.href = url.pathname + url.search;
      }
    } catch {
      /* ignore */
    }
  });
  recalculate();
}

init();

export const HistoricalReturnsUi = {
  readInputs,
  applyInputs,
  fmtPercent,
  fmtMoney,
  parseShareQuery,
  serializeShareQuery,
};
