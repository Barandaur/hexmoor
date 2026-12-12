import type { Resource, TerrainKind } from '../engine/types';
import { s } from './dom';
import { sheepShape } from './tileArt';

const SCALE = 52;
const LIFETIME = 1900;

function farmer(x: number, y: number) {
  return s(
    'g',
    { class: 'farmer' },
    s('ellipse', { cx: x, cy: y + 13, rx: 9, ry: 2.5, fill: '#0004' }),
    s('rect', { x: x - 3.5, y: y + 4, width: 3, height: 9, fill: '#4a3a2a', rx: 1 }),
    s('rect', { x: x + 0.5, y: y + 4, width: 3, height: 9, fill: '#4a3a2a', rx: 1 }),
    s('g', { class: 'farmer-chest' }, s('rect', { x: x - 5.5, y: y - 6, width: 11, height: 11, rx: 3, fill: '#3f6fb0' }), s('rect', { x: x - 5.5, y: y - 6, width: 11, height: 4, rx: 2, fill: '#c94f3a' })),
    s('circle', { cx: x, cy: y - 10, r: 4.5, fill: '#f1c9a0' }),
    s('ellipse', { cx: x, cy: y - 13, rx: 9, ry: 2.4, fill: '#e6c35c', stroke: '#a88a33', 'stroke-width': 0.6 }),
    s('ellipse', { cx: x, cy: y - 15, rx: 4.5, ry: 3, fill: '#e6c35c', stroke: '#a88a33', 'stroke-width': 0.6 }),
    s(
      'g',
      { class: 'farmer-arm' },
      s('rect', { x: x + 4, y: y - 5, width: 3, height: 10, rx: 1.5, fill: '#3f6fb0' }),
      s('g', {}, ...[-3, 0, 3].map((dx) => s('line', { x1: x + 5.5 + dx * 0.6, y1: y + 5, x2: x + 5.5 + dx, y2: y - 12, stroke: '#d3a640', 'stroke-width': 1.3 })), ...[-3, 0, 3].map((dx) => s('ellipse', { cx: x + 5.5 + dx, cy: y - 13, rx: 1.6, ry: 3, fill: '#f3d36b' }))),
    ),
  );
}

function lumber(x: number, y: number) {
  const leaves = [0, 1, 2, 3].map((i) => s('ellipse', { class: `leaf leaf-${i}`, cx: x - 6 + i * 4, cy: y - 18, rx: 1.8, ry: 1.1, fill: i % 2 ? '#6fae4f' : '#3d8a45' }));
  return s(
    'g',
    {},
    s(
      'g',
      { class: 'sway' },
      s('rect', { x: x - 2, y: y - 4, width: 4, height: 14, fill: '#5b3a1e' }),
      s('polygon', { points: `${x},${y - 30} ${x - 11},${y - 4} ${x + 11},${y - 4}`, fill: '#2f7040' }),
      s('polygon', { points: `${x},${y - 34} ${x - 8},${y - 14} ${x + 8},${y - 14}`, fill: '#3d8a4c' }),
    ),
    s('g', { class: 'axe' }, s('rect', { x: x + 6, y: y - 2, width: 2, height: 14, fill: '#8a6239' }), s('path', { d: `M${x + 5},${y - 2} h6 q2,3 0,6 h-6 z`, fill: '#c9ced4', stroke: '#6b7178', 'stroke-width': 0.6 })),
    ...leaves,
  );
}

function bricks(x: number, y: number) {
  const row = (i: number, bx: number, by: number) => s('rect', { class: `brick brick-${i}`, x: bx, y: by, width: 9, height: 5, rx: 0.8, fill: i % 2 ? '#c7643f' : '#a94e2d', stroke: '#6e2f18', 'stroke-width': 0.6 });
  return s('g', {}, s('ellipse', { cx: x, cy: y + 9, rx: 13, ry: 3, fill: '#0004' }), row(0, x - 10, y + 3), row(1, x - 0.5, y + 3), row(2, x - 5.5, y - 2.5), row(3, x - 5, y - 8));
}

