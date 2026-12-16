import path from "node:path";
import { fileURLToPath } from "node:url";

function resolveRepoRoot() {
  if (process.env.TLM_HISTORICAL_TEST_ROOT) {
    return path.resolve(process.env.TLM_HISTORICAL_TEST_ROOT);
  }
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
}

function buildPaths() {
  const repoRoot = resolveRepoRoot();
  return {
    repoRoot,
    config: path.join(repoRoot, "scripts/historical-data/config"),
    sources: path.join(repoRoot, "data/historical/sources"),
    normalized: path.join(repoRoot, "data/historical/normalized"),
    stagingNormalized: path.join(repoRoot, "data/historical/staging/normalized"),
    public: path.join(repoRoot, "assets/data/historical"),
    registry: path.join(repoRoot, "data/historical/registry.json"),
    reports: path.join(repoRoot, "data/historical/reports"),
    snapshots: path.join(repoRoot, "data/historical/reports/snapshots"),
    checksums: path.join(repoRoot, "data/historical/checksums.json"),
    backlog: path.join(repoRoot, "data/historical/commercial-indices-backlog.json"),
  };
}

export const PATHS = buildPaths();

export function refreshPaths() {
  const next = buildPaths();
  for (const key of Object.keys(PATHS)) {
    delete PATHS[key];
  }
  Object.assign(PATHS, next);
}

export function normalizedDirForOptions(options = {}) {
  if (options.normalizedDir) return options.normalizedDir;
  if (options.staging === true) return PATHS.stagingNormalized;
  return PATHS.normalized;
}