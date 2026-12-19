import { computeDcaComparison, structuralKey, withCapital } from "./engine.js";
import { createAsyncGuard } from "../historical-stock-market-returns/async-guard.js";

/**
 * Latest-request-wins runner. A cached structural result is restored immediately
 * and cancels any in-flight load so a superseded response cannot overwrite it.
 */
export function createCalcRunner(loadDatasets) {
  const guard = createAsyncGuard();
  const cache = new Map();

  async function run(inputs, options = {}) {
    const token = guard.begin();
    const key = structuralKey(inputs);
    if (cache.has(key)) {
      options.onCacheHit?.();
      return {
        stale: false,
        token,
        fromCache: true,
        result: withCapital(cache.get(key), inputs.initialCapital),
      };
    }
    options.onLoading?.();
    let datasets;
    try {
      datasets = await loadDatasets(inputs);
    } catch (error) {
      if (!guard.isCurrent(token)) return { stale: true, token };
      return { stale: false, token, loadError: true, error };
    }
    if (!guard.isCurrent(token)) return { stale: true, token };
    const result = computeDcaComparison(inputs, datasets);
    if (!guard.isCurrent(token)) return { stale: true, token };
    if (Array.isArray(result.windows)) cache.set(key, result);
    return {
      stale: false,
      token,
      fromCache: false,
      result: withCapital(result, inputs.initialCapital),
    };
  }

  return { run, guard, cache };
}
