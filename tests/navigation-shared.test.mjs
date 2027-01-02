/**
 * Permanent shared-navigation contract tests.
 * These fail against the pre-hotfix header, which omitted Calculators and
 * Understanding/Investissement from both the desktop nav and the hamburger menu.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { evaluateHeaderHtml } = require("../tools/shared-navigation-contract.cjs");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const DEFECTIVE_EN_HEADER = `
<header class="sitehead">
  <div class="sitehead-top">
    <a href="/" class="brandstack" aria-label="The Long Math home">
      <div class="brand">The Long Math</div>
    </a>
    <div class="sitehead-right">
      <button id="menuBtn" class="menu-btn" aria-expanded="false" aria-controls="menuPanel">☰</button>
    </div>
  </div>
</header>
<nav id="menuPanel" class="menu-panel" aria-label="Menu">
  <a class="menu-link" href="/">Home</a>
  <a class="menu-link" href="/about/">About</a>
  <a class="menu-link" href="/contact/">Contact</a>
</nav>
`;

const DEFECTIVE_FR_HEADER = `
<header class="sitehead">
  <button id="menuBtn" class="menu-btn" aria-controls="menuPanel">☰</button>
</header>
<nav id="menuPanel" class="menu-panel" aria-label="Menu">
  <a class="menu-link" href="/fr/">Accueil</a>
  <a class="menu-link" href="/fr/about/">À propos</a>
  <a class="menu-link" href="/fr/contact/">Contact</a>
</nav>
`;

test("defective production header fails the shared navigation contract", () => {
  const en = evaluateHeaderHtml(DEFECTIVE_EN_HEADER, "en");
  const fr = evaluateHeaderHtml(DEFECTIVE_FR_HEADER, "fr");
  assert.equal(en.ok, false);
  assert.equal(fr.ok, false);
  assert.ok(en.errors.some((e) => /Calculators/.test(e)));
  assert.ok(en.errors.some((e) => /Understanding/.test(e)));
  assert.ok(en.errors.some((e) => /primary navigation is missing/i.test(e)));
  assert.ok(fr.errors.some((e) => /Calculateurs/.test(e)));
  assert.ok(fr.errors.some((e) => /Investissement/.test(e)));
});

test("authoritative header template includes the established hub destinations", () => {
  const njk = fs.readFileSync(path.join(ROOT, "build", "templates", "partials", "header.njk"), "utf8");
  for (const needle of [
    'class="primary-nav"',
    "/calculators/",
    "/articles/investing-and-financial-literacy/",
    "/essays/",
    "Calculators",
    "Understanding",
    "Calculateurs",
    "Investissement",
    "Beyond the Numbers",
    "Au-delà des chiffres",
  ]) {
    assert.ok(njk.includes(needle), `header.njk is missing ${needle}`);
  }
});

test("source header partials keep the established hub destinations", () => {
  const en = evaluateHeaderHtml(fs.readFileSync(path.join(ROOT, "assets", "partials", "header.html"), "utf8"), "en");
  const fr = evaluateHeaderHtml(fs.readFileSync(path.join(ROOT, "assets", "partials", "header-fr.html"), "utf8"), "fr");
  assert.equal(en.ok, true, en.errors.join("\n"));
  assert.equal(fr.ok, true, fr.errors.join("\n"));
});

test("generated dist header partials restore calculator and article hubs", { skip: !fs.existsSync(path.join(ROOT, "dist", "assets", "partials", "header.html")) }, () => {
  const en = evaluateHeaderHtml(fs.readFileSync(path.join(ROOT, "dist", "assets", "partials", "header.html"), "utf8"), "en");
  const fr = evaluateHeaderHtml(fs.readFileSync(path.join(ROOT, "dist", "assets", "partials", "header-fr.html"), "utf8"), "fr");
  assert.equal(en.ok, true, en.errors.join("\n"));
  assert.equal(fr.ok, true, fr.errors.join("\n"));
});
