#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  deriveMonthlyReturnPayload,
  parseCliArgs,
  readJson,
  writeJson,
} from "./lib/pipeline.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "../..");

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const indexId = args.index;
  if (!indexId || indexId === true) throw new Error("Missing required argument: --index");

  const registryPath = path.join(projectRoot, "assets/data/market-indexes/registry.json");
  const metadataPath = path.resolve(
    args.metadata || path.join(projectRoot, "assets/data/market-indexes", indexId, "metadata.json")
  );
  const inputPath = path.resolve(
    args.input || path.join(scriptDir, "work", indexId, "normalized-source.json")
  );
  const outputPath = path.resolve(
    args.output ||
      path.join(projectRoot, "assets/data/market-indexes", indexId, "monthly-total-returns.json")
  );

  const [registry, metadata, normalized] = await Promise.all([
    readJson(registryPath),
    readJson(metadataPath),
    readJson(inputPath),
  ]);
  const registryEntry = registry.indexes.find((entry) => entry.id === indexId);
  if (!registryEntry) throw new Error(`Index "${indexId}" is not registered`);
  if (normalized.indexId !== indexId || metadata.indexId !== indexId) {
    throw new Error("Registry, metadata, and normalized input index IDs must agree");
  }
  if (!normalized.source || normalized.source.totalReturnConfirmed !== true) {
    throw new Error("Normalized source is not explicitly confirmed as total return");
  }
  if (!normalized.data.length) throw new Error("Normalized source contains no observations");

  const firstSourceMonth = normalized.data[0].month;
  if (registryEntry.firstUsableMonth && firstSourceMonth < registryEntry.firstUsableMonth) {
    throw new Error(
      `Source begins at ${firstSourceMonth}, before the official usable month ${registryEntry.firstUsableMonth}`
    );
  }

  const version = args.version || metadata.dataVersion;
  if (!version || version === true) throw new Error("A data version is required");
  const monthly = deriveMonthlyReturnPayload(normalized, version);
  if (!monthly.data.length) {
    throw new Error("At least two monthly index levels, or one monthly return, are required");
  }
  await writeJson(outputPath, monthly);

  if (args["no-update-metadata"] !== true) {
    metadata.dataVersion = version;
    metadata.firstUsableObservation = monthly.data[0].month;
    metadata.lastUsableObservation = monthly.data[monthly.data.length - 1].month;
    metadata.source = { ...metadata.source, ...normalized.source };
    metadata.validation = {
      status: "pending",
      date: null,
      notes: ["Derived monthly returns require validation before registry activation."],
    };
    metadata.updatedAt = new Date().toISOString();
    registryEntry.lastAvailableMonth = metadata.lastUsableObservation;
    registryEntry.dataStatus = "pending_validation";
    await Promise.all([
      writeJson(metadataPath, metadata),
      writeJson(registryPath, registry),
    ]);
  }

  console.log(
    `Derived ${monthly.data.length} monthly total returns to ${path.relative(projectRoot, outputPath)}`
  );
}

main().catch((error) => {
  console.error(`Monthly return derivation failed: ${error.message}`);
  process.exitCode = 1;
});
