import { fetchCalculatorManifest, loadCalculatorDataset } from "/lib/historical-data.js";
import {
  buildChartGeometry,
  chartReadoutKind,
  nearestPlottedIndex,
  responsiveChartLayout,
} from "./chart-model.js";
import {
  CATEGORY_ORDER,
  DEFAULT_SERIES_IDS,
  PRESETS,
  RATE_CATEGORIES,
  RATE_SERIES_CATALOG,
  internalSeriesById,
  shortLabelFor,
} from "./rate-catalog.js";
import {
  applySeriesToggle,
  basisLabelFor,
  comparisonIsShareable,
  convertRangeForView,
  differenceAvailability,
  downloadableCsv,
  formatDifferencePoints,
  formatRateDecimal,
  normalizeInputs,
  parseShareQuery,
  requiredExportIds,
  serializeShareQuery,
  swapSeriesOrder,
} from "./engine.js";
import { sourceParagraphs } from "./source-notices.js";
import { createRateSession } from "./session.js";

const $ = (id) => document.getElementById(id);
const IS_FR = (document.documentElement.lang || "").toLowerCase().startsWith("fr");
const LOCALE = IS_FR ? "fr-CA" : "en-CA";
const CHART_COLORS = ["#d9b46a", "#6ea8fe", "#7dd3a7", "#f0a0a0"];

const TEXT = IS_FR
  ? {
      loading: "Chargement des séries…",
      ready: "Résultats à jour.",
      loadError: "Impossible de charger le registre ou une série.",
      retry: "Réessayer",
      csv: "CSV téléchargé.",
      copied: "Lien copié.",
      copyFail: "Impossible de copier le lien.",
      dash: "—",
      missingTitle: "Période non publiée pour cette série",
      incompleteTitle: "Période incomplète — aucune valeur annuelle inventée",
      failedTitle: "La série n'a pas pu être chargée",
      zeroTitle: "La valeur publiée est zéro",
      selectSeries: "Choisissez de 1 à 4 séries.",
      maxSeries: "Quatre séries au maximum. Retirez-en une avant d'en ajouter.",
      minSeries: "Au moins une série doit rester sélectionnée.",
      emptyRange: "Aucune période dans cet intervalle.",
      emptySample: "Aucune observation pour cette sélection.",
      requestFailed: "Les séries demandées n'ont pas pu être chargées.",
      jumpMiss: "Cette période n'est pas dans le tableau actuel.",
      dateInvalid: "Utilisez AAAA ou AAAA-MM. Le mois doit exister et le début doit précéder la fin.",
      annualDate: "En vue annuelle, entrez une année (AAAA).",
      diffNeedTwo: "La différence demande exactement deux séries.",
      diffExtrema: "La différence est masquée pour le minimum et le maximum annuels.",
      diffSampling: "La différence est masquée : une série est une référence de fin de période et l'autre une moyenne publiée.",
      diffQuote: "La différence est masquée : les conventions de cotation ne sont pas les mêmes.",
      diffOn: "Différence = A − B, à partir des taux non arrondis.",
      unavailable: "Observation manquante",
      presetCanada: "Canada",
      presetUs: "États-Unis",
      presetMixed: "Canada et États-Unis",
      withheldMixed: (names) =>
        `Ces séries de l'enquête Freddie Mac ne sont pas disponibles dans ce tableau : ${names}. Les autres séries sélectionnées restent dans leur ordre d'origine.`,
      withheldOnly: (names) =>
        `Les séries de l'enquête Freddie Mac de ce lien ne sont pas disponibles dans ce tableau : ${names}. Choisissez une autre série ou rétablissez les séries par défaut.`,
      recover: "Rétablir les séries par défaut",
    }
  : {
      loading: "Loading series…",
      ready: "Results are up to date.",
      loadError: "The registry or a series could not be loaded.",
      retry: "Retry",
      csv: "CSV downloaded.",
      copied: "Link copied.",
      copyFail: "Could not copy the link.",
      dash: "—",
      missingTitle: "No published observation for this series in this period",
      incompleteTitle: "Incomplete period — no annual value was invented",
      failedTitle: "This series failed to load",
      zeroTitle: "The published value is zero",
      selectSeries: "Select between 1 and 4 series.",
      maxSeries: "Four series is the maximum. Remove one before adding another.",
      minSeries: "At least one series has to stay selected.",
      emptyRange: "No periods fall in this range.",
      emptySample: "No observations for this selection.",
      requestFailed: "The requested series could not be loaded.",
      jumpMiss: "That period is not in the current table.",
      dateInvalid: "Use YYYY or YYYY-MM. The month must exist and the start must come before the end.",
      annualDate: "In annual view, enter a year (YYYY).",
      diffNeedTwo: "The difference needs exactly two series.",
      diffExtrema: "The difference is hidden for annual minimum and maximum.",
      diffSampling: "The difference is hidden: one series is a period-end reference and the other is a published average.",
      diffQuote: "The difference is hidden: the quote conventions do not match.",
      diffOn: "Difference = A − B, from the unrounded rates.",
      unavailable: "Missing observation",
      presetCanada: "Canada",
      presetUs: "United States",
      presetMixed: "Canada and United States",
      withheldMixed: (names) =>
        `These Freddie Mac survey series are not available in this table: ${names}. The other selected series stay in their original order.`,
      withheldOnly: (names) =>
        `The Freddie Mac survey series in this link are not available in this table: ${names}. Select another series or restore the defaults.`,
      recover: "Restore default series",
    };

