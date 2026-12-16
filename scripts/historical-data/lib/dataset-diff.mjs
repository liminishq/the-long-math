import { compareDatasetRevisions } from "./validation.mjs";

function observationSeriesMaps(data) {
  const maps = [];
  if (!data) return maps;
  if (Array.isArray(data)) {
    maps.push({ series: "primary", map: rowsToValueMap(data) });
    return maps;
  }
  if (typeof data === "object") {
    for (const [series, rows] of Object.entries(data)) {
      if (!Array.isArray(rows) || !rows.length) continue;
      maps.push({ series, map: rowsToValueMap(rows) });
    }
  }
  return maps;
}

function rowsToValueMap(rows) {
  const map = new Map();
  for (const row of rows) {
    const period = row.month || row.day || row.period || row.year || null;
    const value = row.return ?? row.value ?? row.index ?? null;
    if (period != null && value != null) map.set(period, value);
  }
  return map;
}

export function compareNestedObservationRevisions(previous, next) {
  const summary = {
    seriesCompared: 0,
    added: 0,
    removed: 0,
    revised: 0,
    bySeries: [],
    examples: [],
  };
  const prevMaps = new Map(observationSeriesMaps(previous?.data).map((row) => [row.series, row.map]));
  const nextMaps = new Map(observationSeriesMaps(next?.data).map((row) => [row.series, row.map]));
  const seriesNames = new Set([...prevMaps.keys(), ...nextMaps.keys()]);
  for (const series of [...seriesNames].sort()) {
    const prevMap = prevMaps.get(series) ?? new Map();
    const nextMap = nextMaps.get(series) ?? new Map();
    let added = 0;
    let removed = 0;
    let revised = 0;
    for (const [period, value] of nextMap) {
      if (!prevMap.has(period)) {
        added += 1;
        if (summary.examples.length < 5) {
          summary.examples.push({ kind: "added", series, period, value });
        }
      } else if (Math.abs(prevMap.get(period) - value) > 1e-12) {
        revised += 1;
        if (summary.examples.length < 5) {
          summary.examples.push({
            kind: "revised",
            series,
            period,
            previous: prevMap.get(period),
            value,
          });
        }
      }
    }
    for (const period of prevMap.keys()) {
      if (!nextMap.has(period)) {
        removed += 1;
        if (summary.examples.length < 5) {
          summary.examples.push({ kind: "removed", series, period, previous: prevMap.get(period) });
        }
      }
    }
    summary.seriesCompared += 1;
    summary.added += added;
    summary.removed += removed;
    summary.revised += revised;
    if (added || removed || revised) {
      summary.bySeries.push({ series, added, removed, revised });
    }
  }
  return summary;
}

function primarySeriesRows(payload) {
  if (!payload?.data) return [];
  if (Array.isArray(payload.data)) return payload.data;
  if (typeof payload.data === "object") {
    const priority = ["marketTotalReturn", "riskFree", "mktRf"];
    for (const key of priority) {
      if (Array.isArray(payload.data[key]) && payload.data[key].length) {
        return payload.data[key];
      }
    }
    const first = Object.values(payload.data).find((v) => Array.isArray(v) && v.length);
    return first || [];
  }
  return [];
}

function periodLabel(row) {
  return row.month || row.day || row.period || row.year || null;
}

function observationValue(row) {
  if (row.return != null) return row.return;
  if (row.value != null) return row.value;
  if (row.index != null) return row.index;
  return null;
}

export function summarizeDatasetRevision(previous, next) {
  const prevRows = primarySeriesRows(previous);
  const nextRows = primarySeriesRows(next);
  const prevFirst = prevRows[0] ? periodLabel(prevRows[0]) : null;
  const prevLast = prevRows[prevRows.length - 1] ? periodLabel(prevRows[prevRows.length - 1]) : null;
  const nextFirst = nextRows[0] ? periodLabel(nextRows[0]) : null;
  const nextLast = nextRows[nextRows.length - 1] ? periodLabel(nextRows[nextRows.length - 1]) : null;

  const scalarDiff =
    previous?.data && !Array.isArray(previous.data) && typeof previous.data === "object"
      ? compareNestedObservationRevisions(previous, next)
      : compareDatasetRevisions(
          Array.isArray(previous?.data) ? previous : { ...previous, data: prevRows },
          Array.isArray(next?.data) ? next : { ...next, data: nextRows }
        );

  const derivedKeysChanged = [];
  if (previous?.derived || next?.derived) {
    const keys = new Set([
      ...Object.keys(previous?.derived || {}),
      ...Object.keys(next?.derived || {}),
    ]);
    for (const key of keys) {
      const a = JSON.stringify(previous?.derived?.[key] ?? null);
      const b = JSON.stringify(next?.derived?.[key] ?? null);
      if (a !== b) derivedKeysChanged.push(key);
    }
  }

  const metadataChanged = [];
  for (const field of [
    "frequency",
    "observationCount",
    "firstObservation",
    "lastObservation",
    "observationCadence",
    "expectedSourceCadence",
    "retrievalTimestamp",
  ]) {
    if ((previous?.[field] ?? null) !== (next?.[field] ?? null)) {
      metadataChanged.push(field);
    }
  }

  return {
    observationCount: {
      previous: previous?.observationCount ?? prevRows.length,
      next: next?.observationCount ?? nextRows.length,
    },
    coverage: {
      previous: { first: prevFirst, last: prevLast },
      next: { first: nextFirst, last: nextLast },
    },
    frequency: {
      previous: previous?.frequency ?? null,
      next: next?.frequency ?? null,
    },
    valueChanges: scalarDiff,
    derivedKeysChanged,
    metadataChanged,
    validation: {
      previous: previous?.validation?.ok ?? null,
      next: next?.validation?.ok ?? null,
    },
  };
}

export function extractPrimaryValueMap(payload) {
  const map = new Map();
  for (const row of primarySeriesRows(payload)) {
    const period = periodLabel(row);
    const value = observationValue(row);
    if (period != null && value != null) map.set(period, value);
  }
  return map;
}