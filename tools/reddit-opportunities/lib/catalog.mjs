import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");

export function loadJson(relPath) {
  const abs = path.isAbsolute(relPath) ? relPath : path.join(ROOT, relPath);
  return JSON.parse(fs.readFileSync(abs, "utf8"));
}

export function loadConfig() {
  return loadJson("tools/reddit-opportunities/config.json");
}

export function loadTopics() {
  return loadJson("tools/reddit-opportunities/topics.json");
}

/**
 * Live Long Math resources from search-index.json.
 * Drops hubs, methodology pages, and FR duplicates for matching noise control.
 */
export function loadLiveCatalog() {
  const index = loadJson("assets/data/search-index.json");
  return index.filter((item) => {
    if (!item || !item.url || !item.title) return false;
    if (item.url === "/calculators/" || item.url === "/articles/investing-and-financial-literacy/") {
      return false;
    }
    if (item.url.includes("/methodology/") || item.url.includes("/inspect-the-arithmetic/")) {
      return false;
    }
    if (item.url.startsWith("/fr/")) return false;
    if (item.type !== "article" && item.type !== "calculator") return false;
    return true;
  });
}

export function absoluteUrl(siteOrigin, urlPath) {
  const origin = String(siteOrigin || "https://www.thelongmath.com").replace(/\/+$/, "");
  if (/^https?:\/\//i.test(urlPath)) return urlPath;
  return origin + (urlPath.startsWith("/") ? urlPath : `/${urlPath}`);
}

export function repoRoot() {
  return ROOT;
}
