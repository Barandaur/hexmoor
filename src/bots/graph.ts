import { PIPS } from '../engine/rng';
import { RESOURCES, type GameState, type PlayerId } from '../engine/types';
import { encodeRaw } from './raw';

export const DT = 8;

/** Per tile: terrain one-hot (5 resources, desert), dice weight, Fog present. */
export function tileFeats(s: GameState): Float32Array {
  const t = new Float32Array(s.board.hexes.length * DT);
  s.board.hexes.forEach((h, i) => {
    const o = i * DT;
    t[o + (h.terrain === 'desert' ? 5 : RESOURCES.indexOf(h.terrain))] = 1;
    t[o + 6] = h.token ? PIPS[h.token] / 5 : 0;
    t[o + 7] = i === s.robberHex ? 1 : 0;
  });
  return t;
}

interface Lin { w: Float32Array; b: Float32Array | null; out: number; inp: number }
interface Norm { w: Float32Array; b: Float32Array }
interface Block {
  lc: Norm; lt: Norm; le: Norm;
  msg_c: Lin; msg_e: Lin; c_self: Lin; c_msg: Lin; c_tile: Lin; c_game: Lin;
  t_self: Lin; t_corn: Lin; t_game: Lin; e_self: Lin; e_corn: Lin; g_upd: Lin | null;
}
export interface GraphNet { H: number; nf: number; ic: Lin; ie: Lin; it: Lin; ig: Lin; blocks: Block[]; lg: Norm; h1: Lin; h2: Lin }

export interface GraphWeights { H: number; L: number; nf: number; tensors: Record<string, { shape: number[]; data: number[] }> }

export function loadGraphNet(wt: GraphWeights): GraphNet {
  const T = (k: string) => {
    const x = wt.tensors[k];
    if (!x) throw new Error(`missing ${k}`);
    return x;
  };
  const lin = (k: string, bias = true): Lin => {
    const w = T(`${k}.weight`);
    return { w: Float32Array.from(w.data), b: bias ? Float32Array.from(T(`${k}.bias`).data) : null, out: w.shape[0], inp: w.shape[1] };
  };
  const norm = (k: string): Norm => ({ w: Float32Array.from(T(`${k}.weight`).data), b: Float32Array.from(T(`${k}.bias`).data) });
  const blocks: Block[] = [];
  for (let i = 0; i < wt.L; i++) {
    const p = `blocks.${i}.`;
    blocks.push({
      lc: norm(`${p}lc`), lt: norm(`${p}lt`), le: norm(`${p}le`),
      msg_c: lin(`${p}msg_c`), msg_e: lin(`${p}msg_e`, false),
      c_self: lin(`${p}c_self`), c_msg: lin(`${p}c_msg`, false), c_tile: lin(`${p}c_tile`, false), c_game: lin(`${p}c_game`, false),
      t_self: lin(`${p}t_self`), t_corn: lin(`${p}t_corn`, false), t_game: lin(`${p}t_game`, false),
      e_self: lin(`${p}e_self`), e_corn: lin(`${p}e_corn`, false),
      g_upd: wt.tensors[`${p}g_upd.weight`] ? lin(`${p}g_upd`) : null,
    });
  }
  return { H: wt.H, nf: wt.nf, ic: lin('ic'), ie: lin('ie'), it: lin('it'), ig: lin('ig'), blocks, lg: norm('lg'), h1: lin('h1'), h2: lin('h2') };
}

function apply(l: Lin, x: Float32Array, n: number, out: Float32Array, add = false) {
  const { w, b, inp, out: O } = l;
  for (let i = 0; i < n; i++) {
    const xo = i * inp;
    const yo = i * O;
    for (let k = 0; k < O; k++) {
      let z = b ? b[k] : 0;
      const wo = k * inp;
      for (let j = 0; j < inp; j++) z += w[wo + j] * x[xo + j];
      if (add) out[yo + k] += z;
      else out[yo + k] = z;
    }
  }
}

function layerNorm(nm: Norm, x: Float32Array, n: number, H: number): Float32Array {
  const y = new Float32Array(n * H);
  for (let i = 0; i < n; i++) {
    const o = i * H;
    let mu = 0;
    for (let k = 0; k < H; k++) mu += x[o + k];
    mu /= H;
    let v = 0;
    for (let k = 0; k < H; k++) v += (x[o + k] - mu) ** 2;
    const r = 1 / Math.sqrt(v / H + 1e-5);
    for (let k = 0; k < H; k++) y[o + k] = (x[o + k] - mu) * r * nm.w[k] + nm.b[k];
  }
  return y;
}

const gelu = (x: number) => 0.5 * x * (1 + Math.tanh(0.7978845608028654 * (x + 0.044715 * x * x * x)));

interface Topo { src: Int32Array; dst: Int32Array; eid: Int32Array; deg: Float32Array; vh: number[][]; tv: number[][]; ea: Int32Array; eb: Int32Array }
const topos = new WeakMap<object, Topo>();
function topo(s: GameState): Topo {
  let t = topos.get(s.board);
  if (t) return t;
  const ne = s.board.edges.length;
  const src = new Int32Array(2 * ne), dst = new Int32Array(2 * ne), eid = new Int32Array(2 * ne), ea = new Int32Array(ne), eb = new Int32Array(ne);
  const deg = new Float32Array(s.board.vertices.length);
  s.board.edges.forEach((e, k) => {
    src[2 * k] = e.a; dst[2 * k] = e.b; src[2 * k + 1] = e.b; dst[2 * k + 1] = e.a; eid[2 * k] = eid[2 * k + 1] = k;
    ea[k] = e.a; eb[k] = e.b; deg[e.a]++; deg[e.b]++;
  });
  t = { src, dst, eid, deg, vh: s.board.vertices.map((v) => v.hexes), tv: s.board.hexes.map((h) => h.vertices), ea, eb };
  topos.set(s.board, t);
  return t;
}

