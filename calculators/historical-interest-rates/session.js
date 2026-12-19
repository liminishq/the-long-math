import { createCalcRunner } from "./calc-runner.js";
import { normalizeInputs } from "./engine.js";

/**
 * One generation for every blocking transition. A late success or failure
 * from an earlier request cannot publish rows, a share URL, or a CSV.
 */
export function createRateSession(loadDatasets) {
  const runner = createCalcRunner(loadDatasets);
  let inputs = normalizeInputs({});
  let generation = 0;
  let downloadable = null;

  function snapshot() {
    return { inputs, generation, downloadable };
  }

  function begin(partial) {
    generation += 1;
    runner.invalidate();
    inputs = normalizeInputs({ ...inputs, ...partial });
    downloadable = null;
    return generation;
  }

  function seed(raw) {
    generation += 1;
    runner.invalidate();
    inputs = normalizeInputs(raw);
    downloadable = null;
    return snapshot();
  }

  async function commit(partial) {
    const token = begin(partial);
    if (inputs.dateError) {
      return { applied: false, reason: "invalid-input", ...snapshot() };
    }
    if (!inputs.seriesIds.length) {
      return { applied: true, reason: "series-unavailable", ...snapshot() };
    }
    try {
      const outcome = await runner.run(inputs);
      if (token !== generation || outcome.stale) {
        return { applied: false, reason: "stale", ...snapshot() };
      }
      const failed = (outcome.result.series || []).some((series) => series.loadError);
      downloadable = failed ? null : outcome.result;
      return {
        applied: true,
        reason: failed ? "series-failed" : "ready",
        result: outcome.result,
        ...snapshot(),
      };
    } catch (error) {
      if (token !== generation) return { applied: false, reason: "stale", ...snapshot() };
      downloadable = null;
      return { applied: false, reason: "request-failed", error, ...snapshot() };
    }
  }

  return {
    commit,
    seed,
    snapshot,
    get inputs() {
      return inputs;
    },
    get generation() {
      return generation;
    },
    get downloadable() {
      return downloadable;
    },
  };
}