const DIFF_REASON = {
  need_exactly_two: "diffNeedTwo",
  annual_extrema: "diffExtrema",
  incompatible_sampling: "diffSampling",
  incompatible_quote: "diffQuote",
};

let manifest = null;
let manifestReady = false;
let inputs = normalizeInputs({});
let userEdited = false;
let startupSettled = false;
let chartFocus = 0;

async function loadDatasetsForInputs(current) {
  const ids = requiredExportIds(current);
  const out = {};
  await Promise.all(
    ids.map(async (exportId) => {
      try {
        out[exportId] = await loadCalculatorDataset(exportId, { manifest });
      } catch (error) {
        out[exportId] = { error: true, message: error?.message || "load_failed" };
      }
    })
  );
  return out;
}

const session = createRateSession(loadDatasetsForInputs);

function setStatus(msg, isError = false) {
  const el = $("status_line");
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle("error", isError);
}

function setTransport(shareEnabled, csvEnabled) {
  const copy = $("copy_result_link_btn");
  if (copy) copy.disabled = !shareEnabled;
  const csvBtn = $("download_csv");
  if (csvBtn) csvBtn.disabled = !csvEnabled;
}

function clearSourceNotices() {
  const el = $("source_notices");
  if (!el) return;
  const heading = el.querySelector("h2");
  el.replaceChildren();
  if (heading) el.appendChild(heading);
}

function invalidateResults() {
  window.__hirLastResult = null;
  setTransport(false, false);
  const body = $("results_body");
  const head = $("results_head");
  if (body) body.innerHTML = "";
  if (head) head.innerHTML = "";
  const chart = $("chart_section");
  if (chart) chart.hidden = true;
  const readout = $("chart_readout");
  if (readout) readout.textContent = "";
  const coverage = $("coverage_notes");
  if (coverage) coverage.replaceChildren();
  clearSourceNotices();
  const basis = $("basis_label");
  if (basis) basis.textContent = "";
  const note = $("difference_note");
  if (note) note.textContent = "";
}

function selectionMessage(error) {
  if (error === "max_series") return TEXT.maxSeries;
  if (error === "min_series") return TEXT.minSeries;
  if (error === "unknown_series") return TEXT.selectSeries;
  return "";
}

function presetIdFor(state) {
  if (!state.startPeriod && !state.endPeriod) return "all";
  if (!state.endPeriod) {
    const year = String(state.startPeriod).slice(0, 4);
    if (["1990", "2000", "2010"].includes(year) && (state.startPeriod === year || state.startPeriod === `${year}-01`)) {
      return year;
    }
  }
  return "custom";
}

