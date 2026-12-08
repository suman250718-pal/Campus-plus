import { formatShortDate, getWeekdayShort } from './dates.js';

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Weekly Progress Graph (SVG vertical stacked bar chart)
 * Clearly distinguishes user-recorded completions vs sample completions.
 */
export function renderWeeklyChartSvg(series, todayKey) {
  const totalUser = series.reduce((sum, d) => sum + d.userCount, 0);
  const totalSample = series.reduce((sum, d) => sum + d.sampleCount, 0);
  const totalAll = totalUser + totalSample;

  if (totalAll === 0) {
    return {
      isEmpty: true,
      summary: 'No completed tasks recorded in the last 7 local calendar days.',
      html: `
        <div class="chart-empty" role="status">
          <p class="chart-empty-title">No completed tasks in the last 7 days yet</p>
          <p class="muted">Check off any task to see your daily completion bar appear here.</p>
        </div>
      `,
    };
  }

  const width = 560;
  const height = 230;
  const padLeft = 36;
  const padRight = 16;
  const padTop = 24;
  const padBottom = 46;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxVal = Math.max(3, ...series.map((d) => d.total));
  const stepCount = Math.min(maxVal, 4);
  const barGroupW = plotW / series.length;
  const barW = Math.min(38, barGroupW * 0.56);

  const gridLines = [];
  for (let i = 0; i <= stepCount; i += 1) {
    const val = Math.round((maxVal * i) / stepCount);
    const y = padTop + plotH - (val / maxVal) * plotH;
    gridLines.push(`
      <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" class="chart-grid-line" />
      <text x="${padLeft - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="chart-axis-text">${val}</text>
    `);
  }

  const bars = series
    .map((d, idx) => {
      const cx = padLeft + barGroupW * idx + barGroupW / 2;
      const x = cx - barW / 2;
      const userH = (d.userCount / maxVal) * plotH;
      const sampleH = (d.sampleCount / maxVal) * plotH;
      const userY = padTop + plotH - userH;
      const sampleY = userY - sampleH;
      const isToday = d.dateKey === todayKey;
      const dayLabel = isToday ? 'Today' : getWeekdayShort(d.dateKey);
      const dateLabel = formatShortDate(d.dateKey);

      const totalY = Math.max(14, sampleY - 6);
      const label = `${dayLabel} ${dateLabel}: ${d.userCount} yours, ${d.sampleCount} sample`;

      return `
        <g role="listitem" aria-label="${escapeHtml(label)}">
          ${d.userCount > 0 ? `<rect x="${x.toFixed(1)}" y="${userY.toFixed(1)}" width="${barW}" height="${userH.toFixed(1)}" rx="5" class="bar-user"><title>${escapeHtml(label)}</title></rect>` : ''}
          ${d.sampleCount > 0 ? `<rect x="${x.toFixed(1)}" y="${sampleY.toFixed(1)}" width="${barW}" height="${sampleH.toFixed(1)}" rx="5" class="bar-sample"><title>${escapeHtml(label)}</title></rect>` : ''}
          ${d.total > 0 ? `<text x="${cx.toFixed(1)}" y="${totalY.toFixed(1)}" text-anchor="middle" class="chart-value-text">${d.total}</text>` : ''}
          <text x="${cx.toFixed(1)}" y="${height - 22}" text-anchor="middle" class="chart-axis-text ${isToday ? 'is-today' : ''}">${escapeHtml(dayLabel)}</text>
          <text x="${cx.toFixed(1)}" y="${height - 8}" text-anchor="middle" class="chart-subaxis-text">${escapeHtml(dateLabel)}</text>
        </g>
      `;
    })
    .join('');

  const summary = `Weekly completions: ${totalUser} recorded by you and ${totalSample} sample across the past 7 local days.`;

  return {
    isEmpty: false,
    summary,
    html: `
      <svg class="weekly-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(summary)}">
        <title>${escapeHtml(summary)}</title>
        ${gridLines.join('')}
        <line x1="${padLeft}" y1="${padTop + plotH}" x2="${width - padRight}" y2="${padTop + plotH}" class="chart-axis-line" />
        <g role="list">${bars}</g>
      </svg>
      <div class="chart-legend">
        <span class="legend-item"><span class="legend-swatch swatch-user"></span>Your completions (${totalUser})</span>
        ${totalSample > 0 ? `<span class="legend-item"><span class="legend-swatch swatch-sample"></span>Sample completions (${totalSample})</span>` : ''}
      </div>
      <p class="sr-only">${escapeHtml(series.map((d) => `${getWeekdayShort(d.dateKey)} ${formatShortDate(d.dateKey)}: ${d.userCount} yours, ${d.sampleCount} sample`).join('. '))}</p>
    `,
  };
}

/**
 * Task-Category Pie (Donut) Chart (SVG)
 */
export function renderCategoryPieSvg(breakdown) {
  const { total, slices } = breakdown;
  if (total === 0 || slices.length === 0) {
    return {
      isEmpty: true,
      summary: 'No tasks match this view yet.',
      html: `
        <div class="chart-empty" role="status">
          <p class="chart-empty-title">Nothing to chart yet</p>
          <p class="muted">Add a task or switch the filter to All tasks to see your category mix.</p>
        </div>
      `,
    };
  }

  const size = 210;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 74;
  const strokeW = 30;
  const circumference = 2 * Math.PI * radius;

  let offset = 0;
  const segments = slices
    .map((slice) => {
      const segLen = (slice.count / total) * circumference;
      const dashArray = `${segLen.toFixed(2)} ${(circumference - segLen).toFixed(2)}`;
      const dashOffset = (-offset).toFixed(2);
      offset += segLen;
      return `
        <circle
          cx="${cx}"
          cy="${cy}"
          r="${radius}"
          fill="none"
          stroke="${slice.color}"
          stroke-width="${strokeW}"
          stroke-dasharray="${dashArray}"
          stroke-dashoffset="${dashOffset}"
          transform="rotate(-90 ${cx} ${cy})"
        >
          <title>${escapeHtml(`${slice.shortLabel}: ${slice.count} (${slice.percent}%)`)}</title>
        </circle>
      `;
    })
    .join('');

  const summary = `Task mix across ${total} tasks: ${slices.map((s) => `${s.shortLabel} ${s.count} (${s.percent}%)`).join(', ')}.`;

  const legendRows = slices
    .map(
      (s) => `
      <li class="pie-legend-row">
        <span class="pie-legend-label">
          <span class="legend-swatch" style="background:${s.color}"></span>
          <span>${escapeHtml(s.shortLabel)}</span>
        </span>
        <span class="pie-legend-stats">
          <strong>${s.count}</strong>
          <span class="muted">(${s.percent}%)</span>
        </span>
      </li>
    `
    )
    .join('');

  return {
    isEmpty: false,
    summary,
    html: `
      <div class="pie-layout">
        <svg class="pie-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeHtml(summary)}">
          <title>${escapeHtml(summary)}</title>
          <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="var(--surface-muted)" stroke-width="${strokeW}" />
          ${segments}
          <text x="${cx}" y="${cy - 4}" text-anchor="middle" class="pie-center-num">${total}</text>
          <text x="${cx}" y="${cy + 14}" text-anchor="middle" class="pie-center-label">${total === 1 ? 'task' : 'tasks'}</text>
        </svg>
        <ul class="pie-legend" aria-label="Category breakdown">
          ${legendRows}
        </ul>
      </div>
    `,
  };
}
