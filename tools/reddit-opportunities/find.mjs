#!/usr/bin/env node
/**
 * Find recent Reddit posts that a live Long Math article/calculator could
 * directly answer — for human follow-up, not auto-replies.
 *
 * Usage:
 *   node tools/reddit-opportunities/find.mjs
 *   node tools/reddit-opportunities/find.mjs --hours 24
 *   node tools/reddit-opportunities/find.mjs --fixture
 *   node tools/reddit-opportunities/find.mjs --include-seen
 *
 * Auth (recommended):
 *   Set REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET in .env
 *   Optional: REDDIT_USER_AGENT, REDDIT_USERNAME (for UA string only)
 *
 * Without OAuth, the script uses Reddit Atom RSS for discovery (slow + polite; no API approval needed).
 * OAuth remains optional if Reddit later grants access.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  absoluteUrl,
  loadConfig,
  loadLiveCatalog,
  loadTopics,
  repoRoot,
} from "./lib/catalog.mjs";
import { writeOutputs, loadSeen, saveSeen } from "./lib/digest.mjs";
import { rankOpportunities } from "./lib/match.mjs";
import { fetchRecentPosts, loadRedditEnv } from "./lib/reddit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(HERE, "out");
const SEEN_PATH = path.join(OUT_DIR, "seen.json");
const FIXTURE_PATH = path.join(HERE, "fixtures", "sample-posts.json");

function parseArgs(argv) {
  const args = {
    hours: null,
    fixture: false,
    includeSeen: false,
    subs: null,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--fixture") args.fixture = true;
    else if (a === "--include-seen") args.includeSeen = true;
    else if (a === "--quiet") args.quiet = true;
    else if (a === "--hours") args.hours = Number(argv[++i]);
    else if (a === "--subs") args.subs = String(argv[++i] || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    else if (a === "--help" || a === "-h") args.help = true;
  }
  return args;
}

function loadDotEnv() {
  const envPath = path.join(repoRoot(), ".env");
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

function printHelp() {
  console.log(`Reddit opportunity finder for The Long Math

Usage:
  node tools/reddit-opportunities/find.mjs [options]

Options:
  --hours N         Lookback window in hours (default from config.json)
  --subs a,b,c      Override subreddit list
  --fixture         Score local fixtures instead of calling Reddit
  --include-seen    Do not hide posts already shown in prior runs
  --quiet           Less progress logging
  --help            Show this help

Setup:
  1) Create a Reddit app at https://www.reddit.com/prefs/apps
     (type: "script", redirect uri: http://localhost:8080)
  2) Copy tools/reddit-opportunities/.env.example values into repo-root .env
  3) Run: npm run reddit:opportunities
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  loadDotEnv();
  const config = loadConfig();
  if (Number.isFinite(args.hours) && args.hours > 0) config.hoursLookback = args.hours;
  if (args.subs?.length) config.subreddits = args.subs;

  const topics = loadTopics();
  const catalog = loadLiveCatalog();
  const log = (...xs) => {
    if (!args.quiet) console.error(...xs);
  };

  let posts = [];
  let mode = "fixture";

  if (args.fixture) {
    const now = Math.floor(Date.now() / 1000);
    posts = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8")).map((p, i) => ({
      ...p,
      // Stagger fixtures inside the lookback window unless a real timestamp is set.
      createdUtc: p.createdUtc > 1_700_000_000 ? p.createdUtc : now - (i + 1) * 3600,
    }));
    log(`Loaded ${posts.length} fixture posts`);
  } else {
    const creds = loadRedditEnv(process.env);
    if (!creds.clientId || !creds.clientSecret) {
      log(
        "No Reddit API credentials — using RSS discovery (one subreddit at a time, slow on purpose)."
      );
    }
    if (creds.username && !creds.userAgent) {
      creds.userAgent = `windows:the-long-math-opportunity-finder:v0.1 (by /u/${creds.username})`;
    }
    const fetched = await fetchRecentPosts({
      subreddits: config.subreddits,
      config,
      creds,
      onProgress: log,
    });
    posts = fetched.posts;
    mode = fetched.mode;
    log(`Fetched ${posts.length} unique posts via ${mode}`);
  }

  let opportunities = rankOpportunities(posts, { topics, catalog, config });

  const seen = loadSeen(SEEN_PATH);
  let fresh = opportunities;
  if (!args.includeSeen) {
    fresh = opportunities.filter((o) => !seen.has(o.post.id));
  }

  // Mark current results as seen (including ones filtered out? only shown ones)
  for (const o of fresh) seen.add(o.post.id);
  saveSeen(SEEN_PATH, seen);

  const { latestMd, mdPath, jsonPath, md } = writeOutputs({
    outDir: OUT_DIR,
    opportunities: fresh,
    siteOrigin: config.siteOrigin,
    mode,
  });

  // Human-facing stdout
  console.log(md);
  console.error("");
  console.error(`Wrote ${fresh.length} opportunities`);
  console.error(`  ${mdPath}`);
  console.error(`  ${jsonPath}`);
  console.error(`  ${latestMd}`);
  if (opportunities.length && fresh.length < opportunities.length) {
    console.error(
      `(Hidden ${opportunities.length - fresh.length} previously seen posts; use --include-seen to show them.)`
    );
  }

  // Convenience: print absolute example links for the top hit
  if (fresh[0]?.matches?.[0]?.resources?.[0]) {
    const r = fresh[0].matches[0].resources[0];
    console.error(`Top link: ${absoluteUrl(config.siteOrigin, r.url)}`);
  }
}

main().catch((err) => {
  console.error(err?.stack || err?.message || err);
  process.exit(1);
});
