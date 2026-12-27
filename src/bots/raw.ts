import { publicVP, totalVP, vertexFree } from '../engine/game';
import { PIPS } from '../engine/rng';
import { N_FACTS, stateFacts } from './facts';
import { DEV_CARDS, type GameState, type PlayerId, RESOURCES, bagTotal } from '../engine/types';

export const DV = 24;
export const DE = 7;
export const DP = 22;
export const DG = 3;
export const EV = 24;
export const EE = 8;

export interface RawNet {
  hidden: number;
  wv: number[];
  bv: number[];
  we: number[];
  be: number[];
  w1: number[];
  b1: number[];
  w2: number[];
  b2: number[];
  wm?: number[];
  bm?: number[];
  nf?: number;
  /** Message passing adds to the corner encodings instead of replacing them, so zero message weights leave the network unchanged. */
  res?: boolean;
}

export const globalDim = (net?: { nf?: number }) => EV + EE + 4 * DP + DG + 4 * (net?.nf ?? 0);

export interface RawInput {
  nv: number;
  ne: number;
  v: Float32Array;
  e: Float32Array;
  g: Float32Array;
  nbr?: number[][];
}

const PORTS = ['generic', 'wood', 'brick', 'wool', 'grain', 'ore'] as const;

/** The board and players as seen by `viewer`; seats are relative (0 = viewer, then turn order). Opponents' hidden cards are never read. */
export function encodeRaw(s: GameState, viewer: PlayerId, nf = 0): RawInput {
  const n = s.players.length;
  const rel = (o: PlayerId) => (o - viewer + n) % n;
  const nv = s.board.vertices.length;
  const ne = s.board.edges.length;
  const v = new Float32Array(nv * DV);
  for (let i = 0; i < nv; i++) {
    const o = i * DV;
    const vert = s.board.vertices[i];
    const b = s.buildings[i];
    v[o + (b ? 1 + rel(b.owner) : 0)] = 1;
    if (b?.kind === 'city') v[o + 5] = 1;
    for (const hid of vert.hexes) {
      const h = s.board.hexes[hid];
      if (h.terrain === 'desert' || !h.token) continue;
      v[o + 6 + RESOURCES.indexOf(h.terrain)] += PIPS[h.token] / 5;
      if (hid === s.robberHex) v[o + 11] = 1;
    }
    if (vert.port) v[o + 12 + PORTS.indexOf(vert.port as (typeof PORTS)[number])] = 1;
    else v[o + 18] = 1;
    if (vertexFree(s, i)) v[o + 19] = 1;
    for (const eid of vert.edges) {
      const owner = s.roads[eid];
      if (owner !== undefined) v[o + 20 + rel(owner)] += 1 / 3;
    }
  }
  const e = new Float32Array(ne * DE);
  for (let k = 0; k < ne; k++) {
    const o = k * DE;
    const owner = s.roads[k];
    e[o + (owner === undefined ? 0 : 1 + rel(owner))] = 1;
    const edge = s.board.edges[k];
    let pips = 0;
    let free = 0;
    for (const end of [edge.a, edge.b]) {
      if (vertexFree(s, end)) free++;
      for (const hid of s.board.vertices[end].hexes) {
        const h = s.board.hexes[hid];
        if (h.terrain !== 'desert' && h.token) pips += PIPS[h.token];
      }
    }
    e[o + 5] = free / 2;
    e[o + 6] = pips / 20;
  }
  const g = new Float32Array(4 * DP + DG + 4 * nf);
  for (const pl of s.players) {
    const r = rel(pl.id);
    if (r > 3) continue;
    const o = r * DP;
    const self = r === 0;
    if (self) RESOURCES.forEach((res, j) => (g[o + j] = pl.hand[res] / 5));
    g[o + 5] = bagTotal(pl.hand) / 10;
    if (self) for (const d of pl.devCards) g[o + 6 + DEV_CARDS.indexOf(d.card)] += 0.5;
    g[o + 11] = pl.devCards.length / 3;
    g[o + 12] = pl.playedKnights / 3;
    g[o + 13] = s.largestArmyOwner === pl.id ? 1 : 0;
    g[o + 14] = s.longestRoadOwner === pl.id ? 1 : 0;
    g[o + 15] = (15 - pl.piecesLeft.road) / 15;
    g[o + 16] = pl.piecesLeft.settlement / 5;
    g[o + 17] = pl.piecesLeft.city / 4;
    g[o + 18] = pl.piecesLeft.road / 15;
    g[o + 19] = (self ? totalVP(s, pl.id) : publicVP(s, pl.id)) / 10;
    const until = (pl.id - s.current + n) % n;
    g[o + 20] = until === 0 && !s.hasRolled ? 1 : 0;
    g[o + 21] = until / 3;
  }
  const go = 4 * DP;
  g[go] = Math.min(1, s.turn / 120);
  g[go + 1] = s.phase === 'setupSettlement' || s.phase === 'setupRoad' ? 1 : 0;
  g[go + 2] = s.robberHex >= 0 && s.board.hexes[s.robberHex]?.terrain !== 'desert' ? 1 : 0;
  if (nf) {
    const facts = stateFacts(s, viewer);
    for (const pl of s.players) {
      const r = rel(pl.id);
      if (r > 3) continue;
      for (let j = 0; j < nf; j++) g[go + DG + r * nf + j] = facts[pl.id * N_FACTS + j];
    }
  }
  return { nv, ne, v, e, g, nbr: s.board.vertices.map((x) => x.neighbors) };
}

