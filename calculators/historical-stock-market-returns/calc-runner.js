import { computeHistoricalReturns } from "./engine.js";
import { createAsyncGuard } from "./async-guard.js";

/**
 * Runs async dataset load + compute with latest-request-wins semantics.
 * Used by ui.js and regression tests.
 */
export function createCalcRunner(loadDatasets) {
  const guard = createAsyncGuard();

  async function run(inputs, options = {}) {
    const token = guard.begin();
    const amountOnly = Boolean(options.amountOnly);
    if (options.onLoading) options.onLoading();

    let datasets;
    try {
      datasets = await loadDatasets(inputs);
    } catch (error) {
      if (!guard.isCurrent(token)) return { stale: true, token };
      throw error;
    }
    if (!guard.isCurrent(token)) return { stale: true, token };

    const result = computeHistoricalReturns(inputs, datasets);
    return { stale: false, token, result, datasets };
  }

  return { run, guard };
}