import { PIPS } from '../engine/rng';
import type { GameState } from '../engine/types';
import type { Theme } from '../themes/theme';
import { s } from './dom';

const SCALE = 52;

export interface BoardTargets {
  vertices?: Set<number>;
  edges?: Set<number>;
  hexes?: Set<number>;
  onVertex?: (v: number) => void;
  onEdge?: (e: number) => void;
  onHex?: (h: number) => void;
  /** Review overlays: what was played vs what the engine preferred. */
  markPlayed?: { vertex?: number; edge?: number; hex?: number };
  markBest?: { vertex?: number; edge?: number; hex?: number };
}

export function renderBoard(state: GameState, theme: Theme, t: BoardTargets = {}, opts: { liveSea?: boolean } = {}): SVGSVGElement {
  const b = state.board;
  const xs = b.vertices.map((v) => v.x);
  const ys = b.vertices.map((v) => v.y);
  const pad = 1.1;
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

  // Hexes.
  for (const hx of b.hexes) {
    const pts = hx.vertices.map((v) => `${b.vertices[v].x * SCALE},${b.vertices[v].y * SCALE}`).join(' ');
    const clickable = t.hexes?.has(hx.id);
    const g = s('g', { class: clickable ? 'hex target' : 'hex', onclick: clickable ? () => t.onHex?.(hx.id) : undefined });
    g.append(s('polygon', { points: pts, fill: theme.colors.terrain[hx.terrain], stroke: '#1b1b1b', 'stroke-width': 2 }));
    const img = theme.tileImages?.[hx.terrain];
    if (img)
      g.append(s('image', { href: img, x: (hx.x - 0.85) * SCALE, y: (hx.y - 0.85) * SCALE, width: 1.7 * SCALE, height: 1.7 * SCALE, opacity: 0.9 }));
    if (hx.token) {
      const hot = hx.token === 6 || hx.token === 8;
      g.append(
        s('circle', { cx: hx.x * SCALE, cy: hx.y * SCALE, r: 17, fill: '#f6edd6', stroke: '#3a2e1a', 'stroke-width': 1 }),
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
    svg.append(g);
  }

  // Roads.
  for (const eid in state.roads) {
    const e = b.edges[+eid];
    const va = b.vertices[e.a];
    const vb = b.vertices[e.b];
    svg.append(
      s('line', { x1: va.x * SCALE, y1: va.y * SCALE, x2: vb.x * SCALE, y2: vb.y * SCALE, stroke: '#111', 'stroke-width': 10, 'stroke-linecap': 'round' }),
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
    if (bl.kind === 'settlement')
      svg.append(s('polygon', { points: `${x - 9},${y + 8} ${x + 9},${y + 8} ${x + 9},${y - 3} ${x},${y - 11} ${x - 9},${y - 3}`, fill: col, stroke: '#111', 'stroke-width': 2 }));
    else
      svg.append(
        s('polygon', {
          points: `${x - 14},${y + 10} ${x + 14},${y + 10} ${x + 14},${y - 4} ${x + 4},${y - 4} ${x + 4},${y - 10} ${x - 5},${y - 17} ${x - 14},${y - 10}`,
          fill: col,
          stroke: '#111',
          'stroke-width': 2,
        }),
      );
  }
  for (const v of b.vertices) {
    if (t.markBest?.vertex === v.id) svg.append(s('circle', { cx: v.x * SCALE, cy: v.y * SCALE, r: 15, fill: 'none', stroke: '#3ddc84', 'stroke-width': 4 }));
    if (t.markPlayed?.vertex === v.id) svg.append(s('circle', { cx: v.x * SCALE, cy: v.y * SCALE, r: 12, fill: 'none', stroke: '#ff6b6b', 'stroke-width': 3, 'stroke-dasharray': '4 3' }));
    if (t.vertices?.has(v.id)) {
      svg.append(s('circle', { cx: v.x * SCALE, cy: v.y * SCALE, r: 8, fill: '#fff', opacity: 0.75, class: 'pulse' }));
      svg.append(s('circle', { cx: v.x * SCALE, cy: v.y * SCALE, r: 18, fill: 'transparent', class: 'target', onclick: () => t.onVertex?.(v.id) }));
    }
  }
  return svg;
}