export function initRawNet(hidden: number, rand: () => number, messagePassing = false, facts = false): RawNet {
  const u = (n: number, fanIn: number) => Array.from({ length: n }, () => ((rand() * 2 - 1) * Math.sqrt(3)) / Math.sqrt(fanIn));
  const nf = facts ? N_FACTS : 0;
  const G = globalDim({ nf });
  return {
    hidden,
    ...(nf ? { nf } : {}),
    wv: u(EV * DV, DV),
    bv: new Array(EV).fill(0),
    we: u(EE * DE, DE),
    be: new Array(EE).fill(0),
    w1: u(hidden * G, G),
    b1: new Array(hidden).fill(0),
    w2: u(4 * hidden, hidden),
    b2: new Array(4).fill(0),
    ...(messagePassing ? { wm: u(EV * 2 * EV, 2 * EV), bm: new Array(EV).fill(0) } : {}),
  };
}

export interface Forward {
  hv0: Float32Array;
  agg: Float32Array;
  hv: Float32Array;
  he: Float32Array;
  x: Float32Array;
  h: Float32Array;
  logits: number[];
  probs: number[];
}

export function forward(net: RawNet, inp: RawInput): Forward {
  const H = net.hidden;
  const G = globalDim(net);
  const hv0 = new Float32Array(inp.nv * EV);
  const he = new Float32Array(inp.ne * EE);
  const x = new Float32Array(G);
  for (let i = 0; i < inp.nv; i++) {
    const xo = i * DV;
    for (let k = 0; k < EV; k++) {
      let z = net.bv[k];
      const wo = k * DV;
      for (let j = 0; j < DV; j++) {
        const a = inp.v[xo + j];
        if (a !== 0) z += net.wv[wo + j] * a;
      }
      hv0[i * EV + k] = Math.tanh(z);
    }
  }
  let hv = hv0;
  const agg = new Float32Array(net.wm ? inp.nv * EV : 0);
  if (net.wm && inp.nbr) {
    hv = new Float32Array(inp.nv * EV);
    for (let i = 0; i < inp.nv; i++) {
      const nb = inp.nbr[i];
      for (const j of nb) for (let k = 0; k < EV; k++) agg[i * EV + k] += hv0[j * EV + k] / nb.length;
      for (let k = 0; k < EV; k++) {
        let z = net.bm![k];
        const wo = k * 2 * EV;
        for (let j = 0; j < EV; j++) z += net.wm[wo + j] * hv0[i * EV + j] + net.wm[wo + EV + j] * agg[i * EV + j];
        hv[i * EV + k] = (net.res ? hv0[i * EV + k] : 0) + Math.tanh(z);
      }
    }
  }
  for (let i = 0; i < inp.nv * EV; i++) x[i % EV] += hv[i] / 10;
  for (let i = 0; i < inp.ne; i++) {
    const xo = i * DE;
    for (let k = 0; k < EE; k++) {
      let z = net.be[k];
      const wo = k * DE;
      for (let j = 0; j < DE; j++) {
        const a = inp.e[xo + j];
        if (a !== 0) z += net.we[wo + j] * a;
      }
      const t = Math.tanh(z);
      he[i * EE + k] = t;
      x[EV + k] += t / 10;
    }
  }
  x.set(inp.g, EV + EE);
  const h = new Float32Array(H);
  for (let k = 0; k < H; k++) {
    let z = net.b1[k];
    const wo = k * G;
    for (let j = 0; j < G; j++) z += net.w1[wo + j] * x[j];
    h[k] = Math.tanh(z);
  }
  const logits = [0, 1, 2, 3].map((r) => {
    let z = net.b2[r];
    for (let k = 0; k < H; k++) z += net.w2[r * H + k] * h[k];
    return z;
  });
  const mx = Math.max(...logits);
  const ex = logits.map((z) => Math.exp(z - mx));
  const sum = ex.reduce((a, b) => a + b, 0);
  return { hv0, agg, hv, he, x, h, logits, probs: ex.map((v) => v / sum) };
}

