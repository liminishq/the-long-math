"use strict";

function splitPathQueryHash(rel) {
  let path = rel;
  let rest = "";
  const q = path.indexOf("?");
  const h = path.indexOf("#");
  let cut = path.length;
  if (q !== -1) cut = Math.min(cut, q);
  if (h !== -1) cut = Math.min(cut, h);
  if (cut < path.length) {
    rest = path.slice(cut);
    path = path.slice(0, cut);
  }
  if (!path.startsWith("/")) path = "/" + path;
  return { path, suffix: rest };
}

/**
 * Canonical root-relative URL for bilingual shell.
 *
 * English-only in this repo:
 * - Individual calculator pages (except advisor-fee shell in French)
 * - /fees/ hub
 * - /tools/ data pages
 *
 * @param {string} code "en" | "fr"
 * @param {string} pathPrefix "" or "/fr"
 * @param {string} rel root-relative URL
 * @returns {string}
 */
function localizeRootHref(code, pathPrefix, rel) {
  if (!rel) return rel;
  const { path, suffix } = splitPathQueryHash(rel);

  if (code !== "fr" || pathPrefix !== "/fr") {
    return path + suffix;
  }

  if (path === "/fees" || path.startsWith("/fees/")) {
    return path + suffix;
  }
  if (path === "/tools" || path.startsWith("/tools/")) {
    return path + suffix;
  }

  if (path === "/calculators" || path === "/calculators/") {
    if (!suffix) return "/fr/calculators/";
    return `/fr/calculators${suffix}`;
  }
  if (path === "/calculators/advisor-fee" || path === "/calculators/advisor-fee/") {
    if (!suffix) return "/fr/calculators/advisor-fee/";
    return `/fr/calculators/advisor-fee${suffix}`;
  }
  if (path.startsWith("/calculators/advisor-fee/")) {
    return "/fr" + path + suffix;
  }
  if (path === "/calculators/rrsp-deduction-timing" || path === "/calculators/rrsp-deduction-timing/") {
    if (!suffix) return "/fr/calculators/rrsp-deduction-timing/";
    return `/fr/calculators/rrsp-deduction-timing${suffix}`;
  }
  if (path.startsWith("/calculators/rrsp-deduction-timing/")) {
    return "/fr" + path + suffix;
  }
  if (path === "/calculators/investment-return-to-reach-goal" || path === "/calculators/investment-return-to-reach-goal/") {
    if (!suffix) return "/fr/calculators/investment-return-to-reach-goal/";
    return `/fr/calculators/investment-return-to-reach-goal${suffix}`;
  }
  if (path.startsWith("/calculators/investment-return-to-reach-goal/")) {
    return "/fr" + path + suffix;
  }
  if (path === "/calculators/cost-of-waiting-to-invest" || path === "/calculators/cost-of-waiting-to-invest/") {
    if (!suffix) return "/fr/calculators/cost-of-waiting-to-invest/";
    return `/fr/calculators/cost-of-waiting-to-invest${suffix}`;
  }
  if (path.startsWith("/calculators/cost-of-waiting-to-invest/")) {
    return "/fr" + path + suffix;
  }
  if (path === "/calculators/historical-stock-market-returns" || path === "/calculators/historical-stock-market-returns/") {
    if (!suffix) return "/fr/calculators/historical-stock-market-returns/";
    return `/fr/calculators/historical-stock-market-returns${suffix}`;
  }
  if (path.startsWith("/calculators/historical-stock-market-returns/")) {
    return "/fr" + path + suffix;
  }
  if (path === "/calculators/historical-dca-vs-lump-sum" || path === "/calculators/historical-dca-vs-lump-sum/") {
    if (!suffix) return "/fr/calculators/historical-dca-vs-lump-sum/";
    return `/fr/calculators/historical-dca-vs-lump-sum${suffix}`;
  }
  if (path.startsWith("/calculators/historical-dca-vs-lump-sum/")) {
    return "/fr" + path + suffix;
  }
  if (path === "/calculators/historical-interest-rates" || path === "/calculators/historical-interest-rates/") {
    if (!suffix) return "/fr/calculators/historical-interest-rates/";
    return `/fr/calculators/historical-interest-rates${suffix}`;
  }
  if (path.startsWith("/calculators/historical-interest-rates/")) {
    return "/fr" + path + suffix;
  }
  if (path.startsWith("/calculators/")) {
    return path + suffix;
  }

  if (path === "/") {
    if (!suffix) return "/fr/";
    return `/fr/${suffix}`;
  }

  return pathPrefix + path + suffix;
}

/**
 * After prefixRootRelativeLinks adds /fr to every root-relative href/src, undo it for
 * calculator, tool, and fee routes that exist only under English paths, except the
 * French calculators hub and advisor-fee landing page.
 *
 * @param {string} html
 * @returns {string}
 */
function fixPrefixedFrenchInternalLinks(html) {
  if (!html) return "";

  return html.replace(/href="(\/fr\/[^"#]*)"/g, (m, url) => {
    let end = url.length;
    const q = url.indexOf("?");
    const h = url.indexOf("#");
    if (q !== -1) end = Math.min(end, q);
    if (h !== -1) end = Math.min(end, h);
    const path = url.slice(0, end);
    const suf = url.slice(end);

    if (path === "/fr/tools" || path.startsWith("/fr/tools/")) {
      return `href="${path.slice(3)}${suf}"`;
    }
    if (path === "/fr/fees" || path.startsWith("/fr/fees/")) {
      return `href="${path.slice(3)}${suf}"`;
    }

    const hubPrefix = "/fr/calculators";
    if (!path.startsWith(hubPrefix)) {
      return m;
    }

    const afterHub = path.slice(hubPrefix.length);
    if (afterHub === "" || afterHub === "/") {
      if (!suf) return 'href="/fr/calculators/"';
      return `href="/fr/calculators${suf}"`;
    }

    const slugPath = afterHub.startsWith("/") ? afterHub.slice(1) : afterHub;
    const segments = slugPath.split("/").filter(Boolean);
    const first = segments[0] || "";

    if (first === "advisor-fee") {
      const normalized = slugPath.endsWith("/") ? slugPath : `${slugPath}/`;
      return `href="/fr/calculators/${normalized}${suf}"`;
    }
    if (
      first === "rrsp-deduction-timing" ||
      first === "investment-return-to-reach-goal" ||
      first === "cost-of-waiting-to-invest" ||
      first === "historical-stock-market-returns" ||
      first === "historical-dca-vs-lump-sum" ||
      first === "historical-interest-rates"
    ) {
      const normalized = slugPath.endsWith("/") ? slugPath : `${slugPath}/`;
      return `href="/fr/calculators/${normalized}${suf}"`;
    }

    return `href="/calculators/${slugPath}${suf}"`;
  });
}

module.exports = { localizeRootHref, fixPrefixedFrenchInternalLinks };
