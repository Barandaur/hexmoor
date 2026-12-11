import { PIPS } from '../engine/rng';
import type { ReplayStep } from '../engine/record';
import { publicVP } from '../engine/game';
import type { GameState, PlayerId } from '../engine/types';

/** Cards `p` would receive if `total` were rolled now (robber respected, bank limits ignored). */
export function cardsOnRoll(s: GameState, p: PlayerId, total: number, ignoreRobber = false): number {
  let n = 0;
  for (const h of s.board.hexes) {
    if (h.token !== total || h.terrain === 'desert' || (!ignoreRobber && h.id === s.robberHex)) continue;
    for (const v of h.vertices) {
      const b = s.buildings[v];
      if (b && b.owner === p) n += (b.kind === 'city' ? 2 : 1) * s.config.yieldPerTile[h.terrain];
    }
  }
  return n;
}

export interface PlayerLuck {
  player: PlayerId;
  rolls: number;
  actualCards: number;
  expectedCards: number;
  /** actual - expected, in cards, robber blocks included. */
  luckCards: number;
  /** The dice alone: cards the rolls would have given (blocked ones included) minus expected. */
  diceLuckCards: number;
  /** Dice-only luck, but early rolls count more because early cards compound. */
  weightedLuckCards: number;
  /** z-score of dice-only production vs expected, and the matching percentile (0..100); the robber is a player decision, not luck. */
  z: number;
  percentile: number;
  blockedByRobber: number;
  stolenFrom: number;
  stoleCount: number;
  discarded: number;
  /** For each number the player was on: times rolled while they were on it vs expected. */
  /** Per number you were on: hits vs expected, and cards that number paid vs expected given your stake on it. */
  numbers: { total: number; rolled: number; expected: number; cards: number; expectedCards: number }[];
  /** Rolls made while the robber sat on one of your producing tiles, how often its number came up, and the expectation. */
  fogRolls: number;
  fogHits: number;
  fogExpectedHits: number;
  /** Rolls made while this player had the most public VP (ties count), and how many of those had the robber on their tiles. */
  rollsLeading: number;
  fogRollsLeading: number;
  /** Development cards bought before the 16th roll, how many were progress cards (Monopoly, Year of Plenty, Road Building), and the expectation from the deck left at each draw. */
  earlyDevDraws: number;
  earlyProgress: number;
  earlyProgressExpected: number;
}

export const EARLY_DEV_ROLLS = 16;
const PROGRESS = new Set(['monopoly', 'yearOfPlenty', 'roadBuilding']);

export interface LuckReport {
  rollCounts: Record<number, number>;
  expectedCounts: Record<number, number>;
  totalRolls: number;
  /** Chi-square style distance of the dice from fair, and a plain-language verdict. */
  diceFairness: { chi2: number; verdict: string };
  players: PlayerLuck[];
}