export function backward(net: RawNet, inp: RawInput, f: Forward, target: number[], grad: RawNet): number {
  const H = net.hidden;
  const G = globalDim(net);
  let loss = 0;
  const dlog = f.probs.map((p, r) => {
    if (target[r] > 0) loss -= target[r] * Math.log(Math.max(1e-9, p));
    return p - target[r];
  });
  const dh = new Float32Array(H);
  for (let r = 0; r < 4; r++) {
    grad.b2[r] += dlog[r];
    for (let k = 0; k < H; k++) {
      grad.w2[r * H + k] += dlog[r] * f.h[k];
      dh[k] += dlog[r] * net.w2[r * H + k];
    }
  }
  const dx = new Float32Array(G);
  for (let k = 0; k < H; k++) {
    const dz = dh[k] * (1 - f.h[k] * f.h[k]);
    if (dz === 0) continue;
    grad.b1[k] += dz;
    const wo = k * G;
    for (let j = 0; j < G; j++) {
      grad.w1[wo + j] += dz * f.x[j];
      dx[j] += dz * net.w1[wo + j];
    }
  }
  const dhv0 = new Float32Array(inp.nv * EV);
  if (net.wm && grad.wm && grad.bm && inp.nbr) {
    const dagg = new Float32Array(2 * EV);
    for (let i = 0; i < inp.nv; i++) {
      dagg.fill(0);
      for (let k = 0; k < EV; k++) {
        const t = f.hv[i * EV + k] - (net.res ? f.hv0[i * EV + k] : 0);
        const dz = (dx[k] / 10) * (1 - t * t);
        if (net.res) dhv0[i * EV + k] += dx[k] / 10;
        grad.bm[k] += dz;
        const wo = k * 2 * EV;
        for (let j = 0; j < EV; j++) {
          grad.wm[wo + j] += dz * f.hv0[i * EV + j];
          grad.wm[wo + EV + j] += dz * f.agg[i * EV + j];
          dagg[j] += dz * net.wm[wo + j];
          dagg[EV + j] += dz * net.wm[wo + EV + j];
        }
      }
      for (let j = 0; j < EV; j++) dhv0[i * EV + j] += dagg[j];
      const nb = inp.nbr[i];
      for (const n of nb) for (let j = 0; j < EV; j++) dhv0[n * EV + j] += dagg[EV + j] / nb.length;
    }
  } else for (let i = 0; i < inp.nv * EV; i++) dhv0[i] = dx[i % EV] / 10;
  for (let i = 0; i < inp.nv; i++) {
    const xo = i * DV;
    for (let k = 0; k < EV; k++) {
      const t = f.hv0[i * EV + k];
      const dz = dhv0[i * EV + k] * (1 - t * t);
      grad.bv[k] += dz;
      const wo = k * DV;
      for (let j = 0; j < DV; j++) {
        const a = inp.v[xo + j];
        if (a !== 0) grad.wv[wo + j] += dz * a;
      }
    }
  }
  for (let i = 0; i < inp.ne; i++) {
    const xo = i * DE;
    for (let k = 0; k < EE; k++) {
      const t = f.he[i * EE + k];
      const dz = (dx[EV + k] / 10) * (1 - t * t);
      grad.be[k] += dz;
      const wo = k * DE;
      for (let j = 0; j < DE; j++) {
        const a = inp.e[xo + j];
        if (a !== 0) grad.we[wo + j] += dz * a;
      }
    }
  }
  return loss;
}

export function rawEvaluator(net: RawNet) {
  return (s: GameState, p: PlayerId): number => {
    if (s.winner !== null) return s.winner === p ? 1e6 : -1e6;
    return 1000 * forward(net, encodeRaw(s, p, net.nf ?? 0)).probs[0];
  };
}

/** Mean win chance over several networks that share one input encoding. */
export function rawEnsemble(nets: RawNet[]) {
  if (nets.length === 1) return rawEvaluator(nets[0]);
  return (s: GameState, p: PlayerId): number => {
    if (s.winner !== null) return s.winner === p ? 1e6 : -1e6;
    const x = encodeRaw(s, p, nets[0].nf ?? 0);
    let sum = 0;
    for (const n of nets) sum += forward(n, x).probs[0];
    return (1000 * sum) / nets.length;
  };
}
