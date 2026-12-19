import path from "node:path";
import { stat } from "node:fs/promises";
import { DATASET_DEFINITIONS } from "../config/datasets.mjs";
import { PATHS } from "./paths.mjs";
import { writeJsonAtomic, readJson, sha256File } from "./io.mjs";

async function fileSize(filePath) {
  try {
    const info = await stat(filePath);
    return info.size;
  } catch {
    return null;
  }
}

export async function buildRegistry() {
  const datasets = [];
  for (const definition of DATASET_DEFINITIONS) {
    const normalizedPath = path.join(PATHS.normalized, `${definition.id}.json`);
    const publicPath = path.join(PATHS.public, `${definition.id}.json`);
    let payload = null;
    try {
      payload = await readJson(normalizedPath);
    } catch {
      // not yet ingested
    }
    const normalizedChecksum = await sha256File(normalizedPath).catch(() => null);
    const publicChecksum = await sha256File(publicPath).catch(() => null);
    datasets.push({
      id: definition.id,
      nameEn: definition.nameEn,
      nameFr: definition.nameFr,
      category: definition.category,
      assetClass: definition.assetClass,
      geography: definition.geography ?? null,
      type: definition.type,
      frequency: definition.frequency,
      currency: definition.currency ?? null,
      source: definition.source,
      returnType: payload?.returnType ?? null,
      publicExport: definition.publicExport !== false,
      normalizedPath: path.relative(PATHS.repoRoot, normalizedPath).replace(/\\/g, "/"),
      publicPath: definition.publicExport
        ? path.relative(PATHS.repoRoot, publicPath).replace(/\\/g, "/")
        : null,
      firstObservation: payload?.firstObservation ?? null,
      lastObservation: payload?.lastObservation ?? null,
      observationCount: payload?.observationCount ?? null,
      validationStatus: payload?.validation?.ok ? "passed" : payload ? "failed" : "not_ingested",
      normalizedBytes: await fileSize(normalizedPath),
      publicBytes: await fileSize(publicPath),
      sourceFileChecksum: payload?.sourceFileChecksum ?? null,
      normalizedChecksum,
      publicChecksum,
      retrievalTimestamp: payload?.retrievalTimestamp ?? null,
      dataQualityWarnings: payload?.validation?.warnings ?? [],
      knownLimitations: definition.notCommercialIndex ? [definition.notCommercialIndex] : [],
    });
  }

  const registry = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    datasetCount: datasets.length,
    datasets,
    relatedRegistries: {
      commercialMarketIndexes: "assets/data/market-indexes/registry.json",
      inflationAnnualHub: "data/cpi/countries.json",
    },
  };

  await writeJsonAtomic(PATHS.registry, registry);
  const publicDatasets = datasets.filter((row) => row.publicExport);
  const publicRegistry = {
    ...registry,
    datasetCount: publicDatasets.length,
    datasets: publicDatasets,
    publicationNote:
      "Internal-only canonical datasets with publicExport false are listed only in data/historical/registry.json.",
  };
  await writeJsonAtomic(path.join(PATHS.public, "registry.json"), publicRegistry);
  return registry;
}