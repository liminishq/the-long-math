#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  generateAnnualReturnPayload,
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
    args.input ||
      path.join(projectRoot, "assets/data/market-indexes", indexId, "monthly-total-returns.json")
  );
  const outputPath = path.resolve(
    args.output ||
      path.join(projectRoot, "assets/data/market-indexes", indexId, "annual-total-returns.json")
  );
  const monthly = await readJson(inputPath);
  if (monthly.indexId !== indexId) {
    throw new Error(`Input indexId ${monthly.indexId} does not match --index ${indexId}`);
  }

  const annual = generateAnnualReturnPayload(monthly);
  await writeJson(outputPath, annual);
  console.log(`Generated ${annual.data.length} complete calendar years at ${path.relative(projectRoot, outputPath)}`);
}

main().catch((error) => {
  console.error(`Annual return generation failed: ${error.message}`);
  process.exitCode = 1;
});
