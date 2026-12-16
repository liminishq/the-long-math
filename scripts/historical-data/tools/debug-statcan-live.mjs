import { downloadToBuffer } from "../lib/http.mjs";
import AdmZip from "adm-zip";

const meta = JSON.parse(
  (await downloadToBuffer("https://www150.statcan.gc.ca/t1/wds/rest/getFullTableDownloadCSV/18100004/en")).toString(
    "utf8"
  )
);
const zipBuffer = await downloadToBuffer(meta.object);
const zip = new AdmZip(zipBuffer);
console.log(
  zip
    .getEntries()
    .map((e) => e.entryName)
    .slice(0, 5)
);
const entry =
  zip.getEntries().find((x) => /18100004\.csv$/i.test(x.entryName)) ||
  zip.getEntries().find((x) => x.entryName.toLowerCase().endsWith(".csv"));
const header = entry.getData().toString("utf8").split("\n")[0];
console.log("header raw:", header);
console.log(
  header.split(",").map((p) => p.replace(/^"+|"+$/g, "").trim())
);