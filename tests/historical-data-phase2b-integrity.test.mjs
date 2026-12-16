import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { test } from "node:test";
import { exportPublicDatasets } from "../scripts/historical-data/lib/export-public.mjs";
import { promoteStagingDataset } from "../scripts/historical-data/lib/staging.mjs";
import { normalizeDataset } from "../scripts/historical-data/lib/normalize.mjs";
import { attachValidationStamp } from "../scripts/historical-data/lib/publication-gate.mjs";
import { readJson, writeJsonAtomic } from "../scripts/historical-data/lib/io.mjs";
import { PATHS as PROD_PATHS } from "../scripts/historical-data/lib/paths.mjs";
import {
  createHistoricalFixtureRoot,
  destroyHistoricalFixtureRoot,
  copyStampedDataset,
  copyPublicDataset,
  fixturePaths,
  repoRoot,
  sha256File,
} from "./helpers/historical-data-fixture.mjs";

const PARENT_ID = "ff-us-factors-3-monthly";
const DERIVED_MARKET_ID = "ff-us-broad-market-monthly";
const DERIVED_RF_ID = "ff-us-risk-free-monthly";

async function withFixtureEnv(root, fn) {
  const prev = process.env.TLM_HISTORICAL_TEST_ROOT;
  process.env.TLM_HISTORICAL_TEST_ROOT = root;
  try {
    const { refreshPaths, PATHS } = await import("../scripts/historical-data/lib/paths.mjs");
    refreshPaths();
    return await fn(PATHS);
  } finally {
    if (prev === undefined) delete process.env.TLM_HISTORICAL_TEST_ROOT;
    else process.env.TLM_HISTORICAL_TEST_ROOT = prev;
    const { refreshPaths } = await import("../scripts/historical-data/lib/paths.mjs");
    refreshPaths();
  }
}

function runCli(args, envExtra = {}) {
  return spawnSync(process.execPath, ["scripts/historical-data/run.mjs", ...args], {
    cwd: repoRoot,
    env: { ...process.env, ...envExtra },
    encoding: "utf8",
  });
}

test("invalid canonical data cannot reach public paths via export", async () => {
  const root = await createHistoricalFixtureRoot();
  try {
    await withFixtureEnv(root, async (paths) => {
      const goodId = "cpi-usa-all-items-monthly";
      await copyStampedDataset(goodId, repoRoot, root);
      const badPath = path.join(paths.normalized, `${goodId}.json`);
      const bad = await readJson(badPath);
      bad.data = [];
      await writeJsonAtomic(badPath, bad);

      const publicBefore = path.join(paths.public, `${goodId}.json`);
      await writeFile(publicBefore, '{"marker":"unchanged"}\n', "utf8");
      const hashBefore = await sha256File(publicBefore);

      const result = await exportPublicDatasets({ datasetId: goodId });
      assert.equal(result.ok, false);
      assert.equal(result.exported.length, 0);
      assert.equal(await sha256File(publicBefore), hashBefore);
    });
  } finally {
    await destroyHistoricalFixtureRoot(root);
  }
});

test("partial publication batch leaves prior public files unchanged", async () => {
  const root = await createHistoricalFixtureRoot();
  try {
    await withFixtureEnv(root, async (paths) => {
      const goodA = "cpi-usa-all-items-monthly";
      const goodB = "cpi-canada-all-items-monthly";
      await copyStampedDataset(goodA, repoRoot, root);
      await copyStampedDataset(goodB, repoRoot, root);
      const badPath = path.join(paths.normalized, `${goodB}.json`);
      const bad = await readJson(badPath);
      bad.validation = { ok: false, errors: ["forced invalid"] };
      await writeFile(badPath, `${JSON.stringify(bad, null, 2)}\n`, "utf8");

      const pubA = path.join(paths.public, `${goodA}.json`);
      const pubB = path.join(paths.public, `${goodB}.json`);
      await writeFile(pubA, '{"public":"a-before"}\n', "utf8");
      await writeFile(pubB, '{"public":"b-before"}\n', "utf8");
      const hashA = await sha256File(pubA);
      const hashB = await sha256File(pubB);

      const result = await exportPublicDatasets({ limitToDatasetIds: [goodA, goodB] });
      assert.equal(result.ok, false);
      assert.equal(result.exported.length, 0);
      assert.equal(await sha256File(pubA), hashA);
      assert.equal(await sha256File(pubB), hashB);
    });
  } finally {
    await destroyHistoricalFixtureRoot(root);
  }
});

