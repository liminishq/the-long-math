import AdmZip from "adm-zip";
import path from "node:path";
import { PATHS } from "../lib/paths.mjs";

const zipPath = path.join(PATHS.sources, "statcan-cpi.zip");
const zip = new AdmZip(zipPath);
const entry = zip.getEntries().find((x) => x.entryName.includes("18100004.csv"));
const header = entry.getData().toString("utf8").split("\n")[0];
const parts = header.split(",").map((p) => p.replace(/^"|"$/g, "").trim());
console.log(parts);
console.log("indices", {
  REF_DATE: parts.indexOf("REF_DATE"),
  GEO: parts.indexOf("GEO"),
  product: parts.indexOf("Products and product groups"),
});