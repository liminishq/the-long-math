import { buildComparison } from "./engine.js";
import { createAsyncGuard } from "./async-guard.js";

export function createCalcRunner(loadDatasets) {
  const guard = createAsyncGuard();

  async function run(inputs, options = {}) {
    const token = guard.begin();
    if (options.onLoading) options.onLoading();

    let datasets;
    try {
      datasets = await loadDatasets(inputs);
    } catch (error) {
      if (!guard.isCurrent(token)) return { stale: true, token };
      throw error;
    }
    if (!guard.isCurrent(token)) return { stale: true, token };

    const result = buildComparison(inputs, datasets);
    return { stale: false, token, result, datasets };
  }

  function invalidate() {
    guard.begin();
  }

  return { run, guard, invalidate };
}