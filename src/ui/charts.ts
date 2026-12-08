import { h, s } from './dom';

/** Validated against the dark panel surface #16303f (dataviz validate_palette.js: all checks pass). */
export const CHART = { actual: '#c9861f', expected: '#4f9be0', grid: '#2a4a5c', text: '#f1ead8', muted: '#9fb3c1' };

export interface BarDatum {
  label: string;
  actual: number;
  expected?: number;
}

/**
 * Bars for actual values with an optional expected tick per category.
 * Hover shows exact values; a table toggle gives the same numbers in text.
 */
export function barChart(title: string, data: BarDatum[], opts: { unit?: string } = {}): HTMLElement {
  const W = 340;
  const H = 170;
  const padL = 26;
  const padB = 22;
  const padT = 8;
  const max = Math.max(1, ...data.map((d) => Math.max(d.actual, d.expected ?? 0)));
  const bw = (W - padL) / data.length;
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': title });
  for (const frac of [0, 0.5, 1]) {
    const v = max * frac;
    svg.append(
      s('line', { x1: padL, x2: W, y1: y(v), y2: y(v), stroke: CHART.grid, 'stroke-width': 1 }),
      s('text', { x: padL - 4, y: y(v) + 3, 'text-anchor': 'end', 'font-size': 9, fill: CHART.muted }, v.toFixed(v < 10 && v % 1 ? 1 : 0)),
    );
  }
  const tip = h('div', { class: 'chart-tip' });
  data.forEach((d, i) => {
    const x = padL + i * bw;
    const g = s('g', { class: 'bar' });
    const top = y(d.actual);
    const hgt = H - padB - top;
    const r = Math.min(4, hgt / 2, (bw - 4) / 2);
    g.append(
      s('path', {
        d: `M${x + 2},${H - padB} V${top + r} Q${x + 2},${top} ${x + 2 + r},${top} H${x + bw - 2 - r} Q${x + bw - 2},${top} ${x + bw - 2},${top + r} V${H - padB} Z`,
        fill: CHART.actual,
      }),
    );
    if (d.expected !== undefined)
      g.append(s('line', { x1: x + 1, x2: x + bw - 1, y1: y(d.expected), y2: y(d.expected), stroke: CHART.expected, 'stroke-width': 2.5 }));
    g.append(s('text', { x: x + bw / 2, y: H - 8, 'text-anchor': 'middle', 'font-size': 10, fill: CHART.text }, d.label));
    // Hit target bigger than the mark.
    g.append(
      s('rect', {
        x,
        y: padT,
        width: bw,
        height: H - padT,
        fill: 'transparent',
        onmouseenter: () => {
          tip.textContent = `${d.label}: ${fmt(d.actual)}${opts.unit ?? ''}${d.expected !== undefined ? ` (expected ${fmt(d.expected)})` : ''}`;
          tip.style.visibility = 'visible';
        },
        onmouseleave: () => (tip.style.visibility = 'hidden'),
        ontouchstart: () => {
          tip.textContent = `${d.label}: ${fmt(d.actual)}${opts.unit ?? ''}${d.expected !== undefined ? ` (expected ${fmt(d.expected)})` : ''}`;
          tip.style.visibility = 'visible';
        },
      }),
    );
    svg.append(g);
  });
  const hasExpected = data.some((d) => d.expected !== undefined);
  const table = h(
    'table',
    { class: 'chart-table', hidden: true },
    h('tr', {}, h('th', {}, ''), h('th', {}, 'Actual'), hasExpected ? h('th', {}, 'Expected') : null),
    ...data.map((d) => h('tr', {}, h('td', {}, d.label), h('td', {}, fmt(d.actual)), hasExpected ? h('td', {}, fmt(d.expected ?? 0)) : null)),
  );
  return h(
    'figure',
    { class: 'chart-fig' },
    h('figcaption', {}, title),
    hasExpected
      ? h(
          'div',
          { class: 'legend' },
          h('span', {}, h('i', { class: 'sw', style: `background:${CHART.actual}` }), 'Actual'),
          h('span', {}, h('i', { class: 'sw line', style: `background:${CHART.expected}` }), 'Expected'),
        )
      : null,
    svg,
    tip,
    h('button', { class: 'link', onclick: () => (table.hidden = !table.hidden) }, 'Show as table'),
    table,
  );
}

function fmt(v: number) {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
