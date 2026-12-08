import type { Board, Edge, Hex, Port, TerrainKind, Vertex } from './types';
import type { RulesConfig } from './config';
import { Rng } from './rng';

const SQRT3 = Math.sqrt(3);

function axialCoords(radius: number): [number, number][] {
  const out: [number, number][] = [];
  for (let q = -radius; q <= radius; q++) {
    for (let r = Math.max(-radius, -q - radius); r <= Math.min(radius, -q + radius); r++) out.push([q, r]);
  }
  return out;
}

/** Builds the board graph (hexes, vertices, edges) and randomizes terrain, tokens and ports. */
export function generateBoard(config: RulesConfig, rng: Rng): Board {
  const coords = axialCoords(config.boardRadius);
  const vertexKey = new Map<string, number>();
  const vertices: Vertex[] = [];
  const edgeKey = new Map<string, number>();
  const edges: Edge[] = [];
  const hexes: Hex[] = coords.map(([q, r], id) => {
    const x = SQRT3 * (q + r / 2);
    const y = 1.5 * r;
    const vs: number[] = [];
    for (let i = 0; i < 6; i++) {
      const ang = (Math.PI / 180) * (60 * i - 90);
      const vx = x + Math.cos(ang);
      const vy = y + Math.sin(ang);
      const key = `${Math.round(vx * 1000)},${Math.round(vy * 1000)}`;
      let vid = vertexKey.get(key);
      if (vid === undefined) {
        vid = vertices.length;
        vertexKey.set(key, vid);
        vertices.push({ id: vid, x: vx, y: vy, hexes: [], edges: [], neighbors: [], port: null });
      }
      vertices[vid].hexes.push(id);
      vs.push(vid);
    }
    return { id, q, r, terrain: 'desert' as TerrainKind, token: null, vertices: vs, x, y };
  });
  for (const h of hexes) {
    for (let i = 0; i < 6; i++) {
      const a = h.vertices[i];
      const b = h.vertices[(i + 1) % 6];
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      let eid = edgeKey.get(key);
      if (eid === undefined) {
        eid = edges.length;
        edgeKey.set(key, eid);
        edges.push({ id: eid, a: Math.min(a, b), b: Math.max(a, b), hexes: [] });
        vertices[a].edges.push(eid);
        vertices[b].edges.push(eid);
        vertices[a].neighbors.push(b);
        vertices[b].neighbors.push(a);
      }
      edges[eid].hexes.push(h.id);
    }
  }

  // Terrain.
  const terrains: TerrainKind[] = [];
  for (const [t, n] of Object.entries(config.terrainCounts) as [TerrainKind, number][])
    for (let i = 0; i < n; i++) terrains.push(t);
  rng.shuffle(terrains);
  hexes.forEach((h, i) => (h.terrain = terrains[i]));

  // Number tokens, optionally keeping 6s and 8s apart.
  const producing = hexes.filter((h) => h.terrain !== 'desert');
  const neighborsOf = (h: Hex) =>
    new Set(h.vertices.flatMap((v) => vertices[v].hexes).filter((id) => id !== h.id));
  for (let attempt = 0; attempt < 500; attempt++) {
    const tokens = rng.shuffle([...config.numberTokens]);
    producing.forEach((h, i) => (h.token = tokens[i]));
    if (!config.separateHotNumbers) break;
    const hot = (h: Hex) => h.token === 6 || h.token === 8;
    const ok = producing.every((h) => !hot(h) || [...neighborsOf(h)].every((n) => !hot(hexes[n])));
    if (ok) break;
  }

  // Ports on evenly spaced coastal edges.
  const coastal = edges.filter((e) => e.hexes.length === 1);
  const angleOf = (e: Edge) => {
    const mx = (vertices[e.a].x + vertices[e.b].x) / 2;
    const my = (vertices[e.a].y + vertices[e.b].y) / 2;
    return Math.atan2(my, mx);
  };
  coastal.sort((e1, e2) => angleOf(e1) - angleOf(e2));
  const kinds = rng.shuffle([...config.ports]);
  const ports: Port[] = [];
  const step = coastal.length / Math.max(1, kinds.length);
  const offset = rng.int(Math.max(1, Math.floor(step)));
  const usedVertices = new Set<number>();
  kinds.forEach((kind, i) => {
    let idx = Math.floor(offset + i * step) % coastal.length;
    // Nudge forward if adjacent to a previous port.
    for (let k = 0; k < coastal.length; k++) {
      const e = coastal[(idx + k) % coastal.length];
      if (!usedVertices.has(e.a) && !usedVertices.has(e.b)) {
        idx = (idx + k) % coastal.length;
        break;
      }
    }
    const e = coastal[idx];
    usedVertices.add(e.a);
    usedVertices.add(e.b);
    vertices[e.a].port = kind;
    vertices[e.b].port = kind;
    ports.push({ kind, edge: e.id });
  });

  return { hexes, vertices, edges, ports };
}
