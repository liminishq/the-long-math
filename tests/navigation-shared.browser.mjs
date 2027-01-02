/**
 * Browser regression for shared header and hamburger navigation.
 * Serves dist/ and clicks through to the calculator and article hubs.
 *
 * Usage:
 *   node tests/navigation-shared.browser.mjs
 *   TLM_BASE=http://127.0.0.1:4173 node tests/navigation-shared.browser.mjs
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");

function loadPlaywright() {
  const candidates = [
    path.join(ROOT, "node_modules", "playwright"),
    path.join(ROOT, "tools", "node_modules", "playwright"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return require(dir);
  }
  throw new Error("Playwright is required. Install it in tools/ or the repository root.");
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".woff2": "font/woff2",
};

function serveDist(port) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.normalize(path.join(DIST, rel.replace(/^\//, "")));
    if (!file.startsWith(DIST)) {
      res.writeHead(403);
      res.end("forbidden");
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("not found");
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
      res.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

const PAGES = [
  { id: "home-en", path: "/", lang: "en" },
  { id: "calcs-en", path: "/calculators/", lang: "en" },
  { id: "advisor-en", path: "/calculators/advisor-fee/", lang: "en" },
  { id: "method-en", path: "/calculators/advisor-fee/methodology/", lang: "en" },
  { id: "articles-en", path: "/articles/investing-and-financial-literacy/", lang: "en" },
  { id: "article-en", path: "/articles/investing-and-financial-literacy/compound-interest/", lang: "en" },
  { id: "essays-en", path: "/essays/", lang: "en" },
  { id: "about-en", path: "/about/", lang: "en" },
  { id: "contact-en", path: "/contact/", lang: "en" },
  { id: "home-fr", path: "/fr/", lang: "fr" },
  { id: "calcs-fr", path: "/fr/calculators/", lang: "fr" },
  { id: "advisor-fr", path: "/fr/calculators/advisor-fee/", lang: "fr" },
  { id: "method-fr", path: "/fr/calculators/advisor-fee/methodology/", lang: "fr" },
  { id: "articles-fr", path: "/fr/articles/investing-and-financial-literacy/", lang: "fr" },
  { id: "article-fr", path: "/fr/articles/investing-and-financial-literacy/compound-interest/", lang: "fr" },
  { id: "essays-fr", path: "/fr/essays/", lang: "fr" },
  { id: "about-fr", path: "/fr/about/", lang: "fr" },
];

const HUBS = {
  en: {
    calc: { href: "/calculators/", label: "Calculators", title: /Tools and Calculators/, h1: /Tools and Calculators/ },
    articles: {
      href: "/articles/investing-and-financial-literacy/",
      label: "Understanding",
      title: /Investment and Financial Literacy/,
      h1: /Investment and Financial Literacy/,
    },
  },
  fr: {
    calc: { href: "/fr/calculators/", label: "Calculateurs", title: /Outils et calculateurs/, h1: /Outils et calculateurs/ },
    articles: {
      href: "/fr/articles/investing-and-financial-literacy/",
      label: "Investissement",
      title: /Investissement et culture financière/,
      h1: /Investissement et culture financière/,
    },
  },
};

function fail(failures, message) {
  failures.push(message);
  console.error("FAIL", message);
}

async function assertHub(page, hub, failures, context) {
  const title = await page.title();
  const h1 = ((await page.locator("h1").first().textContent()) || "").trim();
  const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
  if (!hub.title.test(title) || !hub.h1.test(h1)) {
    fail(failures, `${context}: landed on title="${title}" h1="${h1}" url=${page.url()}`);
  }
  if (/^The Long Math$/.test(title) && !hub.title.test(title)) {
    fail(failures, `${context}: destination looks like a homepage fallback`);
  }
  if (canonical && canonical.endsWith("thelongmath.com/") && !page.url().endsWith("/")) {
    fail(failures, `${context}: canonical homepage fallback ${canonical}`);
  }
}

async function openMenuIfNeeded(page, viewportWidth) {
  if (viewportWidth >= 768) return;
  const btn = page.locator("#menuBtn");
  await btn.click();
  await page.waitForFunction(() => document.getElementById("menuPanel")?.classList.contains("open"));
}

async function runEngine(playwright, browserType, browserName, base, failures) {
  const browser = await browserType.launch({ headless: true });
  try {
    for (const viewport of [
      { id: "desktop", width: 1280, height: 800 },
      { id: "tablet", width: 768, height: 1024 },
      { id: "mobile", width: 390, height: 844 },
    ]) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
      const page = await context.newPage();
      for (const spec of PAGES) {
        const hubs = HUBS[spec.lang];
        await page.goto(base + spec.path, { waitUntil: "load" });
        await page.waitForSelector("header.sitehead", { timeout: 15000 });

        const primaryCount = await page.locator(".primary-nav a").count();
        const menuCount = await page.locator("#menuPanel a.menu-link").count();
        if (primaryCount < 6) fail(failures, `${browserName} ${viewport.id} ${spec.id}: primary nav has ${primaryCount} links`);
        if (menuCount < 6) fail(failures, `${browserName} ${viewport.id} ${spec.id}: hamburger has ${menuCount} links`);

        if (viewport.width >= 768) {
          const calcVisible = await page.locator(`.primary-nav a[href="${hubs.calc.href}"]`).isVisible();
          const artVisible = await page.locator(`.primary-nav a[href="${hubs.articles.href}"]`).isVisible();
          if (!calcVisible) fail(failures, `${browserName} ${viewport.id} ${spec.id}: Calculators link not visible`);
          if (!artVisible) fail(failures, `${browserName} ${viewport.id} ${spec.id}: Articles hub link not visible`);
        } else {
          const btnVisible = await page.locator("#menuBtn").isVisible();
          if (!btnVisible) fail(failures, `${browserName} ${viewport.id} ${spec.id}: hamburger button not visible`);
          await openMenuIfNeeded(page, viewport.width);
          const calcVisible = await page.locator(`#menuPanel a.menu-link[href="${hubs.calc.href}"]`).isVisible();
          const artVisible = await page.locator(`#menuPanel a.menu-link[href="${hubs.articles.href}"]`).isVisible();
          if (!calcVisible) fail(failures, `${browserName} ${viewport.id} ${spec.id}: hamburger Calculators not visible`);
          if (!artVisible) fail(failures, `${browserName} ${viewport.id} ${spec.id}: hamburger Articles hub not visible`);
          await page.keyboard.press("Escape");
          const stillOpen = await page.evaluate(() => document.getElementById("menuPanel")?.classList.contains("open"));
          if (stillOpen) fail(failures, `${browserName} ${viewport.id} ${spec.id}: Escape did not close the menu`);
        }
      }

      // Click-through from About, including a fresh reload.
      const about = specLangPath(viewport, "en");
      await page.goto(base + about, { waitUntil: "load" });
      await page.reload({ waitUntil: "load" });
      await page.waitForSelector("header.sitehead");
      await openMenuIfNeeded(page, viewport.width);
      const calcSel =
        viewport.width >= 768
          ? `.primary-nav a[href="${HUBS.en.calc.href}"]`
          : `#menuPanel a.menu-link[href="${HUBS.en.calc.href}"]`;
      await page.locator(calcSel).click();
      await page.waitForLoadState("load");
      await assertHub(page, HUBS.en.calc, failures, `${browserName} ${viewport.id} about->calculators`);

      await page.goto(base + about, { waitUntil: "load" });
      await page.waitForSelector("header.sitehead");
      await openMenuIfNeeded(page, viewport.width);
      const artSel =
        viewport.width >= 768
          ? `.primary-nav a[href="${HUBS.en.articles.href}"]`
          : `#menuPanel a.menu-link[href="${HUBS.en.articles.href}"]`;
      await page.locator(artSel).click();
      await page.waitForLoadState("load");
      await assertHub(page, HUBS.en.articles, failures, `${browserName} ${viewport.id} about->articles`);

      // Active hub must still expose a working hub link.
      await page.goto(base + HUBS.en.calc.href, { waitUntil: "load" });
      await page.waitForSelector("header.sitehead");
      await openMenuIfNeeded(page, viewport.width);
      await page.locator(calcSel).click();
      await page.waitForLoadState("load");
      await assertHub(page, HUBS.en.calc, failures, `${browserName} ${viewport.id} calculators hub self-link`);

      // French click-through from a calculator page.
      await page.goto(base + "/fr/calculators/advisor-fee/", { waitUntil: "load" });
      await page.waitForSelector("header.sitehead");
      await openMenuIfNeeded(page, viewport.width);
      const frArtSel =
        viewport.width >= 768
          ? `.primary-nav a[href="${HUBS.fr.articles.href}"]`
          : `#menuPanel a.menu-link[href="${HUBS.fr.articles.href}"]`;
      await page.locator(frArtSel).click();
      await page.waitForLoadState("load");
      await assertHub(page, HUBS.fr.articles, failures, `${browserName} ${viewport.id} fr calculator->articles`);

      // Keyboard: open menu with Enter on mobile, close with Escape.
      if (viewport.width < 768) {
        await page.goto(base + "/about/", { waitUntil: "load" });
        await page.waitForSelector("#menuBtn");
        await page.locator("#menuBtn").focus();
        await page.keyboard.press("Enter");
        const opened = await page.evaluate(() => document.getElementById("menuPanel")?.classList.contains("open"));
        if (!opened) fail(failures, `${browserName} ${viewport.id}: Enter did not open the hamburger menu`);
        await page.keyboard.press("Escape");
        const closed = await page.evaluate(() => !document.getElementById("menuPanel")?.classList.contains("open"));
        if (!closed) fail(failures, `${browserName} ${viewport.id}: Escape did not close the keyboard-opened menu`);
        const expanded = await page.locator("#menuBtn").getAttribute("aria-expanded");
        if (expanded !== "false") fail(failures, `${browserName} ${viewport.id}: aria-expanded stayed ${expanded} after Escape`);
      }

      await context.close();
    }
  } finally {
    await browser.close();
  }
}

function specLangPath() {
  return "/about/";
}

async function main() {
  if (!fs.existsSync(path.join(DIST, "index.html"))) {
    console.error("dist/ is missing. Run npm run build first.");
    process.exit(1);
  }
  const playwright = loadPlaywright();
  const port = Number(process.env.TLM_PORT || 4177);
  const externalBase = process.env.TLM_BASE;
  let server = null;
  const base = externalBase || `http://127.0.0.1:${port}`;
  if (!externalBase) server = await serveDist(port);

  const failures = [];
  try {
    await runEngine(playwright, playwright.chromium, "chromium", base, failures);
    await runEngine(playwright, playwright.webkit, "webkit", base, failures);
  } finally {
    if (server) server.close();
  }

  if (failures.length) {
    console.error(`navigation-shared.browser: ${failures.length} failure(s)`);
    process.exit(1);
  }
  console.log("navigation-shared.browser: OK (Chromium and WebKit; desktop, tablet, mobile; EN and FR click-through).");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
