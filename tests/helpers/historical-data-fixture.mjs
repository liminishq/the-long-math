import path from "node:path";
import { mkdir, copyFile, readFile, writeFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { attachValidationStamp } from "../../scripts/historical-data/lib/publication-gate.mjs";
import { sha256File } from "../../scripts/historical-data/lib/io.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export async function createHistoricalFixtureRoot() {
  const root = path.join(repoRoot, "tests", "fixtures", `historical-${process.pid}-${Date.now()}`);
  await mkdir(path.join(root, "data/historical/normalized"), { recursive: true });
  await mkdir(path.join(root, "data/historical/staging/normalized"), { recursive: true });
  await mkdir(path.join(root, "assets/data/historical"), { recursive: true });
  await mkdir(path.join(root, "data/historical/reports/snapshots"), { recursive: true });
  return root;
}

export async function destroyHistoricalFixtureRoot(root) {
  await rm(root, { recursive: true, force: true });
}

export async function copyStampedDataset(datasetId, fromRoot, toRoot) {
  const src = path.join(fromRoot, "data/historical/normalized", `${datasetId}.json`);
  const dest = path.join(toRoot, "data/historical/normalized", `${datasetId}.json`);
  const payload = JSON.parse(await readFile(src, "utf8"));
  attachValidationStamp(payload);
  await writeFile(dest, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return sha256File(dest);
}

export async function copyPublicDataset(datasetId, fromRoot, toRoot) {
  const src = path.join(fromRoot, "assets/data/historical", `${datasetId}.json`);
  const dest = path.join(toRoot, "assets/data/historical", `${datasetId}.json`);
  await copyFile(src, dest);
  return sha256File(dest);
}

export function fixturePaths(root) {
  return {
    normalized: path.join(root, "data/historical/normalized"),
    staging: path.join(root, "data/historical/staging/normalized"),
    public: path.join(root, "assets/data/historical"),
    registry: path.join(root, "data/historical/registry.json"),
  };
}

export { repoRoot, sha256File };