export function graphForward(net: GraphNet, s: GameState, viewer: PlayerId): number[] {
  const inp = encodeRaw(s, viewer, net.nf);
  const tf = tileFeats(s);
  const tp = topo(s);
  const H = net.H;
  const nv = inp.nv, ne = inp.ne, nt = tp.tv.length;
  const c = new Float32Array(nv * H), e = new Float32Array(ne * H), t = new Float32Array(nt * H), g = new Float32Array(H);
  apply(net.ic, inp.v, nv, c);
  apply(net.ie, inp.e, ne, e);
  apply(net.it, tf, nt, t);
  apply(net.ig, inp.g, 1, g);
  const mc = new Float32Array(nv * H), me = new Float32Array(ne * H), m = new Float32Array(nv * H);
  const tmp = new Float32Array(nv * H), ct = new Float32Array(nt * H), cg = new Float32Array(H), tg = new Float32Array(H);
  const tc = new Float32Array(nt * H), ec = new Float32Array(ne * H), acm = new Float32Array(nt * H), aem = new Float32Array(ne * H);
  const pool = new Float32Array(4 * H), gu = new Float32Array(H);
  const last = net.blocks.length - 1;
  net.blocks.forEach((bl, bi) => {
    const ac = layerNorm(bl.lc, c, nv, H), at = layerNorm(bl.lt, t, nt, H), ae = layerNorm(bl.le, e, ne, H);
    apply(bl.msg_c, ac, nv, mc);
    apply(bl.msg_e, ae, ne, me);
    m.fill(0);
    for (let j = 0; j < tp.src.length; j++) {
      const so = tp.src[j] * H, eo = tp.eid[j] * H, d = tp.dst[j], dO = d * H, inv = 1 / tp.deg[d];
      for (let h = 0; h < H; h++) m[dO + h] += gelu(mc[so + h] + me[eo + h]) * inv;
    }
    apply(bl.c_tile, at, nt, ct);
    apply(bl.c_game, g, 1, cg);
    apply(bl.t_game, g, 1, tg);
    apply(bl.c_self, ac, nv, tmp);
    apply(bl.c_msg, m, nv, tmp, true);
    for (let i = 0; i < nv; i++) {
      const hs = tp.vh[i], o = i * H, inv = 1 / hs.length;
      for (let h = 0; h < H; h++) {
        let z = tmp[o + h] + cg[h];
        for (let q = 0; q < hs.length; q++) z += ct[hs[q] * H + h] * inv;
        tmp[o + h] = gelu(z);
      }
    }
    acm.fill(0);
    for (let j = 0; j < nt; j++) {
      const vs = tp.tv[j], o = j * H, inv = 1 / vs.length;
      for (let q = 0; q < vs.length; q++) { const vo = vs[q] * H; for (let h = 0; h < H; h++) acm[o + h] += ac[vo + h] * inv; }
    }
    apply(bl.t_self, at, nt, tc);
    apply(bl.t_corn, acm, nt, tc, true);
    for (let j = 0; j < nt * H; j++) t[j] += gelu(tc[j] + tg[j % H]);
    if (bi < last) {
      for (let k = 0; k < ne; k++) {
        const o = k * H, ao = tp.ea[k] * H, bo = tp.eb[k] * H;
        for (let h = 0; h < H; h++) aem[o + h] = 0.5 * (ac[ao + h] + ac[bo + h]);
      }
      apply(bl.e_self, ae, ne, ec);
      apply(bl.e_corn, aem, ne, ec, true);
      for (let i = 0; i < ne * H; i++) e[i] += gelu(ec[i]);
    }
    for (let i = 0; i < nv * H; i++) c[i] += tmp[i];
    if (bl.g_upd) {
      for (let h = 0; h < H; h++) {
        let s1 = 0, m1 = -Infinity, s2 = 0, m2 = -Infinity;
        for (let i = 0; i < nv; i++) { const x = c[i * H + h]; s1 += x; if (x > m1) m1 = x; }
        for (let j = 0; j < nt; j++) { const x = t[j * H + h]; s2 += x; if (x > m2) m2 = x; }
        pool[h] = s1 / nv; pool[H + h] = m1; pool[2 * H + h] = s2 / nt; pool[3 * H + h] = m2;
      }
      apply(bl.g_upd, pool, 1, gu);
      for (let h = 0; h < H; h++) g[h] += gelu(gu[h]);
    }
  });
  const z = new Float32Array(3 * H);
  z.set(layerNorm(net.lg, g, 1, H), 0);
  for (let h = 0; h < H; h++) {
    let s1 = 0, s2 = 0;
    for (let i = 0; i < nv; i++) s1 += c[i * H + h];
    for (let j = 0; j < nt; j++) s2 += t[j * H + h];
    z[H + h] = s1 / nv; z[2 * H + h] = s2 / nt;
  }
  const h1 = new Float32Array(H);
  apply(net.h1, z, 1, h1);
  for (let h = 0; h < H; h++) h1[h] = gelu(h1[h]);
  const lo = new Float32Array(4);
  apply(net.h2, h1, 1, lo);
  const mx = Math.max(...lo);
  const ex = Array.from(lo, (x) => Math.exp(x - mx));
  const sum = ex.reduce((a, x) => a + x, 0);
  return ex.map((x) => x / sum);
}

export function graphEvaluator(net: GraphNet) {
  return (s: GameState, p: PlayerId): number => {
    if (s.winner !== null) return s.winner === p ? 1e6 : -1e6;
    return 1000 * graphForward(net, s, p)[0];
  };
}
