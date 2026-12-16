#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCliArgs, readJson, writeJson } from "./lib/pipeline.mjs";
import { validateMarketData } from "./lib/validation.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "../..");

async function markValidated(indexId) {
  const dataRoot = path.join(projectRoot, "assets/data/market-indexes");
  const registryPath = path.join(dataRoot, "registry.json");
  const metadataPath = path.join(dataRoot, indexId, "metadata.json");
  const monthlyPath = path.join(dataRoot, indexId, "monthly-total-returns.json");
  const annualPath = path.join(dataRoot, indexId, "annual-total-returns.json");
  const [registry, metadata, monthly, annual] = await Promise.all([
    readJson(registryPath),
    readJson(metadataPath),
    readJson(monthlyPath),
    readJson(annualPath),
  ]);
  if (!monthly.data.length) throw new Error(`Cannot mark ${indexId} valid without monthly observations`);

  const registryEntry = registry.indexes.find((entry) => entry.id === indexId);
  if (!registryEntry) throw new Error(`Index "${indexId}" is not registered`);
  const validationDate = new Date().toISOString().slice(0, 10);
  metadata.validation = {
    status: "validated",
    date: validationDate,
    notes: ["Automated structural, continuity, derivation, compounding, and benchmark checks passed."],
  };
  metadata.updatedAt = new Date().toISOString();
  monthly.status = "validated";
  annual.status = "validated";
  registryEntry.dataStatus = "validated";

  await Promise.all([
    writeJson(registryPath, registry),
    writeJson(metadataPath, metadata),
    writeJson(monthlyPath, monthly),
    writeJson(annualPath, annual),
  ]);
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const result = await validateMarketData(projectRoot);

  for (const warning of result.warnings) console.warn(`WARN: ${warning}`);
  if (result.errors.length) {
    for (const error of result.errors) console.error(`ERROR: ${error}`);
    console.error(`Market-index validation failed with ${result.errors.length} error(s).`);
    process.exitCode = 1;
    return;
  }

  if (args["mark-valid"] === true) {
    if (!args.index || args.index === true) {
      throw new Error("--mark-valid requires --index");
    }
    await markValidated(args.index);
    const secondPass = await validateMarketData(projectRoot);
    if (secondPass.errors.length) {
      throw new Error(`Post-update validation failed: ${secondPass.errors.join("; ")}`);
    }
  }

  console.log(
    `Market-index validation passed (${result.validated.length} populated dataset(s), ${result.warnings.length} warning(s)).`
  );
}

main().catch((error) => {
  console.error(`Market-index validation failed: ${error.message}`);
  process.exitCode = 1;
});
