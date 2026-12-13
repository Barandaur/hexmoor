import { cloneState } from '../engine/game';
import { Rng } from '../engine/rng';
import { type DevCard, type GameState, type PlayerId, type ResourceBag, RESOURCES } from '../engine/types';

/**
 * The game as `viewer` is allowed to see it, filled in with one plausible guess for what is hidden.
 * Opponents' hands come from public card counting (state.beliefs), so a steal the viewer was not part
 * of shows only that a card moved. Opponents' unplayed development cards and the deck order are
 * redealt at random from the cards the viewer has not seen. Hand sizes, card counts and everything
 * on the board stay exact. Every bot decides on this view, never on the real state.
 */
export function observe(s: GameState, viewer: PlayerId): GameState {
  const v = cloneState(s);
  const rng = new Rng((Math.imul(s.seed ^ 0x9e3779b9, 31) + s.turn * 7919 + viewer * 104729 + s.players[viewer].devCards.length) >>> 0);
  const b = s.beliefs[viewer];
  for (const pl of v.players) {
    if (pl.id === viewer) continue;
    const total = RESOURCES.reduce((t, r) => t + s.players[pl.id].hand[r], 0);
    const guess = roundTo(b.slice(pl.id * 5, pl.id * 5 + 5), total);
    RESOURCES.forEach((r, i) => (pl.hand[r] = guess[i]));
  }
  const t = s.pendingTrade;
  if (t)
    for (const [who, r] of Object.entries(t.responses)) {
      const pl = v.players[+who];
      if (pl.id === viewer) continue;
      if (r.kind === 'accept') atLeast(pl.hand, t.get);
      else if (r.kind === 'counter') atLeast(pl.hand, r.get);
    }
  const unseen: DevCard[] = [...s.devDeck];
  for (const pl of s.players) if (pl.id !== viewer) for (const d of pl.devCards) unseen.push(d.card);
  unseen.sort();
  rng.shuffle(unseen);
  for (const pl of v.players) if (pl.id !== viewer) for (const d of pl.devCards) d.card = unseen.pop()!;
  v.devDeck = unseen;
  v.rng = rng.state;
  return v;
}

/** An accepted or countered offer shows the responder holds those cards. */
function atLeast(hand: ResourceBag, need: ResourceBag) {
  for (const r of RESOURCES)
    while (hand[r] < need[r]) {
      const from = RESOURCES.filter((x) => hand[x] > need[x]).sort((a, c) => hand[c] - need[c] - (hand[a] - need[a]))[0];
      if (!from) return;
      hand[from]--;
      hand[r]++;
    }
}

/** Whole cards summing to `total`, as close to the expected counts as possible (largest remainder). */
function roundTo(x: number[], total: number): number[] {
  const pos = x.map((y) => Math.max(0, y));
  const sum = pos.reduce((a, c) => a + c, 0);
  const scaled = sum > 0 ? pos.map((y) => (y * total) / sum) : pos.map(() => total / 5);
  const out = scaled.map(Math.floor);
  let left = total - out.reduce((a, c) => a + c, 0);
  const order = scaled.map((y, i) => [y - Math.floor(y), i]).sort((a, c) => c[0] - a[0] || a[1] - c[1]);
  for (let k = 0; left > 0; k = (k + 1) % 5, left--) out[order[k][1]]++;
  return out;
}
