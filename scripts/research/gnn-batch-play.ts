import { closeSync, openSync, readSync, writeSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { RawBot } from '../../src/bots/learned';
import { HardBot } from '../../src/bots/hard';
import { tileFeats } from '../../src/bots/graph';
import { encodeRaw, forward, type RawNet } from '../../src/bots/raw';
import rawNet from '../../src/bots/weights/raw.json';
import { actor, applyAction, createGame, legalActions } from '../../src/engine/game';
import { STANDARD_RULES } from '../../src/engine/config';
import { Rng } from '../../src/engine/rng';
import type { Action, GameState, PlayerId } from '../../src/engine/types';

const NF = 60;
const raw = rawNet as RawNet;

function encode(s: GameState, p: PlayerId): Float32Array {
  const inp = encodeRaw(s, p, NF);
  const t = tileFeats(s);
  const out = new Float32Array(inp.v.length + inp.e.length + inp.g.length + t.length);
  let o = 0;
  for (const x of [inp.v, inp.e, inp.g, t]) { out.set(x, o); o += x.length; }
  return out;
}

function hash(a: Float32Array): number {
  const u = new Uint32Array(a.buffer, a.byteOffset, a.length);
  let h = 0x811c9dc5;
  for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

class Remote {
  private req: number;
  private resp: number;
  constructor(dir: string, i: number) {
    this.req = openSync(`${dir}/req-${i}`, 'w');
    this.resp = openSync(`${dir}/resp-${i}`, 'r');
  }
  eval(batch: Float32Array[]): Float32Array {
    const D = batch[0].length;
    const buf = new Float32Array(batch.length * D);
    batch.forEach((b, k) => buf.set(b, k * D));
    writeSync(this.req, Buffer.from(new Int32Array([batch.length, D]).buffer));
    const bytes = Buffer.from(buf.buffer);
    for (let o = 0; o < bytes.length; ) o += writeSync(this.req, bytes, o, bytes.length - o);
    const out = Buffer.alloc(batch.length * 4 * 4);
    for (let o = 0; o < out.length; ) o += readSync(this.resp, out, o, out.length - o, null);
    return new Float32Array(out.buffer, out.byteOffset, batch.length * 4);
  }
  close() { closeSync(this.req); closeSync(this.resp); }
}

/** A HardBot on the batched network: each decision is re-run until every position it rated came from the network. */
class BatchedGraphBot {
  private cache = new Map<number, number>();
  private misses = new Map<number, Float32Array>();
  private bot: HardBot;
  stats = { decisions: 0, passes: 0, evals: 0 };
  constructor(private remote: Remote) {
    this.bot = new HardBot((s, p) => this.value(s, p), undefined, true);
  }
  private value(s: GameState, p: PlayerId): number {
    if (s.winner !== null) return s.winner === p ? 1e6 : -1e6;
    const enc = encode(s, p);
    const h = hash(enc);
    const v = this.cache.get(h);
    if (v !== undefined) return v;
    this.misses.set(h, enc);
    return 1000 * forward(raw, encodeRaw(s, p, NF)).probs[0];
  }
  chooseAction(s: GameState, p: PlayerId): Action {
    this.cache.clear();
    this.stats.decisions++;
    let a: Action = this.bot.chooseAction(s, p);
    for (let pass = 0; pass < 5 && this.misses.size; pass++) {
      const keys = [...this.misses.keys()];
      const res = this.remote.eval([...this.misses.values()]);
      this.stats.evals += keys.length;
      keys.forEach((k, i) => this.cache.set(k, 1000 * res[i * 4]));
      this.misses.clear();
      this.stats.passes++;
      a = this.bot.chooseAction(s, p);
    }
    this.misses.clear();
    return a;
  }
}

if (!isMainThread) {
  const { seeds, dir, idx, mode, sample, eps } = workerData as { seeds: number[]; dir: string; idx: number; mode: 'selfplay' | 'eval'; sample: number; eps: number };
  const remote = new Remote(dir, idx);
  const gb = new BatchedGraphBot(remote);
  for (const seed of seeds) {
    const rnd = new Rng(seed ^ 0x1b873593);
    const me = seed % 4;
    const graphSeat = (i: number) => mode === 'selfplay' || i === me;
    const others = mode === 'eval' ? [0, 1, 2, 3].map(() => new RawBot()) : [];
    let s = createGame(seed, [0, 1, 2, 3].map((i) => ({ name: `P${i}`, isBot: true })), { ...STANDARD_RULES, playerCount: 4 });
    const rows: { seat: number; buf: Float32Array }[] = [];
    let steps = [0, 0, 0, 0];
    for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) {
      const p = actor(s);
      let a: Action;
      if (graphSeat(p)) {
        const legal = mode === 'selfplay' && s.phase === 'main' && rnd.next() < eps ? legalActions(s) : null;
        a = legal ? legal[Math.floor(rnd.next() * legal.length)] : gb.chooseAction(s, p);
      } else a = others[p].chooseAction(s, p);
      s = applyAction(s, a).state;
      if (mode === 'selfplay' && s.phase !== 'gameOver' && rnd.next() < sample) {
        const enc = encode(s, p);
        const buf = new Float32Array(1 + enc.length + 4 + 2);
        buf.set(enc, 1);
        buf[1 + enc.length + 4] = (seed % 100_000) * 4 + p;
        buf[1 + enc.length + 5] = steps[p]++;
        rows.push({ seat: p, buf });
      }
    }
    const recs = s.winner === null ? [] : rows.map((r) => { r.buf[0] = (s.winner! - r.seat + 4) % 4; return r.buf; });
    parentPort!.postMessage({ seed, win: s.winner === me ? 1 : 0, recs, stats: gb.stats });
  }
  remote.close();
  parentPort!.postMessage('done');
} else {
  const a = Object.fromEntries(process.argv.slice(2).map((x) => x.replace(/^--/, '').split('=')));
  const N = +(a.games ?? 240), W = +(a.workers ?? 24), base = +(a.seedBase ?? 900_000_000);
  const mode = (a.mode ?? 'selfplay') as 'selfplay' | 'eval';
  const out = a.out ? openSync(a.out, 'w') : null;
  const chunks = Array.from({ length: W }, (_, t) => Array.from({ length: N }, (_, i) => base + i).filter((_, i) => i % W === t));
  const t0 = Date.now();
  let wins = 0, games = 0, samples = 0, decisions = 0, passes = 0, evals = 0;
  await Promise.all(chunks.map((seeds, idx) => new Promise<void>((r, j) => {
    const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { seeds, dir: a.dir, idx, mode, sample: +(a.sample ?? 0.3), eps: +(a.eps ?? 0.03) } });
    let last = { decisions: 0, passes: 0, evals: 0 };
    wk.on('message', (m) => {
      if (m === 'done') { wk.terminate(); r(); return; }
      games++; wins += m.win;
      decisions += m.stats.decisions - last.decisions; passes += m.stats.passes - last.passes; evals += m.stats.evals - last.evals; last = m.stats;
      if (out) for (const rec of m.recs as Float32Array[]) { writeSync(out, Buffer.from(rec.buffer)); samples++; }
    });
    wk.on('error', j);
  })));
  if (out) closeSync(out);
  console.log(JSON.stringify({ mode, games, wins, rate: +(wins / games).toFixed(4), samples, decisions, passesPerDecision: +(passes / decisions).toFixed(2), evals, evalsPerSec: Math.round(evals / ((Date.now() - t0) / 1000)), sec: Math.round((Date.now() - t0) / 1000) }));
}
