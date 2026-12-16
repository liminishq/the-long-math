import { downloadToBuffer } from "./http.mjs";

export async function fetchFredCsv(seriesId) {
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(seriesId)}`;
  const buffer = await downloadToBuffer(url);
  const text = buffer.toString("utf8");
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const [date, raw] = lines[i].split(",");
    if (!date || raw == null || raw.trim() === ".") continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    rows.push({
      day: date.trim(),
      value,
      originalUnits: "percent_annualized",
      normalizedUnits: "decimal_annualized_yield",
    });
  }
  return rows;
}