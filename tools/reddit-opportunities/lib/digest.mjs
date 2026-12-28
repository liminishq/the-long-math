import fs from "node:fs";
import path from "node:path";
import { absoluteUrl } from "./catalog.mjs";

function fmtAge(hours) {
  if (hours < 1) return `${Math.round(hours * 60)}m`;
  if (hours < 24) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d`;
}

export function renderMarkdownDigest(opportunities, { siteOrigin, mode, generatedAt }) {
  const lines = [];
  lines.push(`# Reddit opportunities`);
  lines.push("");
  lines.push(`Generated: ${generatedAt}`);
  lines.push(`Source mode: ${mode}`);
  lines.push(`Matches: ${opportunities.length}`);
  lines.push("");
  lines.push(
    `These are candidate posts where a live Long Math article/calculator may *directly* answer the question. Draft replies yourself — keep them helpful first, link second.`
  );
  lines.push("");

  if (!opportunities.length) {
    lines.push("_No high-confidence matches in the lookback window._");
    lines.push("");
    return lines.join("\n");
  }

  opportunities.forEach((item, idx) => {
    const p = item.post;
    const top = item.matches[0];
    lines.push(`## ${idx + 1}. ${p.title}`);
    lines.push("");
    lines.push(`- **Subreddit:** r/${p.subreddit}`);
    lines.push(`- **Age:** ${fmtAge(item.ageHours)}`);
    lines.push(`- **Score:** ${item.score}`);
    lines.push(`- **Post:** ${p.permalink}`);
    if (p.linkFlairText) lines.push(`- **Flair:** ${p.linkFlairText}`);
    if (p.numComments) lines.push(`- **Comments:** ${p.numComments}`);
    lines.push(`- **Match:** ${top.label} (\`${top.kind}\`)`);
    if (top.replyAngle) lines.push(`- **Reply angle:** ${top.replyAngle}`);
    lines.push(`- **Why:** ${top.reasons.join(", ") || "n/a"}`);
    lines.push("");
    lines.push(`**Suggested Long Math links**`);
    lines.push("");
    for (const resource of top.resources || []) {
      const href = absoluteUrl(siteOrigin, resource.url);
      lines.push(`- [${resource.type}] [${resource.title}](${href})`);
    }
    if (item.matches.length > 1) {
      lines.push("");
      lines.push(`**Other possible matches**`);
      lines.push("");
      for (const m of item.matches.slice(1)) {
        lines.push(`- ${m.label} (score ${m.score})`);
      }
    }
    const excerpt = String(p.selftext || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 320);
    if (excerpt) {
      lines.push("");
      lines.push(`> ${excerpt}${p.selftext.length > 320 ? "…" : ""}`);
    }
    lines.push("");
    lines.push("---");
    lines.push("");
  });

  return lines.join("\n");
}

export function writeOutputs({ outDir, opportunities, siteOrigin, mode }) {
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date();
  const iso = stamp.toISOString();
  const day = iso.slice(0, 10);
  const time = iso.slice(11, 19).replace(/:/g, "");
  const base = `digest-${day}-${time}`;

  const md = renderMarkdownDigest(opportunities, {
    siteOrigin,
    mode,
    generatedAt: iso,
  });
  const jsonPath = path.join(outDir, `${base}.json`);
  const mdPath = path.join(outDir, `${base}.md`);
  const latestMd = path.join(outDir, "latest.md");
  const latestJson = path.join(outDir, "latest.json");

  const payload = {
    generatedAt: iso,
    mode,
    count: opportunities.length,
    opportunities,
  };

  fs.writeFileSync(mdPath, md, "utf8");
  fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2), "utf8");
  fs.writeFileSync(latestMd, md, "utf8");
  fs.writeFileSync(latestJson, JSON.stringify(payload, null, 2), "utf8");

  return { mdPath, jsonPath, latestMd, latestJson, md };
}

export function loadSeen(seenPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(seenPath, "utf8"));
    return new Set(Array.isArray(raw.ids) ? raw.ids : []);
  } catch {
    return new Set();
  }
}

export function saveSeen(seenPath, ids, { keep = 2000 } = {}) {
  const list = [...ids].slice(-keep);
  fs.mkdirSync(path.dirname(seenPath), { recursive: true });
  fs.writeFileSync(
    seenPath,
    JSON.stringify({ updatedAt: new Date().toISOString(), ids: list }, null, 2),
    "utf8"
  );
}
