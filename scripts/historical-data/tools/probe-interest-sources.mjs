#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PATHS } from "../lib/paths.mjs";

function parseCsvLine(line) {
  const fields = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "," && !inQuotes) {
      fields.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  fields.push(current);
  return fields.map((f) => f.trim());
}

async function statcanLabels() {
  const zipPath = path.join(PATHS.sources, "statcan-interest-10100122.zip");
  const { default: AdmZip } = await import("adm-zip");
  const zip = new AdmZip(await readFile(zipPath));
  const entry = zip.getEntries().find((e) => e.entryName.endsWith(".csv"));
  const text = zip.readAsText(entry);
  const uniq = new Set();
  for (const line of text.split(/\r?\n/).slice(1)) {
    if (!line.trim()) continue;
    const parts = parseCsvLine(line);
    if (parts[3]) uniq.add(parts[3]);
  }
  console.log("\n=== StatCan 10100122 rate labels ===");
  for (const label of [...uniq].sort()) console.log(label);
}

async function bocMeta(ids) {
  console.log("\n=== BoC series ranges ===");
  for (const id of ids) {
    const metaR = await fetch(`https://www.bankofcanada.ca/valet/series/${id}/json`);
    const meta = (await metaR.json()).seriesDetails || {};
    const obsR = await fetch(
      `https://www.bankofcanada.ca/valet/observations/${id}/json?start_date=1900-01-01&end_date=2030-12-31`
    );
    const obs = (await obsR.json()).observations || [];
    const first = obs[0]?.d;
    const last = obs[obs.length - 1]?.d;
    console.log(
      id,
      "|",
      meta.label || meta.title || "?",
      "| n=",
      obs.length,
      "|",
      first,
      "->",
      last
    );
  }
}

const BOC_IDS = [
  "V122530",
  "V122495",
  "V80691311",
  "V39079",
  "V122520",
  "V122521",
  "V122522",
  "V122515",
  "V122524",
  "V122525",
  "V122526",
  "V80691344",
  "V80691346",
  "V80691348",
  "V80691350",
  "V122667776",
  "V122667780",
  "V122667782",
  "V122667786",
  "V80691312",
  "V80691313",
  "V80691314",
  "CORRA",
  "CORRA.COMPOUNDED.INDEX",
];

await statcanLabels();
await bocMeta(BOC_IDS);