import { appendFileSync, readFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { RawBot, makeBot } from '../../src/bots/learned';
import { SetupLookBot } from '../../src/bots/setup-look';
import { DEFAULT_MARGINS, type Margins } from '../../src/bots/hard';
import type { RawNet } from '../../src/bots/raw';
import { actor, applyAction, createGame } from '../../src/engine/game';
import { STANDARD_RULES } from '../../src/engine/config';

type Spec = { name: string; nets: string[]; m: Margins; look: number };
function parse(v: string): Spec {
  if (v === 'base') return { name: v, nets: [], m: DEFAULT_MARGINS, look: 0 };
  const [name, body] = v.split('=');
  const m = { ...DEFAULT_MARGINS };
  let nets: string[] = [];
  let look = 0;
  for (const kv of body.split(',')) {
    const [k, x] = kv.split(':');
    if (k === 'nets') nets = x.split('+');
    else if (k === 'look') look = +x;
    else (m as Record<string, number>)[k] = +x;
  }
  return { name, nets, m, look };
}
function make(sp: Spec, nets: Record<string, RawNet>) {
  if (sp.look) return new SetupLookBot(sp.nets.length ? sp.nets.map((n) => nets[n]) : undefined, sp.look, sp.m);
  return sp.nets.length ? new RawBot(sp.nets.map((n) => nets[n]), undefined, sp.m) : new RawBot(undefined, undefined, sp.m);
}
if (!isMainThread) {
  const { seeds, specs, opp, np, nets } = workerData as { seeds: number[]; specs: Spec[]; opp: string; np: number; nets: Record<string, RawNet> };
  for (const seed of seeds) {
    const me = seed % np;
    for (const sp of specs) {
      const bots = Array.from({ length: np }, (_, i) => (i === me ? make(sp, nets) : makeBot(opp)));
      let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })), { ...STANDARD_RULES, playerCount: np });
      let ms = 0, dec = 0;
      for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) {
        const p = actor(s);
        const t0 = performance.now();
        const a = bots[p].chooseAction(s, p);
        if (p === me) { ms += performance.now() - t0; dec++; }
        s = applyAction(s, a).state;
      }
      parentPort!.postMessage({ seed, v: sp.name, opp, win: s.winner === me ? 1 : 0, msPerDecision: ms / dec });
    }
  }
  parentPort!.postMessage('done');
} else {
  const a = Object.fromEntries(process.argv.slice(2).map((x) => { const i = x.indexOf('='); return [x.slice(2, i), x.slice(i + 1)]; }));
  const N = +(a.n ?? 100), T = +(a.threads ?? 14), base = +(a.seedBase ?? 400_000_000), np = +(a.np ?? 4);
  const specs = (a.variants ?? 'base').split(';').map(parse), opp = a.opp ?? 'raw', out = a.out;
  if (specs[0].name !== 'base') specs.unshift(parse('base'));
  const nets = Object.fromEntries((a.nets ? a.nets.split(',') : []).map((x: string) => { const [k, f] = x.split(':'); return [k, JSON.parse(readFileSync(f, 'utf8'))]; }));
  const chunks = Array.from({ length: T }, (_, t) => Array.from({ length: N }, (_, i) => base + i).filter((_, i) => i % T === t));
  const rows: { seed: number; v: string; win: number; msPerDecision: number }[] = [];
  await Promise.all(chunks.map((seeds) => new Promise<void>((r, j) => {
    const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { seeds, specs, opp, np, nets } });
    wk.on('message', (m) => { if (m === 'done') { wk.terminate(); r(); } else { rows.push(m); if (out) appendFileSync(out, JSON.stringify(m) + '\n'); } });
    wk.on('error', j);
  })));
  const by = new Map<number, Record<string, number>>();
  for (const x of rows) { const m = by.get(x.seed) ?? {}; m[x.v] = x.win; by.set(x.seed, m); }
  for (const sp of specs) {
    const g = rows.filter((x) => x.v === sp.name), w = g.reduce((s, x) => s + x.win, 0);
    const ms = g.reduce((s, x) => s + x.msPerDecision, 0) / g.length;
    let plus = 0, minus = 0;
    for (const m of by.values()) { if (m[sp.name] > m.base) plus++; else if (m[sp.name] < m.base) minus++; }
    const z = sp.name === 'base' ? 0 : (plus - minus) / Math.sqrt(plus + minus || 1);
    console.log(JSON.stringify({ v: sp.name, opp, wins: w, n: g.length, rate: +(w / g.length).toFixed(4), onlyThis: plus, onlyBase: minus, z: +z.toFixed(2), ms: +ms.toFixed(2) }));
  }
}
