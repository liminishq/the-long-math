#!/usr/bin/env node
/**
 * Recomputes validation stamps (including contentFingerprint) for existing canonical datasets.
 * Skips datasets that fail fresh validation or derived-parent consistency checks.
 */
import path from "node:path";
import { DATASET_DEFINITIONS } from "../config/datasets.mjs";
import { PATHS } from "../lib/paths.mjs";
import { readJson, writeJsonAtomic } from "../lib/io.mjs";
import {
  attachValidationStamp,
  assertDerivedParentConsistency,
} from "../lib/publication-gate.mjs";

const ids = process.argv.slice(2);
const targets =
  ids.length > 0
    ? ids
    : DATASET_DEFINITIONS.map((d) => d.id);

let updated = 0;
let skipped = 0;
const failures = [];
for (const datasetId of targets) {
  const filePath = path.join(PATHS.normalized, `${datasetId}.json`);
  try {
    const payload = await readJson(filePath);
    const validation = attachValidationStamp(payload);
    if (!validation.ok) {
      skipped += 1;
      failures.push({ id: datasetId, reason: "validation_failed", errors: validation.errors });
      continue;
    }
    const derivedCheck = await assertDerivedParentConsistency(payload, PATHS.normalized);
    if (!derivedCheck.ok) {
      skipped += 1;
      failures.push({ id: datasetId, reason: derivedCheck.reason, derivedCheck });
      continue;
    }
    await writeJsonAtomic(filePath, payload);
    updated += 1;
  } catch {
    skipped += 1;
  }
}
console.log({ updated, skipped, total: targets.length, failures });
if (failures.length) process.exitCode = 1;