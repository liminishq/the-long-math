import path from "node:path";
import { PATHS } from "./paths.mjs";
import { writeJson, readJson } from "./io.mjs";
import { validateAllDatasets } from "./validate-all.mjs";

export async function writeReport() {
  const validation = await validateAllDatasets();
  let registry = null;
  try {
    registry = await readJson(PATHS.registry);
  } catch {
    registry = null;
  }

  const report = {
    generatedAt: new Date().toISOString(),
    validation,
    registrySummary: registry
      ? {
          datasetCount: registry.datasetCount,
          ingested: registry.datasets.filter((d) => d.validationStatus === "passed").length,
          failed: registry.datasets.filter((d) => d.validationStatus === "failed").length,
          notIngested: registry.datasets.filter((d) => d.validationStatus === "not_ingested").length,
        }
      : null,
  };

  const outPath = path.join(PATHS.reports, "latest.json");
  await writeJson(outPath, report);
  return report;
}