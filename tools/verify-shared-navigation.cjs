/**
 * Fail the production build if generated shared navigation omits the calculator
 * or article hubs, or if a published page has no shared header mount.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { evaluateHeaderHtml, pageUsesSharedHeader } = require("./shared-navigation-contract.cjs");

const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "dist");

function walkHtml(dir, base = "", out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const rel = base ? `${base}/${name}` : name;
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walkHtml(full, rel, out);
    else if (name.endsWith(".html")) out.push(rel.split(path.sep).join("/"));
  }
  return out;
}

function main() {
  const errors = [];
  if (!fs.existsSync(DIST)) {
    console.error("verify-shared-navigation: dist/ missing; run build first.");
    process.exit(1);
  }

  const enHeader = path.join(DIST, "assets", "partials", "header.html");
  const frHeader = path.join(DIST, "assets", "partials", "header-fr.html");
  if (!fs.existsSync(enHeader) || !fs.existsSync(frHeader)) {
    errors.push("Generated header partials are missing from dist/assets/partials/.");
  } else {
    const en = evaluateHeaderHtml(fs.readFileSync(enHeader, "utf8"), "en");
    const fr = evaluateHeaderHtml(fs.readFileSync(frHeader, "utf8"), "fr");
    for (const e of en.errors) errors.push(`dist/assets/partials/header.html: ${e}`);
    for (const e of fr.errors) errors.push(`dist/assets/partials/header-fr.html: ${e}`);
  }

  const pages = walkHtml(DIST).filter((rel) => !rel.startsWith("assets/partials/"));
  let checked = 0;
  for (const rel of pages) {
    if (
      rel.startsWith("tools/") ||
      rel.includes("/tests/") ||
      rel.includes("/node_modules/") ||
      rel.startsWith("node_modules/")
    ) {
      continue;
    }
    const html = fs.readFileSync(path.join(DIST, rel), "utf8");
    if (!/<html[\s>]/i.test(html)) continue;
    // Redirect stubs are not reader-facing navigation surfaces.
    if (/http-equiv="refresh"/i.test(html)) continue;
    checked += 1;
    const lang = rel === "fr" || rel.startsWith("fr/") ? "fr" : "en";
    if (/id="site-header"/.test(html)) {
      continue;
    }
    if (/class="sitehead"/.test(html) || /id="menuPanel"/.test(html)) {
      const result = evaluateHeaderHtml(html, lang);
      for (const e of result.errors) errors.push(`dist/${rel}: ${e}`);
      continue;
    }
    if (pageUsesSharedHeader(html)) continue;
    errors.push(`dist/${rel}: published page has no shared header mount or inline navigation.`);
  }

  if (errors.length) {
    console.error("verify-shared-navigation:\n");
    for (const e of errors) console.error("  - " + e);
    process.exit(1);
  }

  console.log(
    `verify-shared-navigation: OK (${checked} published HTML pages; EN/FR header partials include Calculators and Understanding/Investissement).`
  );
}

main();
