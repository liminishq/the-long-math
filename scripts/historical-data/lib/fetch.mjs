import path from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { DATASET_DEFINITIONS, FRENCH_BASE } from "../config/datasets.mjs";
import { PATHS } from "./paths.mjs";
import { downloadToBuffer } from "./http.mjs";
import { sha256Buffer, readJson, writeJson } from "./io.mjs";
import { getDatasetById } from "../config/datasets.mjs";
import {
  LIBRA_TBILL_SOURCE_URL,
  defaultLibraTbillSourcePath,
} from "./libra-tbill-ingest.mjs";

export async function fetchFrenchSource(dataset) {
  const dir = path.join(PATHS.sources, "kenneth_french");
  await mkdir(dir, { recursive: true });
  const dest = path.join(dir, dataset.zipFile);
  const url = `${FRENCH_BASE}${dataset.zipFile}`;
  const buffer = await downloadToBuffer(url);
  if (buffer.length < 200) {
    throw new Error(`Download suspiciously small for ${dataset.zipFile}`);
  }
  await writeFile(dest, buffer);
  return { dest, checksum: sha256Buffer(buffer), bytes: buffer.length };
}

export async function fetchLibraTbillSource() {
  const dest = defaultLibraTbillSourcePath(PATHS.sources);
  await mkdir(path.dirname(dest), { recursive: true });
  const buffer = await downloadToBuffer(LIBRA_TBILL_SOURCE_URL);
  if (buffer.length < 1000) {
    throw new Error("Libra T-bill index download suspiciously small");
  }
  await writeFile(dest, buffer);
  return { dest, checksum: sha256Buffer(buffer), bytes: buffer.length };
}

export async function fetchDatasetSources(options = {}) {
  const results = [];
  for (const dataset of DATASET_DEFINITIONS) {
    if (options.datasetId && dataset.id !== options.datasetId) continue;
    if (dataset.source === "libra_investment_management") {
      try {
        const info = await fetchLibraTbillSource();
        results.push({ id: dataset.id, ok: true, ...info });
      } catch (error) {
        results.push({ id: dataset.id, ok: false, error: error.message });
        if (!options.continueOnError) throw error;
      }
      continue;
    }
    if (dataset.source !== "kenneth_french") {
      results.push({ id: dataset.id, skipped: true, reason: "online_normalize" });
      continue;
    }
    try {
      const info = await fetchFrenchSource(dataset);
      results.push({ id: dataset.id, ok: true, ...info });
    } catch (error) {
      results.push({ id: dataset.id, ok: false, error: error.message });
      if (!options.continueOnError) throw error;
    }
  }

  const checksumPath = PATHS.checksums;
  let existing = {};
  try {
    existing = await readJson(checksumPath);
  } catch {
    existing = { sources: {} };
  }
  for (const row of results) {
    if (row.ok && row.checksum) {
      existing.sources[row.id] = {
        file: row.dest,
        checksum: row.checksum,
        bytes: row.bytes,
        fetchedAt: new Date().toISOString(),
      };
    }
  }
  await writeJson(checksumPath, existing);
  return results;
}

export async function rebuildFromRetainedSources(datasetId) {
  const dataset = getDatasetById(datasetId);
  if (dataset.source !== "kenneth_french") {
    throw new Error(`No retained source file for ${datasetId}`);
  }
  const localPath = path.join(PATHS.sources, "kenneth_french", dataset.zipFile);
  await readFile(localPath);
  return localPath;
}