function pickaxe(x: number, y: number) {
  const sparks = [0, 1, 2, 3, 4].map((i) => s('circle', { class: `spark spark-${i}`, cx: x - 2, cy: y + 2, r: 1.2, fill: '#ffd76a' }));
  return s(
    'g',
    {},
    s('polygon', { points: `${x - 14},${y + 8} ${x - 6},${y - 6} ${x + 2},${y - 2} ${x + 6},${y + 8}`, fill: '#6b737c', stroke: '#454b52', 'stroke-width': 0.8 }),
    s('g', { class: 'pick' }, s('rect', { x: x + 8, y: y - 14, width: 2, height: 18, fill: '#8a6239', transform: `rotate(-20 ${x + 9} ${y - 5})` }), s('path', { d: `M${x + 1},${y - 14} q9,-6 17,2 q-8,-3 -17,-2 z`, fill: '#c9ced4', stroke: '#6b7178', 'stroke-width': 0.6 })),
    ...sparks,
  );
}

function grazing(x: number, y: number) {
  return s(
    'g',
    {},
    s('g', { class: 'tuft' }, s('path', { d: `M${x + 11},${y + 4} l-2,-6 M${x + 11},${y + 4} l0,-7 M${x + 11},${y + 4} l2,-6`, stroke: '#3f8a35', 'stroke-width': 1.6, 'stroke-linecap': 'round' })),
    sheepShape(x, y, 1.5, 'grazer'),
  );
}

/** Short celebratory vignettes over producing tiles, plus resource icons flying to the receiving players. */
export class Fx {
  readonly svg = s('svg', { class: 'fx' });

  syncViewBox(board: SVGSVGElement) {
    const vb = board.getAttribute('viewBox');
    if (vb) this.svg.setAttribute('viewBox', vb);
  }

  /** Golden pulse on every tile that matched the roll; blocked tiles get a dark pulse instead. */
  highlight(points: string, blocked: boolean) {
    const g = s(
      'g',
      { class: blocked ? 'hl hl-blocked' : 'hl' },
      s('polygon', { points, class: 'hl-fill' }),
      s('polygon', { points, class: 'hl-edge' }),
    );
    this.svg.prepend(g);
    window.setTimeout(() => g.remove(), LIFETIME);
  }

  produce(hex: { x: number; y: number; terrain: TerrainKind }, amount: number, icon: string) {
    const x = hex.x * SCALE;
    const y = hex.y * SCALE - SCALE * 0.2;
    const art =
      hex.terrain === 'wool'
        ? grazing(x, y)
        : hex.terrain === 'grain'
          ? farmer(x, y)
          : hex.terrain === 'wood'
            ? lumber(x, y)
            : hex.terrain === 'brick'
              ? bricks(x, y)
              : pickaxe(x, y);
    const g = s(
      'g',
      { class: `vig vig-${hex.terrain}` },
      s('g', { class: 'vig-scale', transform: `translate(${x} ${y}) scale(1.9) translate(${-x} ${-y})` }, s('circle', { cx: x, cy: y - 2, r: 17, fill: '#fff9', class: 'vig-glow' }), art),
      s('text', { x: x + 26, y: y - 30, class: 'vig-gain', 'text-anchor': 'middle', 'font-size': 16, 'font-weight': 800, fill: '#fff', stroke: '#2a1d10', 'stroke-width': 3, 'paint-order': 'stroke' }, `+${amount}${icon}`),
    );
    this.svg.append(g);
    window.setTimeout(() => g.remove(), LIFETIME);
  }

  fly(from: { x: number; y: number }, target: () => Element | null, icon: string, delay: number) {
    const ctm = this.svg.getScreenCTM();
    if (!ctm) return;
    const pt = new DOMPoint(from.x * SCALE, from.y * SCALE).matrixTransform(ctm);
    this.flyFrom(pt, target, icon, delay);
  }

  flyBetween(source: Element | null, target: () => Element | null, icon: string, delay: number) {
    if (!source) return;
    const r = source.getBoundingClientRect();
    this.flyFrom({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, target, icon, delay);
  }

  private flyFrom(pt: { x: number; y: number }, target: () => Element | null, icon: string, delay: number) {
    const to = target();
    if (!to) return;
    const r = to.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = 'fly';
    el.textContent = icon;
    el.style.left = `${pt.x}px`;
    el.style.top = `${pt.y}px`;
    el.style.setProperty('--tx', `${r.left + r.width / 2 - pt.x}px`);
    el.style.setProperty('--ty', `${r.top + r.height / 2 - pt.y}px`);
    el.style.animationDelay = `${delay}ms`;
    document.body.append(el);
    window.setTimeout(() => {
      el.remove();
      const card = target();
      if (!card) return;
      card.classList.remove('bump');
      void (card as HTMLElement).offsetWidth;
      card.classList.add('bump');
    }, 900 + delay);
  }
}