test("failed promote preserves canonical checksum", async () => {
  const root = await createHistoricalFixtureRoot();
  try {
    await withFixtureEnv(root, async (paths) => {
      const id = "cpi-usa-all-items-monthly";
      const canonical = await copyStampedDataset(id, repoRoot, root);
      await mkdir(paths.stagingNormalized, { recursive: true });
      await writeFile(
        path.join(paths.stagingNormalized, `${id}.json`),
        `${JSON.stringify({ datasetId: id, frequency: "monthly", data: [], validation: { ok: false } }, null, 2)}\n`,
        "utf8"
      );
      const result = await promoteStagingDataset(id);
      assert.equal(result.ok, false);
      assert.equal(await sha256File(path.join(paths.normalized, `${id}.json`)), canonical);
    });
  } finally {
    await destroyHistoricalFixtureRoot(root);
  }
});

test("normalization acquisition failure does not create canonical output", async () => {
  const root = await createHistoricalFixtureRoot();
  const missingId = "ff-us-10-portfolios-bm-monthly";
  try {
    await withFixtureEnv(root, async (paths) => {
      await assert.rejects(
        () => normalizeDataset(missingId, { localOnly: true, staging: true }),
        /Retained French source missing/
      );
      await assert.rejects(
        async () => readFile(path.join(paths.normalized, `${missingId}.json`), "utf8"),
        /ENOENT/
      );
    });
  } finally {
    await destroyHistoricalFixtureRoot(root);
  }
});

test("allow-invalid cannot target canonical writes", async () => {
  const root = await createHistoricalFixtureRoot();
  try {
    await withFixtureEnv(root, async () => {
      await copyStampedDataset("cpi-usa-all-items-monthly", repoRoot, root);
      await assert.rejects(
        () => normalizeDataset("cpi-usa-all-items-monthly", { allowInvalid: true, localOnly: true }),
        /allowInvalid is only permitted/
      );
    });
  } finally {
    await destroyHistoricalFixtureRoot(root);
  }
});

test("parent update regenerates derived dataset with matching parent fingerprint", async () => {
  const root = await createHistoricalFixtureRoot();
  try {
    await withFixtureEnv(root, async (paths) => {
      await copyStampedDataset(PARENT_ID, repoRoot, root);
      await copyStampedDataset(DERIVED_MARKET_ID, repoRoot, root);

      const parent = await readJson(path.join(paths.normalized, `${PARENT_ID}.json`));
      const firstReturn = parent.data.marketTotalReturn[0].return;
      parent.data.marketTotalReturn[0].return = firstReturn + 0.0001;
      attachValidationStamp(parent);
      await mkdir(paths.stagingNormalized, { recursive: true });
      await writeFile(
        path.join(paths.stagingNormalized, `${PARENT_ID}.json`),
        `${JSON.stringify(parent, null, 2)}\n`,
        "utf8"
      );
      const promoted = await promoteStagingDataset(PARENT_ID);
      assert.equal(promoted.ok, true);

      await normalizeDataset(DERIVED_MARKET_ID, { staging: true });
      const derived = await readJson(path.join(paths.stagingNormalized, `${DERIVED_MARKET_ID}.json`));
      const parentNow = await readJson(path.join(paths.normalized, `${PARENT_ID}.json`));
      assert.equal(
        derived.derivedFromDataset.contentFingerprint,
        parentNow.validation.contentFingerprint
      );
      assert.equal(
        derived.derivedFromDataset.contentFingerprint,
        parentNow.validation.contentFingerprint
      );
    });
  } finally {
    await destroyHistoricalFixtureRoot(root);
  }
});

test("failed parent promote leaves derived canonical consistent with prior parent", async () => {
  const root = await createHistoricalFixtureRoot();
  try {
    await withFixtureEnv(root, async (paths) => {
      await copyStampedDataset(PARENT_ID, repoRoot, root);
      await normalizeDataset(DERIVED_MARKET_ID, { staging: false });
      const parentHash = await sha256File(path.join(paths.normalized, `${PARENT_ID}.json`));
      const derivedHash = await sha256File(path.join(paths.normalized, `${DERIVED_MARKET_ID}.json`));
      const derivedBefore = await readJson(path.join(paths.normalized, `${DERIVED_MARKET_ID}.json`));
      assert.ok(derivedBefore.derivedFromDataset?.contentFingerprint);

      await mkdir(paths.stagingNormalized, { recursive: true });
      await writeFile(
        path.join(paths.stagingNormalized, `${PARENT_ID}.json`),
        `${JSON.stringify(
          { datasetId: PARENT_ID, frequency: "monthly", data: { marketTotalReturn: [] }, validation: { ok: false } },
          null,
          2
        )}\n`,
        "utf8"
      );
      const promote = await promoteStagingDataset(PARENT_ID);
      assert.equal(promote.ok, false);
      assert.equal(await sha256File(path.join(paths.normalized, `${PARENT_ID}.json`)), parentHash);
      assert.equal(await sha256File(path.join(paths.normalized, `${DERIVED_MARKET_ID}.json`)), derivedHash);

      const parentNow = await readJson(path.join(paths.normalized, `${PARENT_ID}.json`));
      assert.equal(
        derivedBefore.derivedFromDataset.contentFingerprint,
        parentNow.validation.contentFingerprint
      );
    });
  } finally {
    await destroyHistoricalFixtureRoot(root);
  }
});