function applyStateToControls() {
  const view = $("view_mode");
  if (view) view.value = inputs.view;
  const agg = $("annual_aggregation");
  if (agg) agg.value = inputs.aggregation;
  const preset = $("period_preset");
  const presetId = inputs.rangeMode || presetIdFor(inputs);
  if (preset) preset.value = presetId;
  const dates = $("date_fields");
  if (dates) dates.hidden = presetId !== "custom";
  const start = $("start_period");
  const end = $("end_period");
  if (start) start.value = inputs.startPeriod || "";
  if (end) end.value = inputs.endPeriod || "";
  const diff = $("difference_toggle");
  if (diff) diff.checked = inputs.showDifference;
  const chart = $("toggle_chart");
  if (chart) chart.checked = inputs.showChart;
  const aggLabel = $("annual_agg_label");
  if (aggLabel) aggLabel.hidden = inputs.view === "monthly";
  const swap = $("swap_series_btn");
  if (swap) swap.disabled = inputs.seriesIds.length !== 2;
}

function syncLanguageLinks() {
  const search = window.location.search;
  for (const id of ["lang-link-en", "lang-link-fr"]) {
    const link = document.getElementById(id);
    if (!link || !link.getAttribute("href") || link.getAttribute("href") === "#") continue;
    const url = new URL(link.getAttribute("href"), window.location.origin);
    const next = `${url.pathname}${search}`;
    if (link.getAttribute("href") !== next) link.setAttribute("href", next);
  }
}

function withheldNames(ids) {
  return ids
    .map((id) => {
      const spec = internalSeriesById(id);
      return spec ? (IS_FR ? spec.shortFr : spec.shortEn) : id;
    })
    .join(", ");
}

function showWithheldNotice() {
  let note = $("withheld_notice");
  if (!note) {
    note = document.createElement("p");
    note.id = "withheld_notice";
    note.className = "hir-status";
    $("status_line")?.insertAdjacentElement("afterend", note);
  }
  const ids = inputs.withheldSeriesIds || [];
  if (!ids.length) {
    note.hidden = true;
    note.textContent = "";
    return;
  }
  const names = withheldNames(ids);
  note.hidden = false;
  note.textContent = inputs.seriesIds.length ? TEXT.withheldMixed(names) : TEXT.withheldOnly(names);
  if (!inputs.seriesIds.length) {
    const panel = $("series_panel");
    if (panel) panel.open = true;
  }
}

function writeShareUrl() {
  if (!inputs.seriesIds.length) return;
  const query = serializeShareQuery(inputs);
  if (!query) return;
  const next = `${window.location.pathname}?${query}`;
  if (`${window.location.pathname}${window.location.search}` !== next) {
    window.history.replaceState(null, "", next);
  }
  syncLanguageLinks();
}

function renderSummary() {
  const host = $("selection_summary");
  if (!host) return;
  host.innerHTML = "";
  inputs.seriesIds.forEach((id, index) => {
    const spec = RATE_SERIES_CATALOG.find((row) => row.id === id);
    if (!spec) return;
    const chip = document.createElement("span");
    chip.className = "hir-chip";
    const label = document.createElement("span");
    label.textContent = `${index === 0 && inputs.seriesIds.length === 2 ? "A · " : ""}${index === 1 && inputs.seriesIds.length === 2 ? "B · " : ""}${shortLabelFor(spec, IS_FR ? "fr" : "en")}`;
    chip.appendChild(label);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "hir-chip-remove";
    remove.setAttribute("aria-label", IS_FR ? `Retirer ${spec.nameFr}` : `Remove ${spec.nameEn}`);
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      const next = applySeriesToggle(inputs.seriesIds, id, false);
      if (next.error) {
        setStatus(selectionMessage(next.error), true);
        return;
      }
      commit({ seriesIds: next.seriesIds, withheldSeriesIds: [] });
    });
    chip.appendChild(remove);
    host.appendChild(chip);
  });
}

