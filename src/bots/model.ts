import { FEATURE_NAMES, N_FEATURES, stateFeatures } from './features';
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
    lin: w.map((v, i) => (RAW_FEATURES[i] ? v : 0)),
    alpha: 0,
  };
}
