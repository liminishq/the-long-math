/**
 * Run after `node build/build.js` (see npm `build` script).
 * Fail if dist/ would expose internal audit material or unpublished calculators.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "dist");

const FORBIDDEN_DIST_PREFIXES = [
  "audits",
  ".git",
  ".analysis-worktrees",
  ".cursor",
  "calculators/rrsp-withdrawal",
  "calculators/vehicle-ownership-cost",
  "calculators/vehicle-deal-comparison",
];

const FORBIDDEN_DIST_GLOBS = [
  /^calculators\/historical-[^/]+/,
  /^fr\/calculators\/historical-[^/]+/,
];

function walkRelPaths(dir, base = "", out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const rel = base ? `${base}/${name}` : name;
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walkRelPaths(full, rel, out);
    else out.push(rel);
  }
  return out;
}

function walkDirs(dir, base = "", out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const rel = base ? `${base}/${name}` : name;
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) {
      out.push(rel);
      walkDirs(full, rel, out);
    }
  }
  return out;
}

function isForbiddenRel(relPosix) {
  for (const prefix of FORBIDDEN_DIST_PREFIXES) {
    if (relPosix === prefix || relPosix.startsWith(prefix + "/")) return true;
  }
  for (const re of FORBIDDEN_DIST_GLOBS) {
    if (re.test(relPosix)) return true;
  }
  if (relPosix.endsWith(".zip") && /review|audit|integration|remediation|backup/i.test(relPosix)) return true;
  return false;
}

function main() {
  const errors = [];

  if (!fs.existsSync(DIST)) {
    console.error("verify-dist-publication-exclusions: dist/ missing; run build first.");
    process.exit(1);
  }

  const dirs = walkDirs(DIST);
  const files = walkRelPaths(DIST);

  for (const rel of [...dirs, ...files]) {
    const posix = rel.split(path.sep).join("/");
    if (isForbiddenRel(posix)) {
      errors.push(`Forbidden path in dist/: ${posix}`);
    }
  }

  const htmlFiles = files.filter((f) => f.endsWith(".html"));
  const sensitiveNeedles = [
    "INTEGRATION-READINESS-REPORT",
    "production-calculators-2026-12-19",
    "audit-harness-sandbox",
    "remediation-pass-",
  ];
  for (const rel of htmlFiles) {
    const body = fs.readFileSync(path.join(DIST, rel), "utf8");
    for (const needle of sensitiveNeedles) {
      if (body.includes(needle)) {
        errors.push(`dist/${rel.split(path.sep).join("/")} contains internal marker "${needle}"`);
      }
    }
  }

  if (errors.length) {
    console.error("verify-dist-publication-exclusions:\n");
    for (const e of errors) console.error("  - " + e);
    process.exit(1);
  }

  console.log(
    "verify-dist-publication-exclusions: OK (no audit evidence, backups, or unpublished calculators under dist/)."
  );
}

main();