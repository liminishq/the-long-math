import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

const IDS = [
  "initial_investment",
  "market",
  "currency",
  "inflation_adjusted",
  "deployment_months",
  "eval_deployment",
  "eval_custom",
  "horizon_months",
  "cash_mode",
  "cash_benchmark",
  "period_preset",
  "chart_advantage",
  "chart_distribution",
  "chart_scenario",
  "scenario_start",
  "stats_table_body",
  "download_csv",
  "copy_result_link_btn",
];

test("English and French calculator pages share controls and full-width charts", () => {
  const en = read("calculators/historical-dca-vs-lump-sum/index.html");
  const fr = read("fr/calculators/historical-dca-vs-lump-sum/index.html");
  assert.match(en, /<html lang="en-CA">/);
  assert.match(fr, /<html lang="fr-CA">/);
  assert.match(en, /rel="canonical" href="https:\/\/www.thelongmath.com\/calculators\/historical-dca-vs-lump-sum\/"/);
  assert.match(fr, /rel="canonical" href="https:\/\/www.thelongmath.com\/fr\/calculators\/historical-dca-vs-lump-sum\/"/);
  assert.match(en, /hreflang="fr" href="https:\/\/www.thelongmath.com\/fr\/calculators\/historical-dca-vs-lump-sum\/"/);
  assert.match(fr, /hreflang="en" href="https:\/\/www.thelongmath.com\/calculators\/historical-dca-vs-lump-sum\/"/);
  for (const id of IDS) {
    assert.match(en, new RegExp(`id="${id}"`));
    assert.match(fr, new RegExp(`id="${id}"`));
  }
  assert.match(en, /historical-dca-vs-lump-sum\/ui\.js/);
  assert.match(fr, /historical-dca-vs-lump-sum\/ui\.js/);
  const enShellEnd = en.indexOf("</section>", en.indexOf('class="calc-shell"'));
  const enCharts = en.indexOf('id="results_detail"');
  assert.ok(enCharts > enShellEnd);
  const frShellEnd = fr.indexOf("</section>", fr.indexOf('class="calc-shell"'));
  const frCharts = fr.indexOf('id="results_detail"');
  assert.ok(frCharts > frShellEnd);
  assert.match(en, /href="\/calculators\/historical-stock-market-returns\/"/);
  assert.match(fr, /href="\/fr\/calculators\/historical-stock-market-returns\/"/);
  assert.match(en, /capital that is already available|already available/);
  assert.match(fr, /déjà disponible/);
});

test("methodology pages, hub listings, sitemap, and search index include the calculator", () => {
  const enMethod = read("calculators/historical-dca-vs-lump-sum/methodology/index.html");
  const frMethod = read("fr/calculators/historical-dca-vs-lump-sum/methodology/index.html");
  assert.match(enMethod, /sweep_final_balance/);
  assert.match(frMethod, /sweep_final_balance/);
  assert.match(enMethod, /December 2024/);
  assert.match(frMethod, /décembre 2024/i);
  const hubEn = read("assets/i18n/en/calculators-hub.json");
  const hubFr = read("assets/i18n/fr/calculators-hub.json");
  assert.match(hubEn, /\/calculators\/historical-dca-vs-lump-sum\//);
  assert.match(hubFr, /\/calculators\/historical-dca-vs-lump-sum\//);
  const sitemap = read("sitemap.xml");
  assert.match(sitemap, /calculators\/historical-dca-vs-lump-sum\/</);
  assert.match(sitemap, /fr\/calculators\/historical-dca-vs-lump-sum\/methodology\//);
  const search = read("assets/data/search-index.json");
  assert.match(search, /\/calculators\/historical-dca-vs-lump-sum\//);
  const article = read("assets/i18n/en/articles/dollar-cost-averaging.json");
  assert.match(article, /already available/);
});

test("results disclosure and cash assumption elements exist in EN and FR pages", () => {
  const en = read("calculators/historical-dca-vs-lump-sum/index.html");
  const fr = read("fr/calculators/historical-dca-vs-lump-sum/index.html");
  assert.match(en, /id="result_cash_assumption"/);
  assert.match(en, /id="dataset_disclosure"/);
  assert.match(en, /Data sources and dataset versions/);
  assert.match(fr, /id="result_cash_assumption"/);
  assert.match(fr, /Sources de données et versions des jeux de données/);
});
