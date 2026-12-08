import type { TerrainKind } from '../engine/types';
import { s } from './dom';

function rng(seed: number) {
  let x = (seed * 2654435761) >>> 0;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

/** Points spread around the tile, keeping the centre clear for the number token. */
function ringSpots(r: () => number, n: number, cx: number, cy: number, inner: number, outer: number) {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r() * 0.6;
    const d = inner + r() * (outer - inner);
    out.push([cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.9]);
  }
  return out.sort((p, q) => p[1] - q[1]);
}

function tree(x: number, y: number, k: number, dark: string, light: string) {
  return s(
    'g',
    {},
    s('ellipse', { cx: x + 2, cy: y + 2, rx: 6 * k, ry: 2.2 * k, fill: '#0004' }),
    s('rect', { x: x - 1.2 * k, y: y - 3 * k, width: 2.4 * k, height: 5 * k, fill: '#5b3a1e' }),
    s('polygon', { points: `${x},${y - 17 * k} ${x - 7 * k},${y - 2 * k} ${x + 7 * k},${y - 2 * k}`, fill: dark }),
    s('polygon', { points: `${x},${y - 21 * k} ${x - 5.5 * k},${y - 9 * k} ${x + 5.5 * k},${y - 9 * k}`, fill: light }),
  );
}

export function sheepShape(x: number, y: number, k = 1, cls = '') {
  return s(
    'g',
    { class: cls },
    s('ellipse', { cx: x + 1, cy: y + 4 * k, rx: 7 * k, ry: 2 * k, fill: '#0003' }),
    s('rect', { x: x - 4 * k, y: y + 1 * k, width: 1.6 * k, height: 3.5 * k, fill: '#333' }),
    s('rect', { x: x + 2.5 * k, y: y + 1 * k, width: 1.6 * k, height: 3.5 * k, fill: '#333' }),
    s('ellipse', { cx: x, cy: y - 1 * k, rx: 6.5 * k, ry: 4.5 * k, fill: '#f7f4ea', stroke: '#cfc8b4', 'stroke-width': 0.6 }),
    s('g', { class: 'sheep-head' }, s('ellipse', { cx: x + 6 * k, cy: y - 2 * k, rx: 2.6 * k, ry: 2 * k, fill: '#3a3530' })),
  );
}

/** Original vector illustration for a tile, drawn around (cx, cy) within a hex of radius `R`. */
export function tileArt(terrain: TerrainKind, cx: number, cy: number, R: number, seed: number): SVGGElement {
  const r = rng(seed + 1);
  const g = s('g', { class: `art art-${terrain}` });
  const inner = R * 0.42;
  const outer = R * 0.74;
  switch (terrain) {
    case 'wood':
      for (const [x, y] of ringSpots(r, 9, cx, cy, inner, outer)) g.append(tree(x, y + 6, 0.75 + r() * 0.35, '#1f4d2c', '#2f7040'));
      break;
    case 'brick': {
      for (let i = 0; i < 3; i++) {
        const y = cy - R * 0.5 + i * R * 0.42;
        g.append(s('path', { d: `M${cx - R * 0.8},${y} Q${cx},${y - 7} ${cx + R * 0.8},${y}`, stroke: '#8e3f24', 'stroke-width': 2, fill: 'none', opacity: 0.6 }));
      }
      for (const [x, y] of ringSpots(r, 4, cx, cy, inner + 4, outer)) {
        const stack = s('g', {});
        for (let row = 0; row < 3; row++)
          for (let c = 0; c < 3 - row; c++)
            stack.append(s('rect', { x: x - 7 + c * 5 + row * 2.5, y: y - row * 3.2, width: 4.6, height: 3, fill: row % 2 ? '#c7643f' : '#a94e2d', stroke: '#6e2f18', 'stroke-width': 0.5 }));
        g.append(stack);
      }
      break;
    }
    case 'wool':
      for (const [x, y] of ringSpots(r, 14, cx, cy, inner - 4, outer + 4))
        g.append(s('path', { d: `M${x},${y} l-2,-4 M${x},${y} l0,-5 M${x},${y} l2,-4`, stroke: '#4f8f3a', 'stroke-width': 1.2, 'stroke-linecap': 'round' }));
      for (const [x, y] of ringSpots(r, 5, cx, cy, inner, outer)) g.append(s('circle', { cx: x, cy: y, r: 1.3, fill: r() < 0.5 ? '#fff6a8' : '#f4b6d2' }));
      for (const [x, y] of ringSpots(r, 3, cx, cy, inner + 4, outer - 2)) g.append(sheepShape(x, y, 0.8 + r() * 0.2));
      break;
    case 'grain': {
      for (let i = -3; i <= 3; i++) {
        const x = cx + i * R * 0.22;
        const top = cy - R * 0.72 + Math.abs(i) * 4;
        const bottom = cy + R * 0.72 - Math.abs(i) * 4;
        if (Math.abs(i) <= 1) {
          g.append(s('line', { x1: x, y1: top, x2: x, y2: cy - 20, stroke: '#b8892c', 'stroke-width': 1.4 }));
          g.append(s('line', { x1: x, y1: cy + 20, x2: x, y2: bottom, stroke: '#b8892c', 'stroke-width': 1.4 }));
        } else g.append(s('line', { x1: x, y1: top, x2: x, y2: bottom, stroke: '#b8892c', 'stroke-width': 1.4 }));
        for (let y = top + 4; y < bottom; y += 7) {
          if (Math.abs(i) <= 1 && y > cy - 22 && y < cy + 22) continue;
          g.append(s('ellipse', { cx: x, cy: y, rx: 1.6, ry: 2.8, fill: '#f3d36b', stroke: '#c49a35', 'stroke-width': 0.4 }));
        }
      }
      const [hx, hy] = ringSpots(r, 1, cx, cy, outer - 6, outer - 2)[0];
      g.append(s('path', { d: `M${hx - 7},${hy + 4} Q${hx},${hy - 10} ${hx + 7},${hy + 4} Z`, fill: '#e9c45a', stroke: '#b38a2e', 'stroke-width': 0.8 }));
      break;
    }
    case 'ore':
      for (const [x, y] of ringSpots(r, 4, cx, cy, inner + 2, outer)) {
        const w = 11 + r() * 6;
        const hgt = 13 + r() * 8;
        g.append(
          s('polygon', { points: `${x - w},${y + 5} ${x},${y - hgt} ${x + w},${y + 5}`, fill: '#5d6670' }),
          s('polygon', { points: `${x},${y - hgt} ${x + w},${y + 5} ${x + 2},${y + 5}`, fill: '#4a525b' }),
          s('polygon', { points: `${x},${y - hgt} ${x - w * 0.32},${y - hgt * 0.6} ${x + w * 0.32},${y - hgt * 0.6}`, fill: '#eef2f6' }),
        );
      }
      break;
    case 'desert':
      for (let i = 0; i < 4; i++) {
        const y = cy - R * 0.45 + i * R * 0.3;
        g.append(s('path', { d: `M${cx - R * 0.75},${y} q${R * 0.35},-9 ${R * 0.7},0 t${R * 0.7},0`, stroke: '#c4ab72', 'stroke-width': 1.6, fill: 'none' }));
      }
      break;
  }
  return g;
}