test("derived refresh rejects unstamped parent", async () => {
  const root = await createHistoricalFixtureRoot();
  try {
    await withFixtureEnv(root, async (paths) => {
      await copyStampedDataset(PARENT_ID, repoRoot, root);
      const parentPath = path.join(paths.normalized, `${PARENT_ID}.json`);
      const parent = await readJson(parentPath);
      parent.validation = { ok: true, errors: [], warnings: [] };
      await writeFile(parentPath, `${JSON.stringify(parent, null, 2)}\n`, "utf8");
      await assert.rejects(
        () => normalizeDataset(DERIVED_RF_ID, { staging: true }),
        /must be validated and stamped/
      );
    });
  } finally {
    await destroyHistoricalFixtureRoot(root);
  }
});

test("CLI export blocked uses fixture with invalid canonical", async () => {
  const root = await createHistoricalFixtureRoot();
  const id = "cpi-usa-all-items-monthly";
  await mkdir(path.join(root, "data/historical/normalized"), { recursive: true });
  await mkdir(path.join(root, "assets/data/historical"), { recursive: true });
  await writeFile(
    path.join(root, "data/historical/normalized", `${id}.json`),
    `${JSON.stringify({ datasetId: id, frequency: "monthly", data: [], validation: { ok: false, errors: ["x"] } }, null, 2)}\n`,
    "utf8"
  );
  const pub = path.join(root, "assets/data/historical", `${id}.json`);
  await writeFile(pub, '{"stable":true}\n', "utf8");
  const before = await sha256File(pub);

  const run = runCli(["export", "--dataset", id], { TLM_HISTORICAL_TEST_ROOT: root });
  assert.notEqual(run.status, 0);
  assert.equal(await sha256File(pub), before);
  await destroyHistoricalFixtureRoot(root);
});

test("CLI validate returns nonzero for invalid canonical fixture", async () => {
  const root = await createHistoricalFixtureRoot();
  const id = "cpi-usa-all-items-monthly";
  await writeFile(
    path.join(root, "data/historical/normalized", `${id}.json`),
    `${JSON.stringify(
      {
        datasetId: id,
        frequency: "monthly",
        data: [],
        validation: { ok: true, contentFingerprint: "deadbeef" },
      },
      null,
      2
    )}\n`,
    "utf8"
  );
  const run = runCli(["validate", "--dataset", id], { TLM_HISTORICAL_TEST_ROOT: root });
  assert.notEqual(run.status, 0);
  await destroyHistoricalFixtureRoot(root);
});

test("CLI promote returns nonzero for invalid staging payload", async () => {
  const root = await createHistoricalFixtureRoot();
  const id = "cpi-usa-all-items-monthly";
  await mkdir(path.join(root, "data/historical/staging/normalized"), { recursive: true });
  await writeFile(
    path.join(root, "data/historical/staging/normalized", `${id}.json`),
    `${JSON.stringify({ datasetId: id, frequency: "monthly", data: [], validation: { ok: false } }, null, 2)}\n`,
    "utf8"
  );
  const run = runCli(["promote", "--dataset", id], { TLM_HISTORICAL_TEST_ROOT: root });
  assert.notEqual(run.status, 0);
  await destroyHistoricalFixtureRoot(root);
});

test("production export CLI cannot use allow-invalid to publish invalid data", async () => {
  const root = await createHistoricalFixtureRoot();
  const id = "cpi-usa-all-items-monthly";
  await writeFile(
    path.join(root, "data/historical/normalized", `${id}.json`),
    `${JSON.stringify({ datasetId: id, frequency: "monthly", data: [], validation: { ok: false } }, null, 2)}\n`,
    "utf8"
  );
  const pub = path.join(root, "assets/data/historical", `${id}.json`);
  await writeFile(pub, '{"safe":true}\n', "utf8");
  const before = await sha256File(pub);
  const run = runCli(["export", "--dataset", id, "--allow-invalid"], { TLM_HISTORICAL_TEST_ROOT: root });
  assert.notEqual(run.status, 0);
  assert.equal(await sha256File(pub), before);
  await destroyHistoricalFixtureRoot(root);
});