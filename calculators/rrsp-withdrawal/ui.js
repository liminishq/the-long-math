import {
  SUPPORTED_TAX_YEARS,
  computeRrspWithdrawal,
  DISPLAY_MATERIALITY_DOLLARS
} from "./engine.js";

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

  const $ = (id) => document.getElementById(id);
  const TEXT = {
    calculating: "Calculating…",
    ready: "",
    firstYear: "in the first year",
    baselineWithdrawal: "No discretionary first-year RRSP withdrawal",
    baselineTarget: "RRIF minimums only",
    perYear: "per year, in starting-year dollars, then indexed",
    pvDifferenceLower: (amount) =>
      `Modeled PV tax difference: tax-smoothing is ${amount} lower than leaving the RRSP alone.`,
    pvDifferenceHigher: (amount) =>
      `Modeled PV tax difference: tax-smoothing is ${amount} higher than leaving the RRSP alone.`,
    pvEquivalent: "Modeled PV tax difference: the two strategies are effectively equivalent under these assumptions.",
    chartFallback: (base, opt) =>
      `Line chart of registered balances by age. Leave RRSP alone ends at ${base}. Tax-smoothing ends at ${opt}.`,
    errors: {
      rrsp_balance: "RRSP balance must be zero or a positive amount.",
      start_age: "Enter a valid age when withdrawals begin.",
      planning_age: "Enter a valid planning age.",
      planning_age_order: "Planning age must be greater than the age when withdrawals begin.",
      age_out_of_range: "Ages must be between 18 and 110.",
      return_rate: "Expected annual return must be greater than −100% and no more than 100%.",
      inflation_rate: "Inflation must be greater than −100% and no more than 100%.",
      province: "Choose a province or territory.",
      tax_year: "Choose a starting tax year.",
      cpp_amount: "CPP income cannot be negative.",
      oas_amount: "OAS income cannot be negative.",
      pension_amount: "Pension income cannot be negative.",
      other_amount: "Other taxable income cannot be negative.",
      cpp_start_age: "Enter a valid CPP starting age.",
      oas_start_age: "Enter a valid OAS starting age.",
      pension_start_age: "Enter a valid pension starting age.",
      other_start_age: "Enter a valid starting age for other income.",
      cpp_indexation: "CPP indexation must be greater than −100%.",
      oas_indexation: "OAS indexation must be greater than −100%.",
      pension_indexation: "Pension indexation must be greater than −100%.",
      other_indexation: "Other-income indexation must be greater than −100%.",
      pension_end_age: "Enter a valid pension ending age, or leave it blank.",
      other_end_age: "Enter a valid ending age for other income, or leave it blank.",
      pension_age_order: "Pension ending age cannot be before the starting age.",
      other_age_order: "Other-income ending age cannot be before the starting age."
    }
  };

  function fmtMoney(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return "$–";
    return n.toLocaleString("en-CA", {
      style: "currency",
      currency: "CAD",
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    });
  }

  function fmtCompactMoney(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fmtMoney(value);
    const abs = Math.abs(n);
    if (abs >= 1e6) return `$${(n / 1e6).toFixed(2)} million`;
    return fmtMoney(n);
  }

  function cssVar(name, fallback) {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name);
    return value && value.trim() ? value.trim() : fallback;
  }

  function readInputs() {
    return {
      rrspBalance: $("rrspBalance").value,
      startAge: $("startAge").value,
      planningAge: $("planningAge").value,
      annualReturn: $("annualReturn").value,
      province: $("province").value,
      taxYear: $("taxYear").value,
      inflation: $("inflation").value,
      cppAmount: $("cppAmount").value,
      cppStartAge: $("cppStartAge").value,
      cppIndexation: $("cppIndexation").value,
      oasAmount: $("oasAmount").value,
      oasStartAge: $("oasStartAge").value,
      oasIndexation: $("oasIndexation").value,
      pensionAmount: $("pensionAmount").value,
      pensionStartAge: $("pensionStartAge").value,
      pensionEndAge: $("pensionEndAge").value,
      pensionIndexation: $("pensionIndexation").value,
      otherAmount: $("otherAmount").value,
      otherStartAge: $("otherStartAge").value,
      otherEndAge: $("otherEndAge").value,
      otherIndexation: $("otherIndexation").value
    };
  }

  function showErrors(errors) {
    const box = $("validationBox");
    const stack = $("resultsStack");
    if (!errors.length) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    const items = errors.map((code) => `<li>${TEXT.errors[code] || code}</li>`).join("");
    box.innerHTML = `<ul>${items}</ul>`;
    box.hidden = false;
    stack.hidden = true;
  }

  let scheduleMode = "opt";
  let lastResult = null;

  function fillCard(prefix, path) {
    $(`${prefix}Pv`).textContent = fmtMoney(path.pvIncrementalTax);
    $(`${prefix}Undiscounted`).textContent = fmtMoney(path.undiscountedIncrementalTax);
    $(`${prefix}RrifOpen`).textContent = path.firstRrifOpening == null
      ? "Not reached"
      : fmtMoney(path.firstRrifOpening);
    $(`${prefix}Terminal`).textContent = fmtMoney(path.terminalBalanceBeforeTax);
    $(`${prefix}Oas`).textContent = fmtMoney(path.oasRecoveryTax);
  }

  function renderSchedule(result) {
    const path = scheduleMode === "base" ? result.baseline : result.optimized;
    const body = $("scheduleBody");
    body.innerHTML = path.years.map((row) => `
      <tr>
        <td>${row.age}</td>
        <td>${row.calendarYear}</td>
        <td>${fmtMoney(row.totalIncomeBeforeRegistered)}</td>
        <td>${fmtMoney(row.withdrawal)}</td>
        <td>${fmtMoney(row.rrifMinimum)}</td>
        <td>${fmtMoney(row.taxableIncome)}</td>
        <td>${fmtMoney(row.totalTax)}</td>
        <td>${fmtMoney(row.oasRecoveryTax)}</td>
        <td>${fmtMoney(row.endingBalanceBeforeTerminal)}</td>
      </tr>
    `).join("");
  }

  function drawChart(result) {
    const canvas = $("rwChart");
    const fallback = $("chartFallback");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(280, rect.width || canvas.clientWidth || 640);
    const height = Math.max(220, rect.height || 280);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const base = result.baseline.years;
    const opt = result.optimized.years;
    const pad = { top: 16, right: 16, bottom: 36, left: 64 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const xMin = base[0].age;
    const xMax = base[base.length - 1].age;
    let yMax = 0;
    for (const row of base) yMax = Math.max(yMax, row.openingBalance, row.endingBalanceBeforeTerminal);
    for (const row of opt) yMax = Math.max(yMax, row.openingBalance, row.endingBalanceBeforeTerminal);
    yMax = yMax <= 0 ? 1 : yMax * 1.08;

    const mapX = (age) => pad.left + ((age - xMin) / Math.max(1, xMax - xMin)) * plotW;
    const mapY = (value) => pad.top + plotH - (value / yMax) * plotH;

    ctx.strokeStyle = cssVar("--border", "rgba(255,255,255,0.14)");
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i += 1) {
      const y = pad.top + (plotH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(width - pad.right, y);
      ctx.stroke();
    }

    ctx.fillStyle = cssVar("--muted", "#aaa");
    ctx.font = "11px sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let i = 0; i <= 4; i += 1) {
      ctx.fillText(fmtCompactMoney(yMax * (1 - i / 4)), pad.left - 8, pad.top + (plotH * i) / 4);
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const ageStep = xMax - xMin > 30 ? 10 : 5;
    for (let age = xMin; age <= xMax; age += 1) {
      if ((age - xMin) % ageStep !== 0 && age !== xMax) continue;
      ctx.fillText(String(age), mapX(age), height - pad.bottom + 8);
    }

    function strokeSeries(rows, color) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.25;
      ctx.beginPath();
      rows.forEach((row, index) => {
        const x = mapX(row.age);
        const y = mapY(row.endingBalanceBeforeTerminal);
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    strokeSeries(base, "#8fa8c4");
    strokeSeries(opt, cssVar("--accent", "#d9b46a"));
    if (fallback) {
      fallback.textContent = TEXT.chartFallback(
        fmtMoney(base[base.length - 1].endingBalanceBeforeTerminal),
        fmtMoney(opt[opt.length - 1].endingBalanceBeforeTerminal)
      );
    }
  }

  function render(result) {
    lastResult = result;
    const stack = $("resultsStack");
    stack.hidden = false;
    const smoothing = result.classification.kind === "smoothing" && !result.usedBaseline;
    const chosen = smoothing ? result.optimized : result.baseline;
    $("resultKicker").textContent = smoothing
      ? "Tax-efficient starting RRSP withdrawal"
      : "Leave RRSP alone";
    $("resultWithdrawal").textContent = fmtMoney(chosen.firstYearWithdrawal);
    $("resultWithdrawalLabel").textContent = smoothing || chosen.firstYearWithdrawal > 0.5
      ? TEXT.firstYear
      : TEXT.baselineWithdrawal;
    $("resultTarget").textContent = result.targetStartYearDollars == null
      ? TEXT.baselineTarget
      : fmtMoney(result.targetStartYearDollars);
    $("resultStatement").textContent = result.classification.statement;
    fillCard("base", result.baseline);
    fillCard("opt", result.optimized);

    const delta = result.pvDifference;
    if (!result.materialDifference || Math.abs(delta) <= DISPLAY_MATERIALITY_DOLLARS) {
      $("differenceLine").textContent = TEXT.pvEquivalent;
    } else if (delta > 0) {
      $("differenceLine").textContent = TEXT.pvDifferenceLower(fmtMoney(delta));
    } else {
      $("differenceLine").textContent = TEXT.pvDifferenceHigher(fmtMoney(-delta));
    }

    renderSchedule(result);
    drawChart(result);
  }

  let timer = null;
  let requestId = 0;

  async function calculate() {
    const id = ++requestId;
    $("statusLine").textContent = TEXT.calculating;
    const result = await computeRrspWithdrawal(readInputs());
    if (id !== requestId) return;
    $("statusLine").textContent = TEXT.ready;
    if (!result.ok) {
      showErrors(result.errors);
      return;
    }
    showErrors([]);
    render(result);
  }

  function scheduleCalculate() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      calculate().catch((err) => {
        console.error(err);
        $("statusLine").textContent = "The calculation could not be completed.";
      });
    }, 250);
  }

  function populateSelects() {
    const province = $("province");
    PROVINCES.forEach(([code, name]) => {
      const opt = document.createElement("option");
      opt.value = code;
      opt.textContent = name;
      if (code === "ON") opt.selected = true;
      province.appendChild(opt);
    });
    const year = $("taxYear");
    SUPPORTED_TAX_YEARS.forEach((y) => {
      const opt = document.createElement("option");
      opt.value = String(y);
      opt.textContent = String(y);
      if (y === SUPPORTED_TAX_YEARS[SUPPORTED_TAX_YEARS.length - 1]) opt.selected = true;
      year.appendChild(opt);
    });
  }

  function bind() {
    populateSelects();
    const ids = [
      "rrspBalance", "startAge", "planningAge", "annualReturn", "province", "taxYear", "inflation",
      "cppAmount", "cppStartAge", "cppIndexation", "oasAmount", "oasStartAge", "oasIndexation",
      "pensionAmount", "pensionStartAge", "pensionEndAge", "pensionIndexation",
      "otherAmount", "otherStartAge", "otherEndAge", "otherIndexation"
    ];
    ids.forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("input", scheduleCalculate);
      el.addEventListener("change", scheduleCalculate);
    });
    $("tabOpt").addEventListener("click", () => {
      scheduleMode = "opt";
      $("tabOpt").classList.add("is-active");
      $("tabBase").classList.remove("is-active");
      $("tabOpt").setAttribute("aria-selected", "true");
      $("tabBase").setAttribute("aria-selected", "false");
      if (lastResult) renderSchedule(lastResult);
    });
    $("tabBase").addEventListener("click", () => {
      scheduleMode = "base";
      $("tabBase").classList.add("is-active");
      $("tabOpt").classList.remove("is-active");
      $("tabBase").setAttribute("aria-selected", "true");
      $("tabOpt").setAttribute("aria-selected", "false");
      if (lastResult) renderSchedule(lastResult);
    });
    window.addEventListener("resize", () => {
      if (lastResult) drawChart(lastResult);
    });
    scheduleCalculate();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})();
