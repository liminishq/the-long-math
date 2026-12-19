"use strict";

function isPrivateMarketDataPath(relativePath) {
  const rel = String(relativePath || "").replace(/\\/g, "/");
  return (
    rel === "scripts/market-data/source-files" ||
    rel.startsWith("scripts/market-data/source-files/") ||
    rel === "scripts/market-data/work" ||
    rel.startsWith("scripts/market-data/work/")
  );
}

function isInternalHistoricalDataPath(relativePath) {
  const rel = String(relativePath || "").replace(/\\/g, "/");
  if (rel === "data/historical/sources" || rel.startsWith("data/historical/sources/")) return true;
  if (rel === "data/historical/staging" || rel.startsWith("data/historical/staging/")) return true;
  if (rel === "data/historical/normalized" || rel.startsWith("data/historical/normalized/")) return true;
  if (rel === "data/historical/reports" || rel.startsWith("data/historical/reports/")) return true;
  if (rel === "data/historical/registry.json") return true;
  if (rel === "audit-export" || rel.startsWith("audit-export/")) return true;
  return false;
}

function isExcludedFromDistCopy(relativePath) {
  return isPrivateMarketDataPath(relativePath) || isInternalHistoricalDataPath(relativePath);
}

module.exports = {
  isPrivateMarketDataPath,
  isInternalHistoricalDataPath,
  isExcludedFromDistCopy,
};
