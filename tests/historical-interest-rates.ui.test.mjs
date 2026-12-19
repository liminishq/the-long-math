import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { fingerprintDistAssets, shouldMirrorGeneratedFrenchHtml } = require("../build/lib/asset-fingerprint.js");

const root = join(fileURLToPath(import.meta.url), "..", "..");

const IDS = [
  "view_mode",
  "annual_aggregation",
  "series_search",
  "series_panel",
  "results_table",
  "results_body",
  "chart_section",
  "chart_svg",
  "toggle_chart",
  "difference_toggle",
  "period_preset",
  "start_period",
  "end_period",
  "jump_period",
  "download_csv",
  "copy_result_link_btn",
  "status_line",
  "basis_label",
  "restore_defaults",
  "retry_btn",
  "swap_series_btn",
  "selection_summary",
  "date_fields",
  "chart_readout",
  "source_notices",
  "footerMount",
  "site-header",
];

test("EN and FR pages expose the same control element ids", () => {
  const en = readFileSync(
    join(root, "calculators/historical-interest-rates/index.html"),
    "utf8"
  );
  const fr = readFileSync(
    join(root, "fr/calculators/historical-interest-rates/index.html"),
    "utf8"
  );
  for (const id of IDS) {
    assert.match(en, new RegExp(`id="${id}"`));
    assert.match(fr, new RegExp(`id="${id}"`));
  }
  assert.match(en, /class="wrap hir-page"/);
  assert.match(fr, /class="wrap hir-page"/);
  assert.match(fr, /href="\/fr\/calculators\/historical-interest-rates\/methodology\/"/);
  assert.doesNotMatch(fr, /styles\.[a-f0-9]+\.css/);
  assert.doesNotMatch(fr, /site\.[a-f0-9]+\.js/);
  const frMethod = readFileSync(
    join(root, "fr/calculators/historical-interest-rates/methodology/index.html"),
    "utf8"
  );
  assert.match(frMethod, /lang="fr-CA"/);
  assert.match(frMethod, /Taux d'intérêt historiques — méthode/);
  assert.match(frMethod, /href="\/fr\/calculators\/historical-interest-rates\/"/);
  assert.match(frMethod, /hebdomadaire/);
  assert.doesNotMatch(frMethod, /styles\.[a-f0-9]+\.css/);
  assert.doesNotMatch(frMethod, /<h2>Units<\/h2>/);
});

test("authored French rate pages stay unhashed when a shared asset changes", () => {
  const fixture = mkdtempSync(join(tmpdir(), "tlm-fr-fingerprint-"));
  const source = join(fixture, "source");
  const dist = join(fixture, "dist");
  const pages = [
    "calculators/historical-interest-rates/index.html",
    "calculators/historical-interest-rates/methodology/index.html",
    "fr/calculators/historical-interest-rates/index.html",
    "fr/calculators/historical-interest-rates/methodology/index.html",
  ];
  const html = '<!doctype html><link rel="stylesheet" href="/assets/css/styles.css" />';
  try {
    mkdirSync(join(source, "assets/css"), { recursive: true });
    for (const rel of pages) {
      mkdirSync(join(source, rel, ".."), { recursive: true });
      writeFileSync(join(source, rel), html);
    }
    const authoredBefore = pages
      .filter((rel) => rel.startsWith("fr/"))
      .map((rel) => readFileSync(join(source, rel)));
    assert.equal(shouldMirrorGeneratedFrenchHtml(pages[2]), false);
    assert.equal(shouldMirrorGeneratedFrenchHtml(pages[3]), false);
    assert.equal(shouldMirrorGeneratedFrenchHtml("fr/calculators/index.html"), true);

    function buildOnce(css) {
      mkdirSync(join(dist, "assets/css"), { recursive: true });
      writeFileSync(join(dist, "assets/css/styles.css"), css);
      for (const rel of pages) {
        mkdirSync(join(dist, rel, ".."), { recursive: true });
        writeFileSync(join(dist, rel), readFileSync(join(source, rel)));
      }
      return fingerprintDistAssets(dist);
    }

    const first = buildOnce("body{color:red}");
    const second = buildOnce("body{color:blue}");
    assert.notEqual(first["/assets/css/styles.css"], second["/assets/css/styles.css"]);
    const hashed = second["/assets/css/styles.css"];
    for (const rel of pages) {
      const generated = readFileSync(join(dist, rel), "utf8");
      assert.match(generated, new RegExp(hashed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.ok(readFileSync(join(dist, hashed.slice(1))).length > 0);
    }
    pages
      .filter((rel) => rel.startsWith("fr/"))
      .forEach((rel, index) => {
        assert.deepEqual(readFileSync(join(source, rel)), authoredBefore[index]);
        assert.doesNotMatch(readFileSync(join(source, rel), "utf8"), /styles\.[a-f0-9]+\.css/);
      });
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("methodology pages link the Freddie Mac archive without a permission essay", () => {
  const en = readFileSync(join(root, "calculators/historical-interest-rates/methodology/index.html"), "utf8");
  const fr = readFileSync(join(root, "fr/calculators/historical-interest-rates/methodology/index.html"), "utf8");
  assert.match(en, /Freddie Mac historical mortgage rate archive/);
  assert.match(en, /https:\/\/www\.freddiemac\.com\/pmms\/pmms_archives/);
  assert.match(fr, /archives historiques des taux hypothécaires de Freddie Mac/);
  assert.match(fr, /https:\/\/www\.freddiemac\.com\/pmms\/pmms_archives/);
  assert.doesNotMatch(en, /Owner decision/);
  assert.doesNotMatch(fr, /Décision du propriétaire/);
});