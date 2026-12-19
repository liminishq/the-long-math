#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PATHS } from "../lib/paths.mjs";
import { parseStatCanInterestRows } from "../lib/statcan-interest-ingest.mjs";

const LABELS = [
  "Bank rate",
  "Chartered bank administered interest rates - Prime rate",
  "Chartered bank - conventional mortgage: 5 year",
  "Chartered bank - Guaranteed Investment Certificates: 1 year",
  "Chartered bank - Guaranteed Investment Certificates: 5 year",
  "Treasury bills: 3 month",
  "Treasury bills: 6 month",
  "Treasury bills: 1 year",
  "Selected Government of Canada benchmark bond yields: 2 year",
  "Selected Government of Canada benchmark bond yields: 5 year",
  "Selected Government of Canada benchmark bond yields: 10 years",
  "Chartered bank - chequable personal savings deposit rate",
  "Chartered bank - non-chequable savings deposits",
];

const zipPath = path.join(PATHS.sources, "statcan-interest-10100122.zip");
const { default: AdmZip } = await import("adm-zip");
const zip = new AdmZip(await readFile(zipPath));
const entry = zip.getEntries().find((e) => e.entryName.endsWith(".csv"));
const text = zip.readAsText(entry);

for (const label of LABELS) {
  const rows = parseStatCanInterestRows(text, label);
  if (!rows.length) {
    console.log(label, "MISSING");
    continue;
  }
  console.log(label, rows.length, rows[0].month, "->", rows[rows.length - 1].month);
}