import { PIPS } from '../engine/rng';
import type { GameState } from '../engine/types';
import type { Theme } from '../themes/theme';
import { s } from './dom';
import { tileArt } from './tileArt';

const SCALE = 52;
const HEAT = ['#fff3d6', '#ffd98a', '#f5b342', '#d98a12', '#a35e00'];

export interface BoardTargets {
  vertices?: Set<number>;
  edges?: Set<number>;
  hexes?: Set<number>;
  onVertex?: (v: number) => void;
  onEdge?: (e: number) => void;
  onHex?: (h: number) => void;
  /** Review overlays: what was played vs what the engine preferred. */
  markPlayed?: { vertex?: number; edge?: number; hex?: number };
  /** Info overlay: pips (out of 36) a new building would collect on each open corner, with a tooltip. */
  heat?: Map<number, { pips: number; tip: string }>;
  markBest?: { vertex?: number; edge?: number; hex?: number };
  /** Small text drawn inside a building, e.g. the order of the free setup settlements. */
  labels?: Map<number, string>;
}

export function renderBoard(state: GameState, theme: Theme, t: BoardTargets = {}, opts: { liveSea?: boolean } = {}): SVGSVGElement {
  const b = state.board;
  const xs = b.vertices.map((v) => v.x);
  const ys = b.vertices.map((v) => v.y);
  const pad = opts.liveSea ? 1.55 : 1.1;
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  const w = Math.max(...xs) - minX + pad;
  const hgt = Math.max(...ys) - minY + pad;
  const svg = s('svg', {
    viewBox: `${minX * SCALE} ${minY * SCALE} ${w * SCALE} ${hgt * SCALE}`,
    class: 'board',
    role: 'img',
    'aria-label': 'Game board',
  });
  svg.append(boardDefs());
  if (opts.liveSea) svg.append(frame(b.vertices.map((v) => [v.x * SCALE, v.y * SCALE])));
  if (!opts.liveSea)
    svg.append(s('rect', { x: minX * SCALE, y: minY * SCALE, width: w * SCALE, height: hgt * SCALE, fill: theme.colors.sea, rx: 18 }));
  else {
    // Foam phase follows wall-clock time so re-rendering the board doesn't restart the animation.
    const delay = `-${((performance.now() % 4000) / 1000).toFixed(2)}s`;
    for (const e of b.edges) {
      if (e.hexes.length !== 1) continue;
      const va = b.vertices[e.a];
      const vb = b.vertices[e.b];
      svg.append(
        s('line', { x1: va.x * SCALE, y1: va.y * SCALE, x2: vb.x * SCALE, y2: vb.y * SCALE, class: 'foam', style: `animation-delay:${delay}`, 'stroke-linecap': 'round' }),
      );
    }
  }

  // Ports.
  for (const p of b.ports) {
    const e = b.edges[p.edge];
    const va = b.vertices[e.a];
    const vb = b.vertices[e.b];
    const mx = (va.x + vb.x) / 2;
    const my = (va.y + vb.y) / 2;
    const len = Math.hypot(mx, my) || 1;
    const px = mx + (mx / len) * 0.55;
    const py = my + (my / len) * 0.55;
    svg.append(
      s('line', { x1: va.x * SCALE, y1: va.y * SCALE, x2: px * SCALE, y2: py * SCALE, stroke: '#d9c8a0', 'stroke-width': 3, 'stroke-dasharray': '4 3' }),
      s('line', { x1: vb.x * SCALE, y1: vb.y * SCALE, x2: px * SCALE, y2: py * SCALE, stroke: '#d9c8a0', 'stroke-width': 3, 'stroke-dasharray': '4 3' }),
      s('circle', { cx: px * SCALE, cy: py * SCALE, r: 15, fill: '#f6edd6', stroke: '#6b5a3a', 'stroke-width': 1.5 }),
      s(
        'text',
        { x: px * SCALE, y: py * SCALE + 4, 'text-anchor': 'middle', 'font-size': p.kind === 'generic' ? 11 : 13, fill: '#3a2e1a' },
        p.kind === 'generic' ? `${state.config.genericPortRate}:1` : theme.icons[p.kind],
      ),
    );
  }

  const land = s('g', { filter: 'url(#landShadow)' });
  svg.append(land);
  for (const hx of b.hexes) {
    const pts = hx.vertices.map((v) => `${b.vertices[v].x * SCALE},${b.vertices[v].y * SCALE}`).join(' ');
    const clickable = t.hexes?.has(hx.id);
    const g = s('g', { class: clickable ? 'hex target' : 'hex', onclick: clickable ? () => t.onHex?.(hx.id) : undefined });
    g.append(s('polygon', { points: pts, fill: theme.colors.terrain[hx.terrain] }));
    const img = theme.tileImages?.[hx.terrain];
    if (img)
      g.append(s('image', { href: img, x: (hx.x - 0.85) * SCALE, y: (hx.y - 0.85) * SCALE, width: 1.7 * SCALE, height: 1.7 * SCALE, opacity: 0.9 }));
    else g.append(tileArt(hx.terrain, hx.x * SCALE, hx.y * SCALE, SCALE, state.seed + hx.id * 31));
    g.append(
      s('polygon', { points: pts, fill: 'url(#hexLight)', 'pointer-events': 'none' }),
      s('polygon', { points: insetPoints(hx, b, 0.93), fill: 'none', stroke: '#ffffff40', 'stroke-width': 2, 'pointer-events': 'none' }),
      s('polygon', { points: pts, fill: 'none', stroke: '#2a1d10', 'stroke-width': 2.5, 'stroke-linejoin': 'round' }),
    );
    if (hx.token) {
      const hot = hx.token === 6 || hx.token === 8;
      g.append(
        s('circle', { cx: hx.x * SCALE + 1, cy: hx.y * SCALE + 2, r: 17, fill: '#0005' }),
        s('circle', { cx: hx.x * SCALE, cy: hx.y * SCALE, r: 17, fill: 'url(#token)', stroke: '#7a6440', 'stroke-width': 1.2 }),
        s('text', { x: hx.x * SCALE, y: hx.y * SCALE + 4, 'text-anchor': 'middle', 'font-size': 16, 'font-weight': 700, fill: hot ? '#c0392b' : '#2a2a2a' }, String(hx.token)),
        s('text', { x: hx.x * SCALE, y: hx.y * SCALE + 13, 'text-anchor': 'middle', 'font-size': 8, fill: hot ? '#c0392b' : '#555' }, '•'.repeat(PIPS[hx.token])),
      );
    } else {
      g.append(s('text', { x: hx.x * SCALE, y: hx.y * SCALE + 5, 'text-anchor': 'middle', 'font-size': 12, fill: '#6b5a3a' }, theme.names.terrain.desert));
    }
    if (hx.id === state.robberHex)
      g.append(
        s('circle', { cx: (hx.x + 0.45) * SCALE, cy: (hx.y - 0.35) * SCALE, r: 11, fill: '#222', stroke: '#eee', 'stroke-width': 2 }),
        s('text', { x: (hx.x + 0.45) * SCALE, y: (hx.y - 0.35) * SCALE + 4, 'text-anchor': 'middle', 'font-size': 11, fill: '#eee' }, '☁'),
      );
    if (t.markBest?.hex === hx.id) g.append(s('polygon', { points: pts, fill: 'none', stroke: '#3ddc84', 'stroke-width': 5 }));
    if (t.markPlayed?.hex === hx.id) g.append(s('polygon', { points: pts, fill: 'none', stroke: '#ff6b6b', 'stroke-width': 4, 'stroke-dasharray': '6 4' }));
    land.append(g);
  }

  // Roads.
  for (const eid in state.roads) {
    const e = b.edges[+eid];
    const va = b.vertices[e.a];
    const vb = b.vertices[e.b];
    svg.append(
      s('line', { x1: va.x * SCALE + 1, y1: va.y * SCALE + 2, x2: vb.x * SCALE + 1, y2: vb.y * SCALE + 2, stroke: '#0006', 'stroke-width': 10, 'stroke-linecap': 'round' }),
      s('line', { x1: va.x * SCALE, y1: va.y * SCALE, x2: vb.x * SCALE, y2: vb.y * SCALE, stroke: '#1a1208', 'stroke-width': 10, 'stroke-linecap': 'round' }),
      s('line', { x1: va.x * SCALE, y1: va.y * SCALE, x2: vb.x * SCALE, y2: vb.y * SCALE, stroke: theme.colors.players[state.roads[+eid]], 'stroke-width': 7, 'stroke-linecap': 'round' }),
    );
  }
  // Edge targets and marks.
  for (const e of b.edges) {
    const va = b.vertices[e.a];
    const vb = b.vertices[e.b];
    const line = (attrs: Record<string, unknown>) => s('line', { x1: va.x * SCALE, y1: va.y * SCALE, x2: vb.x * SCALE, y2: vb.y * SCALE, 'stroke-linecap': 'round', ...attrs });
    if (t.markBest?.edge === e.id) svg.append(line({ stroke: '#3ddc84', 'stroke-width': 9, opacity: 0.85 }));
    if (t.markPlayed?.edge === e.id) svg.append(line({ stroke: '#ff6b6b', 'stroke-width': 5, 'stroke-dasharray': '5 4' }));
    if (t.edges?.has(e.id)) {
      svg.append(line({ stroke: '#fff', 'stroke-width': 6, opacity: 0.5, class: 'pulse' }));
      svg.append(line({ stroke: 'transparent', 'stroke-width': 22, class: 'target', onclick: () => t.onEdge?.(e.id) }));
    }
  }
  // Buildings.
  for (const vid in state.buildings) {
    const bl = state.buildings[vid];
    const v = b.vertices[+vid];
    const x = v.x * SCALE;
    const y = v.y * SCALE;
    const col = theme.colors.players[bl.owner];
    const pts =
      bl.kind === 'settlement'
        ? `${x - 9},${y + 8} ${x + 9},${y + 8} ${x + 9},${y - 3} ${x},${y - 11} ${x - 9},${y - 3}`
        : `${x - 14},${y + 10} ${x + 14},${y + 10} ${x + 14},${y - 4} ${x + 4},${y - 4} ${x + 4},${y - 10} ${x - 5},${y - 17} ${x - 14},${y - 10}`;
    svg.append(
      s(
        'g',
        { filter: 'url(#pieceShadow)' },
        s('polygon', { points: pts, fill: col, stroke: '#1a1208', 'stroke-width': 1.8, 'stroke-linejoin': 'round' }),
        s('polygon', { points: pts, fill: 'url(#sheen)', 'pointer-events': 'none' }),
        t.labels?.has(+vid)
          ? s(
              'text',
              { x, y: y + 5, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, fill: '#1a1208', stroke: '#fff', 'stroke-width': 2.5, 'paint-order': 'stroke', 'pointer-events': 'none', class: 'setup-label' },
              t.labels.get(+vid)!,
            )
          : null,
      ),
    );
  }
  if (t.heat) {
    const max = Math.max(1, ...[...t.heat.values()].map((x) => x.pips));
    for (const [vid, info] of t.heat) {
      const v = b.vertices[vid];
      const step = Math.min(HEAT.length - 1, Math.floor((info.pips / max) * HEAT.length));
      svg.append(
        s(
          'g',
          { class: 'heat', 'data-tip': info.tip },
          s('circle', { cx: v.x * SCALE, cy: v.y * SCALE, r: 10, fill: HEAT[step], stroke: '#2a1d10', 'stroke-width': 1.2 }),
          s('text', { x: v.x * SCALE, y: v.y * SCALE + 3.5, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 800, fill: step >= 3 ? '#fff' : '#2a1d10' }, String(info.pips)),
        ),
      );
    }
  }
  for (const v of b.vertices) {
    if (t.markBest?.vertex === v.id) svg.append(s('circle', { cx: v.x * SCALE, cy: v.y * SCALE, r: 15, fill: 'none', stroke: '#3ddc84', 'stroke-width': 4 }));
    if (t.markPlayed?.vertex === v.id) svg.append(s('circle', { cx: v.x * SCALE, cy: v.y * SCALE, r: 12, fill: 'none', stroke: '#ff6b6b', 'stroke-width': 3, 'stroke-dasharray': '4 3' }));
    if (t.vertices?.has(v.id)) {
      const heat = t.heat?.get(v.id);
      svg.append(
        heat
          ? s('circle', { cx: v.x * SCALE, cy: v.y * SCALE, r: 13, fill: 'none', stroke: '#fff', 'stroke-width': 2.5, opacity: 0.9, class: 'pulse' })
          : s('circle', { cx: v.x * SCALE, cy: v.y * SCALE, r: 8, fill: '#fff', opacity: 0.75, class: 'pulse' }),
      );
      svg.append(s('circle', { cx: v.x * SCALE, cy: v.y * SCALE, r: 18, fill: 'transparent', class: 'target', ...(heat ? { 'data-tip': heat.tip } : {}), onclick: () => t.onVertex?.(v.id) }));
    }
  }
  return svg;
}

