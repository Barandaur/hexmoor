import { expect, it } from 'vitest';
import { HardBot } from '../src/bots/hard';
import { makeBot } from '../src/bots/learned';
import { observe } from '../src/bots/view';
import { STANDARD_RULES } from '../src/engine/config';
import { actor, applyAction, cloneState, createGame, legalActions } from '../src/engine/game';
import { simulate } from '../src/engine/simulate';
import { type GameState, RESOURCES } from '../src/engine/types';

const hand = (s: GameState, j: number) => RESOURCES.map((r) => s.players[j].hand[r]);
const belief = (s: GameState, v: number, j: number) => s.beliefs[v].slice(j * 5, j * 5 + 5);

/** Plays bots until `stop` says so, returning every state on the way. */
function play(seed: number, n: number, stop: (s: GameState) => boolean, max = 4000): GameState[] {
  const bots = Array.from({ length: n }, () => new HardBot());
  const specs = bots.map((_, i) => ({ name: `P${i}`, isBot: true }));
  let s = createGame(seed, specs, { ...STANDARD_RULES, playerCount: n });
  const out = [s];
  for (let i = 0; i < max && s.phase !== 'gameOver' && !stop(s); i++) {
    s = applyAction(s, bots[actor(s)].chooseAction(s, actor(s))).state;
    out.push(s);
  }
  return out;
}

it('card counting is exact until a steal, and hand sizes always are', () => {
  const states = play(11, 4, () => false);
  let sawSteal = false;
  for (const s of states) {
    for (let v = 0; v < 4; v++)
      for (let j = 0; j < 4; j++) {
        const b = belief(s, v, j);
        expect(b.reduce((a, c) => a + c, 0)).toBeCloseTo(hand(s, j).reduce((a, c) => a + c, 0), 6);
        if (!sawSteal) b.forEach((x, r) => expect(x).toBeCloseTo(hand(s, j)[r], 9));
      }
    if (s.phase === 'steal') sawSteal = true;
  }
  expect(sawSteal).toBe(true);
});

it('a bystander cannot tell which resource was stolen; thief and victim can', () => {
  const states = play(23, 4, (s) => s.phase === 'steal' && s.stealCandidates.length > 0 && RESOURCES.filter((r) => s.players[s.stealCandidates[0]].hand[r] > 0).length > 1);
  const s = states[states.length - 1];
  expect(s.phase).toBe('steal');
  const thief = actor(s);
  const victim = s.stealCandidates[0];
  const outcomes = new Map<string, GameState>();
  for (let k = 0; k < 200 && outcomes.size < 2; k++) {
    const t = cloneState(s);
    t.rng = (k * 2654435761) >>> 0;
    const after = applyAction(t, { type: 'steal', player: thief, victim }).state;
    outcomes.set(hand(after, thief).join(), after);
  }
  const [a, b] = [...outcomes.values()];
  expect(b).toBeDefined();
  const bystander = [0, 1, 2, 3].find((p) => p !== thief && p !== victim)!;
  expect(a.beliefs[bystander]).toEqual(b.beliefs[bystander]);
  expect(observe(a, bystander).players.map((p) => p.hand)).toEqual(observe(b, bystander).players.map((p) => p.hand));
  expect(belief(a, thief, thief)).not.toEqual(belief(b, thief, thief));
  expect(belief(a, victim, thief)).toEqual(hand(a, thief));
});

it("bots see that opponents hold development cards, never which ones, and never the deck order", () => {
  const states = play(5, 4, (s) => s.players.some((p, i) => i !== actor(s) && p.devCards.length > 0) && s.devDeck.length > 3);
  const s = states[states.length - 1];
  const me = actor(s);
  const swapped = cloneState(s);
  const opp = swapped.players.find((p) => p.id !== me && p.devCards.length)!;
  const i = swapped.devDeck.findIndex((c) => c !== opp.devCards[0].card);
  [opp.devCards[0].card, swapped.devDeck[i]] = [swapped.devDeck[i], opp.devCards[0].card];
  swapped.devDeck.reverse();
  expect(observe(swapped, me)).toEqual(observe(s, me));
  for (const kind of ['hard', 'learned', 'evolved', 'raw', 'easy']) {
    const bot = makeBot(kind);
    expect(bot.chooseAction(swapped, me)).toEqual(bot.chooseAction(s, me));
  }
});

it.each([2, 3, 4])('every bot kind finishes %i-player games with legal moves', (n) => {
  for (const kind of ['hard', 'learned', 'evolved', 'raw', 'easy']) {
    const { state } = simulate(100 + n, Array.from({ length: n }, () => makeBot(kind)), { ...STANDARD_RULES, playerCount: n }, 6000);
    expect(state.players.length).toBe(n);
    expect(state.phase).toBe('gameOver');
  }
  expect(legalActions(createGame(1, Array.from({ length: n }, (_, i) => ({ name: `${i}`, isBot: true })))).length).toBeGreaterThan(0);
}, 60_000);
