#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractObservations,
  getByPath,
  parseCliArgs,
  parseCsv,
  readJson,
  requireCliArgs,
  sha256File,
  writeJson,
} from "./lib/pipeline.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "../..");

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const profile = cli.profile ? await readJson(path.resolve(cli.profile)) : {};
  const args = { ...profile, ...cli };

  requireCliArgs(args, [
    "index",
    "source",
    "input-kind",
    "date-field",
    "value-field",
    "source-provider",
    "source-type",
    "retrieval-date",
  ]);
  if (args["confirm-total-return"] !== true && args["confirm-total-return"] !== "true") {
    throw new Error(
      "Refusing import without --confirm-total-return. Verify that the source is a total-return series, not a price-return series."
    );
  }
  if (!args["source-url"] && !args["source-reference"]) {
    throw new Error("Provide --source-url or --source-reference for provenance");
  }
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(args["retrieval-date"])) {
    throw new Error("--retrieval-date must use YYYY-MM-DD");
  }

  const registry = await readJson(path.join(projectRoot, "assets/data/market-indexes/registry.json"));
  if (!registry.indexes.some((entry) => entry.id === args.index)) {
    throw new Error(`Index "${args.index}" is not registered`);
  }

  const sourcePath = path.resolve(args.source);
  const format = args.format || path.extname(sourcePath).slice(1).toLowerCase();
  let sourcePayload;
  if (format === "json") {
    sourcePayload = await readJson(sourcePath);
  } else if (format === "csv") {
    sourcePayload = parseCsv(await readFile(sourcePath, "utf8"));
  } else {
    throw new Error(`Unsupported source format: ${format}. Use json or csv.`);
  }

  const records = getByPath(sourcePayload, args["records-path"]);
  const observations = extractObservations(records, {
    dateField: args["date-field"],
    valueField: args["value-field"],
    inputKind: args["input-kind"],
  });

  const outputPath = path.resolve(
    args.output || path.join(scriptDir, "work", args.index, "raw-observations.json")
  );
  const payload = {
    schemaVersion: 1,
    indexId: args.index,
    inputKind: args["input-kind"],
    importedAt: new Date().toISOString(),
    source: {
      provider: args["source-provider"],
      type: args["source-type"],
      url: args["source-url"] || null,
      reference: args["source-reference"] || null,
      retrievalDate: args["retrieval-date"],
      fileName: path.basename(sourcePath),
      identifier: args["source-identifier"] || null,
      valuesRepresent:
        args["input-kind"] === "levels" ? "total_return_index_levels" : "monthly_total_returns",
      totalReturnConfirmed: true,
      sha256: await sha256File(sourcePath),
    },
    extraction: {
      format,
      recordsPath: args["records-path"] || null,
      dateField: args["date-field"],
      valueField: args["value-field"],
      sourceObservationCount: observations.length,
    },
    observations,
  };

  await writeJson(outputPath, payload);
  console.log(`Imported ${observations.length} source observations to ${path.relative(projectRoot, outputPath)}`);
}

main().catch((error) => {
  console.error(`Market data import failed: ${error.message}`);
  process.exitCode = 1;
});
