import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULTS,
  EQUITY_MARKETS,
  parseShareQuery,
  serializeShareQuery,
} from "../calculators/historical-stock-market-returns/engine.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

const REQUIRED_IDS = [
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
  "metric_loss",
  "metric_median",
  "metric_worst",
  "metric_best",
  "metric_ending",
  "chart_distribution",
  "chart_frequency",
  "chart_rolling",
  "download_csv",
  "copy_result_link_btn",
  "windows_table_body",
  "stats_table_body",
  "results_detail",
  "horizon_ref_body",
  "perspective_banner",
  "primary_perspective_label",
  "comparison_perspective_label",
  "headline_context",
  "results_shared_note",
  "horizon_unavailable",
  "horizon_recovery_btn",
  "dataset_fingerprints",
  "show_outer_range",
  "chart_frequency_legend",
  "chart_rolling_legend",
  "legend_compare_label",
];

test("English and French calculator pages share the same control IDs", () => {
  const en = read("calculators/historical-stock-market-returns/index.html");
  const fr = read("fr/calculators/historical-stock-market-returns/index.html");
  for (const id of REQUIRED_IDS) {
    assert.match(en, new RegExp(`id="${id}"`));
    assert.match(fr, new RegExp(`id="${id}"`));
  }
});

test("default HTML state matches engine defaults", () => {
  const en = read("calculators/historical-stock-market-returns/index.html");
  assert.match(en, /id="currency"[^>]*>[\s\S]*value="USD" selected/);
  assert.match(en, /id="inflation_adjusted" type="checkbox"/);
  assert.doesNotMatch(en, /id="inflation_adjusted"[^>]*checked/);
  assert.match(en, /value="usd_real" selected/);
  assert.match(en, /id="initial_investment"[^>]*value="10000"/);
  assert.match(en, /id="holding_years"[^>]*value="10"/);
  assert.match(en, /id="annualized_threshold"[^>]*value="0"/);
  assert.match(en, /id="period_preset"[\s\S]*value="all" selected/);
  assert.equal(DEFAULTS.marketId, EQUITY_MARKETS[0].id);
});

test("hreflang, canonical, and language tags are present", () => {
  const en = read("calculators/historical-stock-market-returns/index.html");
  const fr = read("fr/calculators/historical-stock-market-returns/index.html");
  assert.match(en, /<html lang="en-CA">/);
  assert.match(fr, /<html lang="fr-CA">/);
  assert.match(en, /hreflang="fr"/);
  assert.match(fr, /hreflang="en"/);
  assert.match(en, /rel="canonical" href="https:\/\/www.thelongmath.com\/calculators\/historical-stock-market-returns\/"/);
  assert.match(fr, /rel="canonical" href="https:\/\/www.thelongmath.com\/fr\/calculators\/historical-stock-market-returns\/"/);
});

test("FAQ structured data matches visible FAQ summaries", () => {
  const en = read("calculators/historical-stock-market-returns/index.html");
  const questions = [...en.matchAll(/"name": "([^"]+)"/g)]
    .map((row) => row[1])
    .filter((name) => name.includes("?"));
  assert.ok(questions.length >= 5);
  for (const question of questions) {
    const htmlQuestion = question.replace(/&/g, "&amp;");
    assert.ok(
      en.includes(`<summary>${question}</summary>`) || en.includes(`<summary>${htmlQuestion}</summary>`),
      question
    );
  }
});

test("both supported markets appear and planned indices are not listed", () => {
  assert.equal(EQUITY_MARKETS.length, 2);
  assert.ok(EQUITY_MARKETS.some((row) => row.id === "ff-us-broad-market"));
  assert.ok(EQUITY_MARKETS.some((row) => row.id === "sp500-tr"));
  const en = read("calculators/historical-stock-market-returns/index.html");
  assert.doesNotMatch(en, /Shiller/);
  assert.doesNotMatch(en, /Monte Carlo/i);
});

test("shareable URL round-trip remains stable for UI state", () => {
  const query = serializeShareQuery({
    marketId: "sp500-tr",
    currency: "CAD",
    inflationAdjusted: false,
    comparison: "usd_real",
    initialInvestment: 5000,
    holdingYears: 7,
    periodPreset: "1990",
    annualizedThreshold: 0.06,
  });
  const restored = parseShareQuery(query);
  assert.equal(restored.marketId, "sp500-tr");
  assert.equal(restored.currency, "CAD");
  assert.equal(restored.holdingYears, 7);
  assert.equal(restored.periodPreset, "1990");
  assert.equal(restored.annualizedThreshold, 0.06);
});

test("methodology pages exist in both languages", () => {
  const en = read("calculators/historical-stock-market-returns/methodology/index.html");
  const fr = read("fr/calculators/historical-stock-market-returns/methodology/index.html");
  assert.match(en, /growthFactorCAD = growthFactorUSD/);
  assert.match(fr, /facteurDeCroissanceCAD = facteurDeCroissanceUSD/);
  assert.match(en, /October 2025/);
  assert.match(fr, /octobre 2025/);
});