function insetPoints(hx: { x: number; y: number; vertices: number[] }, b: GameState['board'], k: number) {
  return hx.vertices
    .map((v) => {
      const p = b.vertices[v];
      return `${(hx.x + (p.x - hx.x) * k) * SCALE},${(hx.y + (p.y - hx.y) * k) * SCALE}`;
    })
    .join(' ');
}

function boardDefs() {
  const stop = (offset: string, color: string, opacity = 1) => s('stop', { offset, 'stop-color': color, 'stop-opacity': opacity });
  return s(
    'defs',
    {},
    s('radialGradient', { id: 'hexLight', cx: '35%', cy: '28%', r: '80%' }, stop('0%', '#fff', 0.28), stop('55%', '#fff', 0), stop('100%', '#000', 0.28)),
    s('radialGradient', { id: 'token', cx: '40%', cy: '35%', r: '70%' }, stop('0%', '#fffaf0'), stop('80%', '#efe2c2'), stop('100%', '#d8c497')),
    s('linearGradient', { id: 'sheen', x1: '0', y1: '0', x2: '0', y2: '1' }, stop('0%', '#fff', 0.45), stop('45%', '#fff', 0.05), stop('100%', '#000', 0.25)),
    s('linearGradient', { id: 'woodFrame', x1: '0', y1: '0', x2: '1', y2: '1' }, stop('0%', '#9a6a3c'), stop('35%', '#7a4f2a'), stop('65%', '#a3733f'), stop('100%', '#5f3c1f')),
    s('filter', { id: 'landShadow', x: '-10%', y: '-10%', width: '120%', height: '120%' }, s('feDropShadow', { dx: 0, dy: 6, stdDeviation: 6, 'flood-color': '#001421', 'flood-opacity': 0.55 })),
    s('filter', { id: 'pieceShadow', x: '-40%', y: '-40%', width: '180%', height: '180%' }, s('feDropShadow', { dx: 1.5, dy: 3, stdDeviation: 1.5, 'flood-color': '#000', 'flood-opacity': 0.5 })),
  );
}

/** Wooden rim around the playing area, following the island's convex hull pushed out past the ports. */
function frame(points: [number, number][]) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (const p of pts.reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  const cx = hull.reduce((a, p) => a + p[0], 0) / hull.length;
  const cy = hull.reduce((a, p) => a + p[1], 0) / hull.length;
  const push = SCALE * 1.15;
  const ring = hull
    .map(([x, y]) => {
      const d = Math.hypot(x - cx, y - cy) || 1;
      return `${x + ((x - cx) / d) * push},${y + ((y - cy) / d) * push}`;
    })
    .join(' ');
  return s(
    'g',
    { 'pointer-events': 'none' },
    s('polygon', { points: ring, fill: 'none', stroke: '#0007', 'stroke-width': 26, 'stroke-linejoin': 'round', transform: 'translate(0,5)' }),
    s('polygon', { points: ring, fill: 'none', stroke: 'url(#woodFrame)', 'stroke-width': 22, 'stroke-linejoin': 'round' }),
    s('polygon', { points: ring, fill: 'none', stroke: '#e2b77a55', 'stroke-width': 2, 'stroke-linejoin': 'round', transform: 'translate(0,-6)' }),
  );
}
