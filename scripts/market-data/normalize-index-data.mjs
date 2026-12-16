#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  normalizeSourceObservations,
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

  const inputPath = path.resolve(
    args.input || path.join(scriptDir, "work", indexId, "raw-observations.json")
  );
  const outputPath = path.resolve(
    args.output || path.join(scriptDir, "work", indexId, "normalized-source.json")
  );
  const rawPayload = await readJson(inputPath);
  if (rawPayload.indexId !== indexId) {
    throw new Error(`Input indexId ${rawPayload.indexId} does not match --index ${indexId}`);
  }

  const normalized = normalizeSourceObservations(rawPayload, {
    dateFormat: args["date-format"] || "auto",
  });
  await writeJson(outputPath, normalized);
  console.log(
    `Normalized ${normalized.data.length} calendar months to ${path.relative(projectRoot, outputPath)}`
  );
}

main().catch((error) => {
  console.error(`Market data normalization failed: ${error.message}`);
  process.exitCode = 1;
});