function renderSeriesCheckboxes(filter = "") {
  const host = $("series_checkboxes");
  if (!host) return;
  const q = filter.trim().toLowerCase();
  host.innerHTML = "";
  for (const country of ["CA", "US"]) {
    const specs = RATE_SERIES_CATALOG.filter((spec) => spec.country === country).filter((spec) => {
      if (!q) return true;
      const hay = [spec.nameEn, spec.nameFr, spec.shortEn, spec.shortFr, spec.seriesCode, ...(spec.searchTerms || [])]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
    if (!specs.length) continue;
    const countryHeading = document.createElement("h3");
    countryHeading.className = "hir-picker-country";
    countryHeading.textContent = country === "CA" ? "Canada" : IS_FR ? "États-Unis" : "United States";
    host.appendChild(countryHeading);
    for (const categoryKey of CATEGORY_ORDER) {
      const group = specs.filter((spec) => spec.categoryKey === categoryKey);
      if (!group.length) continue;
      const cat = RATE_CATEGORIES.find((row) => row.key === categoryKey);
      const heading = document.createElement("h4");
      heading.className = "hir-picker-category";
      heading.textContent = cat ? (IS_FR ? cat.labelFr : cat.labelEn) : categoryKey;
      host.appendChild(heading);
      for (const spec of group) {
        const label = document.createElement("label");
        label.className = "hir-series-option";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.value = spec.id;
        input.checked = inputs.seriesIds.includes(spec.id);
        input.addEventListener("change", () => {
          const next = applySeriesToggle(inputs.seriesIds, spec.id, input.checked);
          if (next.error) {
            input.checked = inputs.seriesIds.includes(spec.id);
            setStatus(selectionMessage(next.error), true);
            return;
          }
          commit({ seriesIds: next.seriesIds, withheldSeriesIds: [] });
        });
        const text = document.createElement("span");
        text.textContent = IS_FR ? spec.nameFr : spec.nameEn;
        label.appendChild(input);
        label.appendChild(text);
        host.appendChild(label);
      }
    }
  }
}

function renderDifferenceNote(result) {
  const el = $("difference_note");
  if (!el) return;
  const status = result?.differenceStatus || differenceAvailability(
    inputs.seriesIds.map((id) => RATE_SERIES_CATALOG.find((row) => row.id === id)),
    inputs.view,
    inputs.aggregation
  );
  if (inputs.showDifference && status.available) {
    const labels = result?.differenceLabels;
    if (!labels) {
      el.textContent = TEXT.diffOn;
      return;
    }
    const a = IS_FR ? labels.aFr : labels.aEn;
    const b = IS_FR ? labels.bFr : labels.bEn;
    el.textContent = `${TEXT.diffOn} A = ${a}. B = ${b}.`;
    return;
  }
  if (!status.available) {
    el.textContent = TEXT[DIFF_REASON[status.reason]] || TEXT.diffNeedTwo;
    return;
  }
  el.textContent = "";
}

function renderTable(result) {
  const head = $("results_head");
  const body = $("results_body");
  if (!head || !body) return;
  head.innerHTML = "";
  body.innerHTML = "";
  const headerRow = document.createElement("tr");
  const periodTh = document.createElement("th");
  periodTh.scope = "col";
  periodTh.textContent = result.view === "monthly" ? (IS_FR ? "Mois" : "Month") : IS_FR ? "Année" : "Year";
  headerRow.appendChild(periodTh);
  for (const series of result.series) {
    const th = document.createElement("th");
    th.scope = "col";
    const short = shortLabelFor(series.spec, IS_FR ? "fr" : "en");
    th.textContent = short;
    th.title = `${IS_FR ? series.spec.nameFr : series.spec.nameEn}. ${IS_FR ? series.spec.timeFr : series.spec.timeEn} ${IS_FR ? series.spec.decemberFr : series.spec.decemberEn}`;
    headerRow.appendChild(th);
  }
  if (result.difference) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = IS_FR ? "A − B (pts)" : "A − B (pts)";
    headerRow.appendChild(th);
  }
  head.appendChild(headerRow);

  for (const row of result.rows) {
    const tr = document.createElement("tr");
    tr.id = `period-row-${row.period}`;
    const td0 = document.createElement("th");
    td0.scope = "row";
    td0.textContent = row.period;
    tr.appendChild(td0);
    row.cells.forEach((cell) => {
      const td = document.createElement("td");
      if (cell.state === "failed") {
        td.textContent = TEXT.dash;
        td.className = "hir-missing";
        td.title = TEXT.failedTitle;
      } else if (cell.state === "incomplete") {
        td.textContent = "";
        td.className = "hir-missing";
        td.title = TEXT.incompleteTitle;
      } else if (cell.value == null) {
        td.textContent = TEXT.dash;
        td.className = "hir-missing";
        td.title = TEXT.missingTitle;
      } else if (cell.value === 0) {
        td.textContent = `${formatRateDecimal(0, LOCALE)}%`;
        td.title = TEXT.zeroTitle;
      } else {
        td.textContent = `${formatRateDecimal(cell.value, LOCALE)}%`;
      }
      tr.appendChild(td);
    });
    if (result.difference) {
      const diffRow = result.difference.find((item) => item.period === row.period);
      const td = document.createElement("td");
      if (diffRow?.value == null) {
        td.textContent = TEXT.dash;
        td.className = "hir-missing";
      } else {
        td.textContent = formatDifferencePoints(diffRow.value, LOCALE);
      }
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
}

function renderChart(result) {
  const wrap = $("chart_section");
  const svg = $("chart_svg");
  const legend = $("chart_legend");
  const readout = $("chart_readout");
  if (!wrap || !svg || !legend) return;
  if (!inputs.showChart || !result.rows.length) {
    wrap.hidden = true;
    return;
  }
  const geometry = buildChartGeometry(result.rows);
  const values = geometry.series.flatMap((series) => series.points.map((point) => point.value).filter((value) => value != null));
  if (!values.length) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  const rect = svg.getBoundingClientRect();
  if (rect.width < 40 || rect.height < 40) {
    if (readout) readout.textContent = "";
    svg.onpointerdown = null;
    svg.onpointermove = null;
    return;
  }
  const layout = responsiveChartLayout(rect);
  const { width, height, pad, font } = layout;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("preserveAspectRatio", "xMinYMin meet");
  svg.replaceChildren();
  let ymin = Math.min(...values);
  let ymax = Math.max(...values);
  if (ymax === ymin) {
    ymax += 0.005;
    ymin -= 0.005;
  }
  const plotW = width - pad.l - pad.r;
  const plotH = height - pad.t - pad.b;
  const xAt = (x) => pad.l + x * plotW;
  const yAt = (value) => pad.t + (1 - (value - ymin) / (ymax - ymin)) * plotH;

  for (let i = 0; i <= 4; i += 1) {
    const value = ymin + ((ymax - ymin) * i) / 4;
    const y = yAt(value);
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", String(pad.l));
    line.setAttribute("x2", String(width - pad.r));
    line.setAttribute("y1", String(y));
    line.setAttribute("y2", String(y));
    line.setAttribute("stroke", "var(--border)");
    svg.appendChild(line);
    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("x", "4");
    label.setAttribute("y", String(y + 4));
    label.setAttribute("fill", "var(--muted)");
    label.setAttribute("font-size", String(font));
    label.textContent = `${formatRateDecimal(value, LOCALE)}%`;
    svg.appendChild(label);
  }

  const periods = geometry.chronological.map((row) => row.period);
  const tickIndexes = periods.length <= 1 ? [0] : [0, Math.floor((periods.length - 1) / 2), periods.length - 1];
  for (const index of [...new Set(tickIndexes)]) {
    const point = geometry.series[0]?.points[index];
    if (!point) continue;
    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("x", String(xAt(point.x)));
    label.setAttribute("y", String(height - 8));
    label.setAttribute("text-anchor", index === 0 ? "start" : index === periods.length - 1 ? "end" : "middle");
    label.setAttribute("fill", "var(--muted)");
    label.setAttribute("font-size", String(font));
    label.textContent = width < 560 && point.period.length > 4 ? point.period.slice(0, 4) : point.period;
    svg.appendChild(label);
  }

  geometry.series.forEach((series, seriesIndex) => {
    const color = CHART_COLORS[seriesIndex % CHART_COLORS.length];
    for (const segment of series.segments) {
      const d = segment
        .map((point, index) => `${index === 0 ? "M" : "L"}${xAt(point.x)},${yAt(point.value)}`)
        .join(" ");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", color);
      path.setAttribute("stroke-width", "2");
      svg.appendChild(path);
    }
    for (const marker of series.markers) {
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("cx", String(xAt(marker.x)));
      dot.setAttribute("cy", String(yAt(marker.value)));
      dot.setAttribute("r", periods.length === 1 ? "5" : "3.5");
      dot.setAttribute("fill", color);
      svg.appendChild(dot);
    }
  });

  legend.replaceChildren();
  result.series.forEach((series, index) => {
    const item = document.createElement("span");
    const sw = document.createElement("span");
    sw.className = "hir-swatch";
    sw.style.background = CHART_COLORS[index % CHART_COLORS.length];
    item.appendChild(sw);
    const spec = series.spec;
    item.appendChild(document.createTextNode(`${spec.country} · ${shortLabelFor(spec, IS_FR ? "fr" : "en")}`));
    legend.appendChild(item);
  });

  const showReadout = (index) => {
    if (!readout) return;
    const row = geometry.chronological[index];
    if (!row) {
      readout.textContent = "";
      return;
    }
    const parts = result.series.map((series, seriesIndex) => {
      const cell = row.cells[seriesIndex];
      const name = shortLabelFor(series.spec, IS_FR ? "fr" : "en");
      const kind = chartReadoutKind(cell);
      if (kind === "failed") return `${name}: ${TEXT.failedTitle}`;
      if (kind === "missing") return `${name}: ${TEXT.unavailable}`;
      return `${name}: ${formatRateDecimal(cell.value, LOCALE)}%`;
    });
    readout.textContent = `${row.period} — ${parts.join(" · ")}`;
  };
  chartFocus = Math.min(chartFocus, Math.max(0, periods.length - 1));
  showReadout(chartFocus);
  const selectFromPointer = (event) => {
    if (wrap.hidden || !svg.getScreenCTM) return;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    let user;
    try {
      user = point.matrixTransform(ctm.inverse());
    } catch {
      return;
    }
    const index = nearestPlottedIndex(user.x, pad.l, width - pad.r, periods.length);
    if (index == null) return;
    chartFocus = index;
    showReadout(index);
  };
  svg.onpointerdown = selectFromPointer;
  svg.onpointermove = selectFromPointer;
  svg.onkeydown = (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    chartFocus = Math.max(0, Math.min(periods.length - 1, chartFocus + step));
    showReadout(chartFocus);
  };
}

function renderCoverage(result) {
  const el = $("coverage_notes");
  if (!el) return;
  el.replaceChildren();
  for (const series of result.series) {
    const p = document.createElement("p");
    const label = IS_FR ? series.spec.nameFr : series.spec.nameEn;
    const time = IS_FR ? series.spec.timeFr : series.spec.timeEn;
    const units = IS_FR ? series.spec.unitsFr : series.spec.unitsEn;
    const december = IS_FR ? series.spec.decemberFr : series.spec.decemberEn;
    const cov = series.coverage;
    const span = series.loadError
      ? TEXT.failedTitle
      : cov.count
        ? `${cov.first} → ${cov.last}`
        : TEXT.emptySample;
    p.textContent = `${label} (${series.spec.seriesCode}): ${span}. ${time} ${units} ${december}`;
    el.appendChild(p);
  }
}

function renderSources(result) {
  const el = $("source_notices");
  if (!el) return;
  const heading = el.querySelector("h2");
  el.replaceChildren();
  if (heading) el.appendChild(heading);
  for (const paragraph of sourceParagraphs(result, IS_FR ? "fr" : "en")) {
    const block = document.createElement("p");
    if (paragraph.kind === "warning" || paragraph.kind === "unresolved") block.className = "hir-unresolved";
    block.textContent = paragraph.text;
    el.appendChild(block);
  }
}

function applyResult(result) {
  renderTable(result);
  renderChart(result);
  renderCoverage(result);
  renderDifferenceNote(result);
  renderSources(result);
  const basis = $("basis_label");
  if (basis) {
    const label = basisLabelFor(result.inputs);
    basis.textContent = IS_FR ? label.fr : label.en;
  }
  const csv = downloadableCsv(result, { locale: LOCALE });
  window.__hirLastResult = csv ? result : null;
  setTransport(comparisonIsShareable(result.inputs), Boolean(csv));
}

function resultStatus(result) {
  if (result.inputs.dateError) return TEXT.dateInvalid;
  if (result.requestFailed) return TEXT.requestFailed;
  if (result.emptyRange) return TEXT.emptyRange;
  if (result.emptySample || !result.rows.length) return TEXT.emptySample;
  return TEXT.ready;
}

function paintPending(generation) {
  inputs = session.inputs;
  invalidateResults();
  renderSummary();
  renderSeriesCheckboxes($("series_search")?.value || "");
  applyStateToControls();
  const retry = $("retry_btn");
  if (retry) retry.hidden = true;
  if (inputs.dateError) {
    setStatus(inputs.dateError === "annual_requires_year" ? TEXT.annualDate : TEXT.dateInvalid, true);
    return;
  }
  setStatus(TEXT.loading);
  return generation;
}

async function recompute(partial) {
  if (!manifestReady) return;
  const pending = session.commit(partial || {});
  const generation = session.generation;
  paintPending(generation);
  const settled = await pending;
  if (settled.generation !== generation || settled.reason === "stale") return;
  inputs = session.inputs;
  if (settled.reason === "invalid-input") return;
  showWithheldNotice();
  if (settled.reason === "series-unavailable") {
    invalidateResults();
    setTransport(false, false);
    setStatus(TEXT.withheldOnly(withheldNames(inputs.withheldSeriesIds || [])), true);
    return;
  }
  const retry = $("retry_btn");
  if (settled.reason === "request-failed") {
    if (retry) retry.hidden = false;
    setStatus(TEXT.loadError, true);
    setTransport(comparisonIsShareable(inputs), false);
    return;
  }
  applyResult(settled.result);
  const anyFailed = settled.reason === "series-failed";
  if (retry) retry.hidden = !anyFailed;
  const message = anyFailed ? TEXT.loadError : resultStatus(settled.result);
  setStatus(message, message !== TEXT.ready);
  if (comparisonIsShareable(inputs)) writeShareUrl();
}

function commit(partial) {
  if (!startupSettled) userEdited = true;
  if (!manifestReady) {
    session.seed({ ...session.inputs, ...partial });
    inputs = session.inputs;
    invalidateResults();
    applyStateToControls();
    renderSummary();
    if (inputs.dateError) {
      setStatus(inputs.dateError === "annual_requires_year" ? TEXT.annualDate : TEXT.dateInvalid, true);
    }
    return;
  }
  void recompute(partial);
}

function onViewChange() {
  const view = $("view_mode")?.value === "monthly" ? "monthly" : "annual";
  const range = convertRangeForView(view, inputs.startPeriod, inputs.endPeriod);
  commit({
    view,
    startPeriod: range.dateError ? inputs.startPeriod : range.startPeriod,
    endPeriod: range.dateError ? inputs.endPeriod : range.endPeriod,
    rangeMode: inputs.rangeMode === "custom" || range.dateError ? "custom" : inputs.rangeMode,
  });
}

function onPresetChange() {
  const preset = $("period_preset")?.value || "all";
  if (preset === "custom") {
    commit({ rangeMode: "custom" });
    return;
  }
  if (preset === "all") {
    commit({ rangeMode: "all", startPeriod: null, endPeriod: null });
    return;
  }
  const start = inputs.view === "monthly" ? `${preset}-01` : preset;
  commit({ rangeMode: preset, startPeriod: start, endPeriod: null });
}

function onManualDate() {
  commit({
    rangeMode: "custom",
    startPeriod: $("start_period")?.value || null,
    endPeriod: $("end_period")?.value || null,
  });
}

function jumpToPeriod() {
  const raw = $("jump_period")?.value?.trim();
  if (!raw) return;
  const row = document.getElementById(`period-row-${raw}`);
  if (!row) {
    setStatus(TEXT.jumpMiss, true);
    return;
  }
  row.scrollIntoView({ block: "center" });
}

async function bootManifest() {
  setStatus(TEXT.loading);
  try {
    manifest = await fetchCalculatorManifest();
    manifestReady = true;
    const retry = $("retry_btn");
    if (retry) retry.hidden = true;
  } catch {
    manifestReady = false;
    const retry = $("retry_btn");
    if (retry) retry.hidden = false;
    setStatus(TEXT.loadError, true);
    return;
  }
  startupSettled = true;
  await recompute();
}

function init() {
  const shared = parseShareQuery(window.location.search);
  session.seed(shared.normalized);
  inputs = session.inputs;
  applyStateToControls();
  renderSummary();
  renderSeriesCheckboxes();
  invalidateResults();
  renderDifferenceNote(null);
  showWithheldNotice();

  $("series_search")?.addEventListener("input", (event) => {
    renderSeriesCheckboxes(event.target.value);
  });
  $("view_mode")?.addEventListener("change", onViewChange);
  $("annual_aggregation")?.addEventListener("change", () => {
    commit({ aggregation: $("annual_aggregation")?.value });
  });
  $("period_preset")?.addEventListener("change", onPresetChange);
  $("start_period")?.addEventListener("change", onManualDate);
  $("end_period")?.addEventListener("change", onManualDate);
  $("difference_toggle")?.addEventListener("change", () => {
    commit({ showDifference: $("difference_toggle")?.checked === true });
  });
  $("toggle_chart")?.addEventListener("change", () => {
    commit({ showChart: $("toggle_chart")?.checked !== false });
  });
  $("jump_period")?.addEventListener("change", jumpToPeriod);
  $("swap_series_btn")?.addEventListener("click", () => {
    commit({ seriesIds: swapSeriesOrder(inputs.seriesIds), showDifference: true, withheldSeriesIds: [] });
  });
  $("restore_defaults")?.addEventListener("click", () => {
    commit({
      seriesIds: [...DEFAULT_SERIES_IDS],
      withheldSeriesIds: [],
      rangeMode: "all",
      startPeriod: null,
      endPeriod: null,
      showDifference: false,
      showChart: true,
      view: "annual",
      aggregation: "avg",
    });
  });
  document.querySelectorAll("[data-rate-preset]").forEach((button) => {
    button.addEventListener("click", () => {
      const preset = PRESETS.find((row) => row.id === button.getAttribute("data-rate-preset"));
      if (!preset) return;
      commit({ seriesIds: preset.seriesIds, showDifference: preset.seriesIds.length === 2, withheldSeriesIds: [] });
    });
  });
  $("download_csv")?.addEventListener("click", () => {
    const csv = downloadableCsv(window.__hirLastResult, { locale: LOCALE });
    if (!csv) return;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = IS_FR ? "taux-interet-historiques.csv" : "historical-interest-rates.csv";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(TEXT.csv);
  });
  $("copy_result_link_btn")?.addEventListener("click", async () => {
    const query = serializeShareQuery(inputs);
    if (!query || !comparisonIsShareable(inputs)) return;
    const url = `${window.location.origin}${window.location.pathname}?${query}`;
    try {
      await navigator.clipboard.writeText(url);
      setStatus(TEXT.copied);
    } catch {
      setStatus(TEXT.copyFail, true);
    }
  });
  $("retry_btn")?.addEventListener("click", () => {
    if (!manifestReady) {
      void bootManifest();
      return;
    }
    void recompute();
  });

  const observer = new MutationObserver(() => syncLanguageLinks());
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["href"] });
  syncLanguageLinks();
  void bootManifest();
}

init();