function normCdf(z: number): number {
  // Abramowitz-Stegun approximation.
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

export function luckReport(steps: ReplayStep[]): LuckReport {
  const rollCounts: Record<number, number> = {};
  for (let k = 2; k <= 12; k++) rollCounts[k] = 0;
  const rollSteps = steps.filter((st) => st.action?.type === 'roll');
  const totalRolls = rollSteps.length;
  const n = steps[0]?.before.players.length ?? 0;
  const acc = [...Array(n).keys()].map((p) => ({
    player: p,
    actual: 0,
    diceActual: 0,
    expected: 0,
    variance: 0,
    weighted: 0,
    weightSum: 0,
    blocked: 0,
    stolenFrom: 0,
    stole: 0,
    discarded: 0,
    numbers: new Map<number, { rolled: number; expected: number; cards: number; expectedCards: number }>(),
    fogRolls: 0,
    fogHits: 0,
    fogExpectedHits: 0,
    rollsLeading: 0,
    fogRollsLeading: 0,
    earlyDevDraws: 0,
    earlyProgress: 0,
    earlyProgressExpected: 0,
  }));

  rollSteps.forEach((st, idx) => {
    const roll = st.events.find((e) => e.type === 'rolled');
    if (!roll || roll.type !== 'rolled') return;
    rollCounts[roll.total]++;
    // Earlier rolls weigh more: linear decay from 2x at the first roll to ~0 at the last.
    const w = 2 * (1 - idx / Math.max(1, totalRolls));
    const vps = st.before.players.map((pl) => publicVP(st.before, pl.id));
    const topVp = Math.max(...vps);
    for (const a of acc) {
      let e = 0;
      let e2 = 0;
      for (let k = 2; k <= 12; k++) {
        if (k === 7) continue;
        const c = cardsOnRoll(st.before, a.player, k, true);
        const pk = PIPS[k] / 36;
        e += pk * c;
        e2 += pk * c * c;
        if (c > 0) {
          const rec = a.numbers.get(k) ?? { rolled: 0, expected: 0, cards: 0, expectedCards: 0 };
          rec.expected += pk;
          rec.expectedCards += pk * c;
          if (roll.total === k) {
            rec.rolled++;
            rec.cards += c;
          }
          a.numbers.set(k, rec);
        }
      }
      const leading = vps[a.player] === topVp;
      if (leading) a.rollsLeading++;
      const fogHex = st.before.board.hexes[st.before.robberHex];
      if (fogHex.token && fogHex.vertices.some((v) => st.before.buildings[v]?.owner === a.player)) {
        a.fogRolls++;
        if (leading) a.fogRollsLeading++;
        a.fogExpectedHits += PIPS[fogHex.token] / 36;
        if (roll.total === fogHex.token) a.fogHits++;
      }
      const got = st.events
        .filter((ev) => ev.type === 'produced' && ev.player === a.player)
        .reduce((s, ev) => s + (ev.type === 'produced' ? ev.amount : 0), 0);
      a.actual += got;
      a.diceActual += got + st.events.filter((ev) => ev.type === 'blocked' && ev.player === a.player).reduce((s2, ev) => s2 + (ev.type === 'blocked' ? ev.amount : 0), 0);
      a.expected += e;
      a.variance += e2 - e * e;
      const diceGot = got + st.events.filter((ev) => ev.type === 'blocked' && ev.player === a.player).reduce((s2, ev) => s2 + (ev.type === 'blocked' ? ev.amount : 0), 0);
      a.weighted += w * (diceGot - e);
      a.weightSum += w;
    }
  });

  let rollsSoFar = 0;
  for (const st of steps) {
    if (st.action?.type === 'roll') rollsSoFar++;
    if (st.action?.type === 'buyDev' && rollsSoFar <= EARLY_DEV_ROLLS) {
      const bought = st.events.find((e) => e.type === 'boughtDev');
      const deck = st.before.devDeck;
      if (bought && bought.type === 'boughtDev' && deck.length) {
        const a = acc[bought.player];
        a.earlyDevDraws++;
        a.earlyProgressExpected += deck.filter((c) => PROGRESS.has(c)).length / deck.length;
        if (PROGRESS.has(bought.card)) a.earlyProgress++;
      }
    }
    for (const ev of st.events) {
      if (ev.type === 'blocked') acc[ev.player].blocked += ev.amount;
      if (ev.type === 'stole') {
        acc[ev.victim].stolenFrom++;
        acc[ev.thief].stole++;
      }
      if (ev.type === 'discarded') acc[ev.player].discarded += Object.values(ev.cards).reduce((x, y) => x + y, 0);
    }
  }

  const expectedCounts: Record<number, number> = {};
  let chi2 = 0;
  for (let k = 2; k <= 12; k++) {
    expectedCounts[k] = (totalRolls * PIPS[k]) / 36;
    if (expectedCounts[k] > 0) chi2 += (rollCounts[k] - expectedCounts[k]) ** 2 / expectedCounts[k];
  }
  // 10 degrees of freedom: chi2 > 18.3 is the 5% tail.
  const verdict = chi2 > 23.2 ? 'very streaky dice' : chi2 > 18.3 ? 'unusually streaky dice' : chi2 < 3.9 ? 'suspiciously even dice' : 'normal dice';

  return {
    rollCounts,
    expectedCounts,
    totalRolls,
    diceFairness: { chi2, verdict },
    players: acc.map((a) => {
      const z = a.variance > 0 ? (a.diceActual - a.expected) / Math.sqrt(a.variance) : 0;
      return {
        player: a.player,
        rolls: totalRolls,
        actualCards: a.actual,
        expectedCards: a.expected,
        luckCards: a.actual - a.expected,
        diceLuckCards: a.diceActual - a.expected,
        weightedLuckCards: a.weightSum > 0 ? (a.weighted / a.weightSum) * totalRolls : 0,
        z,
        percentile: Math.round(normCdf(z) * 100),
        blockedByRobber: a.blocked,
        stolenFrom: a.stolenFrom,
        stoleCount: a.stole,
        discarded: a.discarded,
        fogRolls: a.fogRolls,
        fogHits: a.fogHits,
        fogExpectedHits: a.fogExpectedHits,
        rollsLeading: a.rollsLeading,
        fogRollsLeading: a.fogRollsLeading,
        earlyDevDraws: a.earlyDevDraws,
        earlyProgress: a.earlyProgress,
        earlyProgressExpected: a.earlyProgressExpected,
        numbers: [...a.numbers.entries()]
          .map(([total, v]) => ({ total, ...v }))
          .sort((x, y) => x.total - y.total),
      };
    }),
  };
}
