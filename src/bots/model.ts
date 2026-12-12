import { FEATURE_NAMES, N_FEATURES, stateFeatures } from './features';
import { N_FACTS, stateFacts } from './facts';
import type { GameState, PlayerId } from '../engine/types';

export interface ValueModelWeights {
  nIn: number;
  nHidden: number;
  mean: number[];
  std: number[];
  w1: number[];
  b1: number[];
  w2: number[];
  b2: number;
  lin: number[];
  alpha?: number;
}

export const H_FEATURE = FEATURE_NAMES.indexOf('hOwn');
export const H_SCALE = 10;

export function initWeights(nHidden: number, mean: number[], std: number[], rand: () => number): ValueModelWeights {
  const nIn = N_FEATURES;
  const sc = 1 / Math.sqrt(nIn);
  return {
    nIn,
    nHidden,
    mean,
    std,
    w1: Array.from({ length: nIn * nHidden }, () => (rand() * 2 - 1) * sc),
    b1: new Array(nHidden).fill(0),
    w2: new Array(nHidden).fill(0),
    b2: 0,
    lin: new Array(nIn).fill(0),
    alpha: 1,
  };
}

export function strength(m: ValueModelWeights, x: Float64Array, off: number, hidden?: Float64Array): number {
  const { nIn, nHidden, mean, std, w1, b1, w2, lin } = m;
  let out = m.b2 + (m.alpha ?? 0) * H_SCALE * x[off + H_FEATURE];
  for (let j = 0; j < nIn; j++) out += lin[j] * ((x[off + j] - mean[j]) / std[j]);
  for (let h = 0; h < nHidden; h++) {
    let z = b1[h];
    const row = h * nIn;
    for (let j = 0; j < nIn; j++) z += w1[row + j] * ((x[off + j] - mean[j]) / std[j]);
    const a = Math.tanh(z);
    if (hidden) hidden[h] = a;
    out += w2[h] * a;
  }
  return out;
}

export function winProbs(m: ValueModelWeights, x: Float64Array, nPlayers: number): number[] {
  const z = [];
  for (let i = 0; i < nPlayers; i++) z.push(strength(m, x, i * m.nIn));
  const mx = Math.max(...z);
  const e = z.map((v) => Math.exp(v - mx));
  const sum = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / sum);
}

export const WIN_POINTS = 1000;

export function learnedEvaluator(m: ValueModelWeights) {
  return (s: GameState, p: PlayerId): number => {
    if (s.winner !== null) return s.winner === p ? 1e6 : -1e6;
    return WIN_POINTS * winProbs(m, stateFeatures(s, p), s.players.length)[p];
  };
}

export const RAW_FEATURES = FEATURE_NAMES.map((n) => !/^h[A-Z]/.test(n));

export function linearModel(w: number[]): ValueModelWeights {
  return {
    nIn: N_FEATURES,
    nHidden: 0,
    mean: new Array(N_FEATURES).fill(0),
    std: new Array(N_FEATURES).fill(1),
    w1: [],
    b1: [],
    w2: [],
    b2: 0,
    lin: RAW_FEATURES.map((raw, i) => (raw ? (w[i] ?? 0) : 0)),
    alpha: 0,
  };
}

export function mlpFromVector(v: number[], nHidden: number): ValueModelWeights {
  const F = N_FEATURES;
  const m = linearModel(v.slice(0, F));
  m.nHidden = nHidden;
  m.w1 = v.slice(F, F + nHidden * F).map((x, k) => (RAW_FEATURES[k % F] ? x : 0));
  m.b1 = v.slice(F + nHidden * F, F + nHidden * F + nHidden);
  m.w2 = v.slice(F + nHidden * F + nHidden, F + nHidden * F + 2 * nHidden);
  return m;
}

export const mlpVectorLength = (nHidden: number) => N_FEATURES + nHidden * N_FEATURES + 2 * nHidden;

/** Evolved weights are either a plain linear weight list or { nHidden, v } for the small network. */
export function evolvedModel(w: number[] | { nHidden: number; v: number[] }): ValueModelWeights {
  return Array.isArray(w) ? linearModel(w) : mlpFromVector(w.v, w.nHidden);
}

export const factsVectorLength = (nHidden: number) => N_FACTS + nHidden * N_FACTS + 2 * nHidden;

export function factsModel(v: number[], nHidden: number): ValueModelWeights {
  const F = N_FACTS;
  return {
    nIn: F,
    nHidden,
    mean: new Array(F).fill(0),
    std: new Array(F).fill(1),
    lin: v.slice(0, F),
    w1: v.slice(F, F + nHidden * F),
    b1: v.slice(F + nHidden * F, F + nHidden * F + nHidden),
    w2: v.slice(F + nHidden * F + nHidden, F + nHidden * F + 2 * nHidden),
    b2: 0,
    alpha: 0,
  };
}

export function factsEvaluator(m: ValueModelWeights) {
  return (s: GameState, p: PlayerId): number => {
    if (s.winner !== null) return s.winner === p ? 1e6 : -1e6;
    return WIN_POINTS * winProbs(m, stateFacts(s, p), s.players.length)[p];
  };
}
