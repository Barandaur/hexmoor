import { type GameEvent, type GameState, RESOURCES } from './types';

/**
 * What each player can know about every hand from public play: `beliefs[v][j*5 + r]` is the
 * number of resource r that viewer v expects player j to hold. Everything except a steal is
 * public, so beliefs are exact until a steal v did not take part in; that one card is then
 * spread over the victim's hand in proportion. Hand sizes stay exact because they are public.
 */
export function initBeliefs(n: number): number[][] {
  return Array.from({ length: n }, () => new Array(n * 5).fill(0));
}

export function updateBeliefs(prev: GameState, s: GameState, ev: GameEvent[]): void {
  const n = s.players.length;
  const stole = ev.find((e) => e.type === 'stole');
  const beliefs = prev.beliefs.map((b) => b.slice());
  for (let v = 0; v < n; v++) {
    const b = beliefs[v];
    const hidden = stole && v !== stole.thief && v !== stole.victim ? stole : null;
    for (let j = 0; j < n; j++) {
      if (hidden && (j === hidden.thief || j === hidden.victim)) continue;
      const before = prev.players[j].hand;
      const after = s.players[j].hand;
      for (const r of RESOURCES) if (after[r] > before[r]) b[j * 5 + RESOURCES.indexOf(r)] += after[r] - before[r];
      for (const r of RESOURCES) if (after[r] < before[r]) spend(b, j, RESOURCES.indexOf(r), before[r] - after[r]);
    }
    if (hidden) {
      const vo = hidden.victim * 5;
      const to = hidden.thief * 5;
      let total = 0;
      for (let r = 0; r < 5; r++) total += b[vo + r];
      for (let r = 0; r < 5; r++) {
        const share = total > 0 ? b[vo + r] / total : 0.2;
        b[vo + r] -= share;
        b[to + r] += share;
      }
    }
  }
  s.beliefs = beliefs;
}

/** j publicly gave up k of resource r; any shortfall must have come from cards v was unsure of. */
function spend(b: number[], j: number, r: number, k: number) {
  const o = j * 5;
  b[o + r] -= k;
  if (b[o + r] >= 0) return;
  const short = -b[o + r];
  b[o + r] = 0;
  let rest = 0;
  for (let x = 0; x < 5; x++) rest += b[o + x];
  if (rest <= 0) return;
  const keep = Math.max(0, rest - short) / rest;
  for (let x = 0; x < 5; x++) b[o + x] *= keep;
}
