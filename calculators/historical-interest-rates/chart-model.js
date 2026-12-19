/**
 * Chart geometry for the rate comparison.
 * Rows are newest-first. The plot is chronological, left to right.
 * A missing cell breaks the line. An isolated observation is a marker, not a dropped point.
 */

/**
 * Default centred meet fit. A wide element letterboxes an 800×240 viewBox,
 * so clientX / element width is not a user-space x.
 */
export function meetPlacement(viewBox, viewport) {
  const scale = Math.min(viewport.width / viewBox.width, viewport.height / viewBox.height);
  const renderedW = viewBox.width * scale;
  const renderedH = viewBox.height * scale;
  return {
    scale,
    offsetX: (viewport.width - renderedW) / 2,
    offsetY: (viewport.height - renderedH) / 2,
  };
}

export function userPointFromClient(clientX, clientY, viewBox, viewport) {
  const place = meetPlacement(viewBox, viewport);
  if (!place.scale) return null;
  return {
    x: viewBox.x + (clientX - place.offsetX) / place.scale,
    y: viewBox.y + (clientY - place.offsetY) / place.scale,
  };
}

export function clientPointFromUser(userX, userY, viewBox, viewport) {
  const place = meetPlacement(viewBox, viewport);
  return {
    x: place.offsetX + (userX - viewBox.x) * place.scale,
    y: place.offsetY + (userY - viewBox.y) * place.scale,
  };
}

export function nearestPlottedIndex(userX, plotLeft, plotRight, count) {
  if (!count) return null;
  if (count === 1) return 0;
  const span = plotRight - plotLeft;
  if (!span) return 0;
  const clamped = Math.min(plotRight, Math.max(plotLeft, userX));
  const t = (clamped - plotLeft) / span;
  return Math.round(t * (count - 1));
}

export function periodAtMonthOffset(startYear, startMonth, index) {
  const absolute = startYear * 12 + (startMonth - 1) + index;
  const year = Math.floor(absolute / 12);
  const month = (absolute % 12) + 1;
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** Pixel viewBox so axis text is sized for the rendered chart, not the logical 800-wide box. */
export function responsiveChartLayout(viewport) {
  const width = Math.max(1, Math.round(viewport.width));
  const height = Math.max(1, Math.round(viewport.height));
  const font = 12;
  const pad = {
    l: Math.min(width * 0.36, Math.max(56, font * 5)),
    r: 10,
    t: 10,
    b: font + 18,
  };
  return {
    width,
    height,
    font,
    pad,
    viewBox: { x: 0, y: 0, width, height },
  };
}

export function chartReadoutKind(cell) {
  if (!cell || cell.state === "failed" || cell.fetchMissing) return "failed";
  if (cell.value == null) return "missing";
  return "value";
}

export function buildChartGeometry(rows) {
  const chronological = [...(rows || [])].reverse();
  const count = chronological.length;
  const xAt = (index) => (count <= 1 ? 0.5 : index / (count - 1));
  const seriesCount = chronological[0]?.cells?.length ?? 0;
  const series = [];

  for (let seriesIndex = 0; seriesIndex < seriesCount; seriesIndex += 1) {
    const points = [];
    const segments = [];
    const markers = [];
    let current = [];
    const flush = () => {
      if (current.length === 1) markers.push(current[0]);
      else if (current.length >= 2) segments.push(current);
      current = [];
    };
    chronological.forEach((row, index) => {
      const cell = row.cells[seriesIndex];
      const point = {
        period: row.period,
        index,
        x: xAt(index),
        value: cell?.value ?? null,
        state: cell?.state ?? "missing",
      };
      points.push(point);
      if (point.value == null) {
        flush();
        return;
      }
      current.push(point);
    });
    flush();
    series.push({ seriesIndex, points, segments, markers });
  }

  return {
    chronological,
    series,
    singlePeriod: count === 1,
  };
}
