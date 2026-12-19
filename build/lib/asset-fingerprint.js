"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const AUTHORED_FRENCH_PAGES = [
  "fr/calculators/historical-interest-rates/index.html",
  "fr/calculators/historical-interest-rates/methodology/index.html",
];

function shouldMirrorGeneratedFrenchHtml(relativePath) {
  const rel = String(relativePath || "").replace(/\\/g, "/");
  return !AUTHORED_FRENCH_PAGES.includes(rel);
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function toPosixPath(p) {
  return p.split(path.sep).join("/");
}

function shortHash(content) {
  return crypto.createHash("sha256").update(content).digest("hex").slice(0, 10);
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function writeUtf8HtmlWithRetry(absPath, html) {
  let lastErr;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      fs.writeFileSync(absPath, html, "utf8");
      return;
    } catch (err) {
      lastErr = err;
      const code = err && err.code;
      if (code !== "EBUSY" && code !== "UNKNOWN" && code !== "EPERM") throw err;
      sleepMs(Math.min(200, 20 * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}

/**
 * Fingerprint JS/CSS under distRoot and rewrite HTML in that tree to the current hashes.
 * Already-hashed filenames are left alone, so a source page that was copied back with an
 * old hash would keep it. Authored French rate pages are therefore not copied back.
 */
function fingerprintDistAssets(distRoot) {
  const assetRoots = [path.join(distRoot, "assets", "js"), path.join(distRoot, "assets", "css")];
  const map = new Map();

  for (const root of assetRoots) {
    const ext = root.endsWith(path.sep + "js") ? ".js" : ".css";
    for (const file of walkFiles(root)) {
      if (!file.endsWith(ext)) continue;
      const base = path.basename(file);
      if (/\.[0-9a-f]{10}\.(js|css)$/.test(base)) continue;
      const content = fs.readFileSync(file);
      const hash = shortHash(content);
      const parsed = path.parse(file);
      const hashedName = `${parsed.name}.${hash}${parsed.ext}`;
      const hashedFile = path.join(parsed.dir, hashedName);
      fs.writeFileSync(hashedFile, content);
      const origWebPath = "/" + toPosixPath(path.relative(distRoot, file));
      const hashedWebPath = "/" + toPosixPath(path.relative(distRoot, hashedFile));
      map.set(origWebPath, hashedWebPath);
    }
  }

  const htmlFiles = walkFiles(distRoot).filter((file) => file.endsWith(".html"));
  for (const htmlPath of htmlFiles) {
    let html = fs.readFileSync(htmlPath, "utf8");
    for (const [orig, hashed] of map.entries()) {
      const escaped = orig.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`${escaped}(?:\\?[^"'\\s>]*)?`, "g");
      html = html.replace(re, hashed);
    }
    writeUtf8HtmlWithRetry(htmlPath, html);
  }

  const manifest = {};
  for (const [key, value] of map.entries()) manifest[key] = value;
  fs.mkdirSync(path.join(distRoot, "assets", "data"), { recursive: true });
  fs.writeFileSync(
    path.join(distRoot, "assets", "data", "asset-manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf8"
  );
  return manifest;
}

module.exports = {
  AUTHORED_FRENCH_PAGES,
  shouldMirrorGeneratedFrenchHtml,
  fingerprintDistAssets,
};
