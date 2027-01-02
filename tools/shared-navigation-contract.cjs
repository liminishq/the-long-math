/**
 * Shared navigation contract for generated header partials and published pages.
 * The pre-hotfix dist header contained only Home / About / Contact and no primary nav.
 */
"use strict";

const REQUIRED = {
  en: {
    prefix: "",
    primaryLabel: "Primary navigation",
    links: [
      { text: "Home", path: "/" },
      { text: "Calculators", path: "/calculators/" },
      { text: "Understanding", path: "/articles/investing-and-financial-literacy/" },
      { text: "Beyond the Numbers", path: "/essays/" },
      { text: "About", path: "/about/" },
      { text: "Contact", path: "/contact/" },
    ],
  },
  fr: {
    prefix: "/fr",
    primaryLabel: "Primary navigation",
    links: [
      { text: "Accueil", path: "/" },
      { text: "Calculateurs", path: "/calculators/" },
      { text: "Investissement", path: "/articles/investing-and-financial-literacy/" },
      { text: "Au-delà des chiffres", path: "/essays/" },
      { text: "À propos", path: "/about/" },
      { text: "Contact", path: "/contact/" },
    ],
  },
};

function hrefFor(lang, localePath) {
  const prefix = REQUIRED[lang].prefix;
  if (localePath === "/") return prefix ? prefix + "/" : "/";
  return prefix + localePath;
}

function extractAnchors(html, selectorHint) {
  const anchors = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const attrs = m[1];
    const text = m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    const href = (attrs.match(/\bhref="([^"]*)"/) || [])[1] || "";
    const localePath = (attrs.match(/\bdata-locale-path="([^"]*)"/) || [])[1] || "";
    const cls = (attrs.match(/\bclass="([^"]*)"/) || [])[1] || "";
    anchors.push({ attrs, text, href, localePath, cls, selectorHint });
  }
  return anchors;
}

function evaluateHeaderHtml(html, lang) {
  const spec = REQUIRED[lang];
  const errors = [];
  if (!spec) {
    return { ok: false, errors: [`Unknown language: ${lang}`], primary: [], menu: [] };
  }
  if (!html || !html.includes("sitehead")) {
    errors.push("Header HTML is missing the sitehead chrome.");
  }
  if (!/class="primary-nav"/.test(html)) {
    errors.push("Desktop primary navigation is missing.");
  }
  if (!/id="menuPanel"/.test(html) || !/id="menuBtn"/.test(html)) {
    errors.push("Hamburger menu markup is missing.");
  }

  const primaryBlock = (html.match(/<ul class="primary-nav-list">([\s\S]*?)<\/ul>/) || [])[1] || "";
  const menuBlock = (html.match(/<nav id="menuPanel"[\s\S]*?<\/nav>/) || [])[0] || "";
  const primary = extractAnchors(primaryBlock);
  const menu = extractAnchors(menuBlock).filter((a) => /\bmenu-link\b/.test(a.cls));

  for (const expected of spec.links) {
    const wantHref = hrefFor(lang, expected.path);
    const primaryHit = primary.find((a) => a.text === expected.text);
    const menuHit = menu.find((a) => a.text === expected.text);
    if (!primaryHit) {
      errors.push(`Primary nav is missing "${expected.text}".`);
    } else {
      if (primaryHit.href !== wantHref && primaryHit.href !== expected.path) {
        errors.push(`Primary nav "${expected.text}" href is "${primaryHit.href}", expected "${wantHref}".`);
      }
      if (primaryHit.localePath && primaryHit.localePath !== expected.path) {
        errors.push(`Primary nav "${expected.text}" data-locale-path is "${primaryHit.localePath}".`);
      }
    }
    if (!menuHit) {
      errors.push(`Hamburger menu is missing "${expected.text}".`);
    } else {
      if (menuHit.href !== wantHref && menuHit.href !== expected.path) {
        errors.push(`Hamburger "${expected.text}" href is "${menuHit.href}", expected "${wantHref}".`);
      }
      if (menuHit.localePath && menuHit.localePath !== expected.path) {
        errors.push(`Hamburger "${expected.text}" data-locale-path is "${menuHit.localePath}".`);
      }
    }
  }

  const primaryTexts = primary.map((a) => a.text);
  const menuTexts = menu.map((a) => a.text);
  const expectedTexts = spec.links.map((l) => l.text);
  if (primaryTexts.join("|") !== expectedTexts.join("|") && primary.length) {
    errors.push(`Primary nav order is [${primaryTexts.join(", ")}], expected [${expectedTexts.join(", ")}].`);
  }
  if (menuTexts.join("|") !== expectedTexts.join("|") && menu.length) {
    errors.push(`Hamburger order is [${menuTexts.join(", ")}], expected [${expectedTexts.join(", ")}].`);
  }

  return {
    ok: errors.length === 0,
    errors,
    primary,
    menu,
  };
}

function pageUsesSharedHeader(html) {
  return /id="site-header"/.test(html) || /class="sitehead"/.test(html) || /id="menuPanel"/.test(html);
}

module.exports = {
  REQUIRED,
  hrefFor,
  evaluateHeaderHtml,
  pageUsesSharedHeader,
};
