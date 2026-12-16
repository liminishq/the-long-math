import path from "node:path";
import { access } from "node:fs/promises";
import { DATASET_DEFINITIONS } from "../config/datasets.mjs";
import { PATHS } from "./paths.mjs";
import { readJson, sha256File } from "./io.mjs";

export async function verifyPublicationAlignment(options = {}) {
  const mismatches = [];
  let aligned = 0;

  let registry = null;
  try {
    registry = await readJson(PATHS.registry);
  } catch {
    return { ok: false, error: "registry_missing", mismatches: [], aligned: 0 };
  }

  const registryById = new Map(registry.datasets.map((row) => [row.id, row]));

  for (const definition of DATASET_DEFINITIONS) {
    if (options.datasetId && definition.id !== options.datasetId) continue;
    if (definition.publicExport === false) continue;

    const normalizedPath = path.join(PATHS.normalized, `${definition.id}.json`);
    const publicPath = path.join(PATHS.public, `${definition.id}.json`);
    const reg = registryById.get(definition.id);
    if (!reg) {
      mismatches.push({ id: definition.id, kind: "missing_registry_row" });
      continue;
    }

    let normalizedExists = true;
    let publicExists = true;
    try {
      await access(normalizedPath);
    } catch {
      normalizedExists = false;
    }
    try {
      await access(publicPath);
    } catch {
      publicExists = false;
    }

    if (reg.validationStatus === "passed" && normalizedExists) {
      const normalizedPayload = await readJson(normalizedPath);
      if (!normalizedPayload.validation?.ok) {
        mismatches.push({ id: definition.id, kind: "canonical_validation_not_ok" });
        continue;
      }
    }

    const normalizedChecksum = normalizedExists
      ? await sha256File(normalizedPath)
      : null;
    const publicChecksum = publicExists ? await sha256File(publicPath) : null;

    if (reg.normalizedChecksum && normalizedChecksum && reg.normalizedChecksum !== normalizedChecksum) {
      mismatches.push({
        id: definition.id,
        kind: "registry_canonical_checksum_mismatch",
        registry: reg.normalizedChecksum,
        file: normalizedChecksum,
      });
      continue;
    }

    if (normalizedExists && publicExists && normalizedChecksum !== publicChecksum) {
      mismatches.push({
        id: definition.id,
        kind: "canonical_public_checksum_mismatch",
        canonical: normalizedChecksum,
        public: publicChecksum,
      });
      continue;
    }

    if (reg.publicChecksum && publicChecksum && reg.publicChecksum !== publicChecksum) {
      mismatches.push({
        id: definition.id,
        kind: "registry_public_checksum_mismatch",
        registry: reg.publicChecksum,
        file: publicChecksum,
      });
      continue;
    }

    aligned += 1;
  }

  return {
    ok: mismatches.length === 0,
    aligned,
    mismatches,
    registryGeneratedAt: registry.generatedAt,
  };
}