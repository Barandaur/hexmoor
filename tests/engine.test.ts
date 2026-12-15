import { describe, expect, it } from 'vitest';
import { HardBot } from '../src/bots/hard';
import { BIG_ISLAND_RULES, STANDARD_RULES, validateRules } from '../src/engine/config';
import {
  actor,
  applyAction,
  createGame,
  IllegalAction,
  legalActions,
  longestRoadLength,
  totalVP,
} from '../src/engine/game';
import { finalState, replay } from '../src/engine/record';
import { simulate } from '../src/engine/simulate';
import { RESOURCES, type GameState } from '../src/engine/types';

const players = [0, 1, 2, 3].map((i) => ({ name: `P${i}`, isBot: true }));

function conservation(s: GameState) {
  for (const r of RESOURCES) {
    const held = s.players.reduce((n, p) => n + p.hand[r], 0);
    expect(held + s.bank[r]).toBe(s.config.bankPerResource);
  }
}

describe('board', () => {
  it('standard board has 19 hexes, 54 vertices, 72 edges, 9 ports', () => {
    const s = createGame(1, players);
    expect(s.board.hexes).toHaveLength(19);
    expect(s.board.vertices).toHaveLength(54);
    expect(s.board.edges).toHaveLength(72);
    expect(s.board.ports).toHaveLength(9);
    expect(s.board.hexes.filter((h) => h.terrain === 'desert')).toHaveLength(1);
    expect(s.board.hexes.filter((h) => h.token !== null)).toHaveLength(18);
  });

  it('keeps 6 and 8 apart', () => {
    for (let seed = 1; seed < 30; seed++) {
      const s = createGame(seed, players);
      for (const h of s.board.hexes) {
        if (h.token !== 6 && h.token !== 8) continue;
        const nbrs = new Set(h.vertices.flatMap((v) => s.board.vertices[v].hexes));
        nbrs.delete(h.id);
        for (const n of nbrs) expect([6, 8]).not.toContain(s.board.hexes[n].token);
      }
    }
  });

  it('presets validate', () => {
    expect(validateRules(STANDARD_RULES)).toEqual([]);
    expect(validateRules(BIG_ISLAND_RULES)).toEqual([]);
  });
});

describe('rules', () => {
  it('enforces the distance rule and setup snake order', () => {
    let s = createGame(7, players);
    const v = s.board.vertices[0];
    s = applyAction(s, { type: 'placeSetupSettlement', player: 0, vertex: v.id }).state;
    expect(s.phase).toBe('setupRoad');
    s = applyAction(s, { type: 'placeSetupRoad', player: 0, edge: v.edges[0] }).state;
    expect(s.current).toBe(1);
    expect(() => applyAction(s, { type: 'placeSetupSettlement', player: 1, vertex: v.neighbors[0] })).toThrow(
      IllegalAction,
    );
    const order: number[] = [];
    for (let i = 0; i < 7; i++) {
      order.push(s.current);
      const a = legalActions(s)[0];
      s = applyAction(s, a).state;
      s = applyAction(s, legalActions(s)[0]).state;
    }
    expect(order).toEqual([1, 2, 3, 3, 2, 1, 0]);
    expect(s.phase).toBe('roll');
  });

  it('rejects moves out of turn', () => {
    const s = createGame(3, players);
    expect(() => applyAction(s, { type: 'placeSetupSettlement', player: 2, vertex: 0 })).toThrow(IllegalAction);
  });

  it('rejects trades with negative or fractional card counts', () => {
    const bots = players.map(() => new HardBot());
    let s = createGame(99, players);
    while (!(s.phase === 'main' && s.tradeOffersThisTurn === 0 && RESOURCES.some((r) => s.players[s.current].hand[r] > 0)))
      s = applyAction(s, bots[actor(s)].chooseAction(s, actor(s))).state;
    const p = s.current;
    const have = RESOURCES.find((r) => s.players[p].hand[r] > 0)!;
    const want = RESOURCES.find((r) => r !== have)!;
    const other = RESOURCES.find((r) => r !== have && r !== want)!;
    const bag = (x: Partial<Record<(typeof RESOURCES)[number], number>>) => ({ wood: 0, brick: 0, wool: 0, grain: 0, ore: 0, ...x });
    const offer = (give: ReturnType<typeof bag>, get: ReturnType<typeof bag>) => () => applyAction(s, { type: 'offerTrade', player: p, give, get });
    expect(offer(bag({ [have]: 2, [other]: -1 }), bag({ [want]: 1 }))).toThrow(IllegalAction);
    expect(offer(bag({ [have]: 0.5 }), bag({ [want]: 1 }))).toThrow(IllegalAction);
    expect(offer(bag({ [have]: 1 }), bag({ [want]: 1 }))).not.toThrow();
  });

  it('computes longest road through own vertices and stops at opponent buildings', () => {
    let s = createGame(11, players);
    // Hand-build a straight path of 5 edges for player 0.
    const path: number[] = [];
    let v = s.board.vertices.find((x) => x.edges.length === 3)!.id;
    const usedV = new Set([v]);
    for (let i = 0; i < 5; i++) {
      const e = s.board.vertices[v].edges.find((e) => {
        const ed = s.board.edges[e];
        const o = ed.a === v ? ed.b : ed.a;
        return !usedV.has(o) && !path.includes(e);
      })!;
      path.push(e);
      const ed = s.board.edges[e];
      v = ed.a === v ? ed.b : ed.a;
      usedV.add(v);
    }
    s = { ...s, roads: Object.fromEntries(path.map((e) => [e, 0])) };
    expect(longestRoadLength(s, 0)).toBe(5);
    const mid = [...usedV][2];
    s = { ...s, buildings: { [mid]: { owner: 1, kind: 'settlement' } } };
    expect(longestRoadLength(s, 0)).toBeLessThan(5);
  });
});

describe('full games', () => {
  const bots = [new HardBot(), new HardBot(), new HardBot(), new HardBot()];

  it('hard bots finish games, conserve resources, and replay deterministically', () => {
    for (const seed of [1, 2, 3]) {
      const { record, state } = simulate(seed, bots);
      expect(state.phase).toBe('gameOver');
      expect(totalVP(state, state.winner!)).toBeGreaterThanOrEqual(10);
      conservation(state);
      const again = finalState(record);
      expect(again.rng).toBe(state.rng);
      expect(again.winner).toBe(state.winner);
      const steps = replay(record);
      for (const st of steps.filter((_, i) => i % 50 === 0)) conservation(st.after);
    }
  }, 120_000);

  it('learned bots finish games against hard bots and replay deterministically', async () => {
    const { EvolvedBot, LearnedBot, RawBot } = await import('../src/bots/learned');
    const { record, state } = simulate(11, [new LearnedBot(), new RawBot(), new EvolvedBot(), new HardBot()]);
    expect(state.phase).toBe('gameOver');
    conservation(state);
    expect(finalState(record).winner).toBe(state.winner);
  }, 120_000);

  it('a record with a later first player starts setup and play with that seat and replays exactly', async () => {
    const { actor, applyAction, createGame } = await import('../src/engine/game');
    const { newRecord } = await import('../src/engine/record');
    const specs = [0, 1, 2, 3].map((i) => ({ name: `P${i}`, isBot: true }));
    const rec = newRecord(21, specs, STANDARD_RULES, 2);
    let s = createGame(21, specs, STANDARD_RULES, 2);
    expect(actor(s)).toBe(2);
    let firstRoller: number | null = null;
    for (let i = 0; i < 5000 && s.phase !== 'gameOver'; i++) {
      const p = actor(s);
      if (firstRoller === null && s.phase === 'roll') firstRoller = p;
      const a = bots[p].chooseAction(s, p);
      s = applyAction(s, a).state;
      rec.actions.push(a);
    }
    expect(firstRoller).toBe(2);
    expect(finalState(rec).winner).toBe(s.winner);
  }, 120_000);

  it('runs a non-standard rules preset', () => {
    const { state } = simulate(5, bots, BIG_ISLAND_RULES);
    expect(state.phase).toBe('gameOver');
  }, 120_000);
});

describe('analysis', async () => {
  const { luckReport } = await import('../src/analysis/luck');
  const { buildingRoi } = await import('../src/analysis/roi');
  const { reviewGame, summarize } = await import('../src/analysis/review');
  const bots = [new HardBot(), new HardBot(), new HardBot(), new HardBot()];
  const { record } = simulate(42, bots);
  const steps = replay(record);

  it('luck report adds up', () => {
    const l = luckReport(steps);
    expect(Object.values(l.rollCounts).reduce((a, b) => a + b, 0)).toBe(l.totalRolls);
    for (const p of l.players) {
      expect(p.actualCards).toBeGreaterThan(0);
      expect(p.percentile).toBeGreaterThanOrEqual(0);
      expect(p.percentile).toBeLessThanOrEqual(100);
      expect(p.luckCards).toBeCloseTo(p.diceLuckCards - p.blockedByRobber, 6);
    }
  });

  it('ROI covers every settlement and city', () => {
    const roi = buildingRoi(steps);
    const s = steps[steps.length - 1].after;
    const cities = Object.values(s.buildings).filter((b) => b.kind === 'city').length;
    expect(roi.filter((r) => r.kind === 'city')).toHaveLength(cities);
    expect(roi.filter((r) => r.setup)).toHaveLength(8);
  });

  it('reviews a bot game: the bot mostly agrees with itself', () => {
    const rev = reviewGame(steps, 0);
    const sum = summarize(rev, 0);
    expect(rev.length).toBeGreaterThan(20);
    expect(sum.accuracy).toBeGreaterThan(80);
  }, 120_000);
});

describe('review catches bad play', async () => {
  const { reviewGame, summarize } = await import('../src/analysis/review');
  const { Rng } = await import('../src/engine/rng');
  const rng = new Rng(99);
  const randomBot = {
    id: 'random',
    label: 'Random',
    chooseAction: (s: GameState) => {
      const acts = legalActions(s);
      return acts[rng.int(acts.length)];
    },
  };
  it('a random player scores well below a hard bot and blunders', () => {
    let bad = 0;
    for (const seed of [8, 9]) {
      const { record } = simulate(seed, [randomBot, new HardBot(), new HardBot(), new HardBot()], STANDARD_RULES, 3000);
      const steps = replay(record);
      const random = summarize(reviewGame(steps, 0), 0);
      const hard = summarize(reviewGame(steps, 1), 1);
      expect(random.accuracy).toBeLessThan(hard.accuracy - 15);
      bad += random.counts.blunder + random.counts.mistake;
    }
    expect(bad).toBeGreaterThan(5);
  }, 120_000);
});

describe('public trades', () => {
  function mainPhaseState() {
    const bots = [new HardBot(), new HardBot(), new HardBot(), new HardBot()];
    let st = createGame(21, players);
    while (st.phase !== 'main') st = applyAction(st, bots[0].chooseAction(st, actorOf(st))).state;
    return st;
  }
  const actorOf = (st: GameState) => {
    const legal = legalActions(st);
    return legal[0].player;
  };
  function withHands(st: GameState, hands: Record<number, Partial<Record<string, number>>>) {
    const n = { ...st, players: st.players.map((p) => ({ ...p, hand: { ...p.hand } })), bank: { ...st.bank } };
    for (const p of n.players) for (const r of RESOURCES) {
      n.bank[r] += p.hand[r];
      p.hand[r] = 0;
    }
    for (const [pid, h] of Object.entries(hands))
      for (const [r, k] of Object.entries(h)) {
        n.players[+pid].hand[r as (typeof RESOURCES)[number]] = k!;
        n.bank[r as (typeof RESOURCES)[number]] -= k!;
      }
    return n;
  }
  const bag = (o: Partial<Record<string, number>>) => ({ wood: 0, brick: 0, wool: 0, grain: 0, ore: 0, ...o });

  it('goes to every other player in seat order (auto-declining those without the cards), then lets the proposer choose', () => {
    let st = mainPhaseState();
    const me = st.current;
    const [a, b, c] = [1, 2, 3].map((k) => (me + k) % 4);
    st = withHands(st, { [me]: { wood: 3 }, [a]: { ore: 2 }, [b]: { ore: 1, brick: 2 }, [c]: {} });
    st = applyAction(st, { type: 'offerTrade', player: me, give: bag({ wood: 1 }), get: bag({ ore: 1 }) }).state;
    expect(st.phase).toBe('tradeResponse');
    expect(legalActions(st)[0].player).toBe(a);
    st = applyAction(st, { type: 'respondTrade', player: a, accept: true }).state;
    expect(st.pendingTrade!.responses[c].kind).toBe('reject');
    st = applyAction(st, { type: 'counterTrade', player: b, give: bag({ wood: 2 }), get: bag({ brick: 1 }) }).state;
    expect(st.phase).toBe('tradeChoose');
    const choices = legalActions(st).map((x) => x.type).sort();
    expect(choices).toEqual(['acceptCounter', 'cancelTrade', 'confirmTrade']);
    const after = applyAction(st, { type: 'acceptCounter', player: me, from: b }).state;
    expect(after.players[me].hand.wood).toBe(1);
    expect(after.players[me].hand.brick).toBe(1);
    expect(after.players[b].hand.wood).toBe(2);
    expect(after.phase).toBe('main');
    conservation(after);
    const alt = applyAction(st, { type: 'confirmTrade', player: me, with: a }).state;
    expect(alt.players[me].hand.ore).toBe(1);
    expect(alt.players[a].hand.wood).toBe(1);
  });

  it('returns straight to the proposer when nobody holds the cards asked for', () => {
    let st = mainPhaseState();
    const me = st.current;
    st = withHands(st, { [me]: { wool: 1 } });
    const r = applyAction(st, { type: 'offerTrade', player: me, give: bag({ wool: 1 }), get: bag({ ore: 1 }) });
    st = r.state;
    expect(r.events.filter((e) => e.type === 'tradeAnswered')).toHaveLength(3);
    expect(st.phase).toBe('main');
    expect(st.pendingTrade).toBeNull();
  });
});

describe('save compatibility', async () => {
  const { replayRecord, newRecord } = await import('../src/engine/record');

  function recordToMain() {
    const bots = [new HardBot(), new HardBot(), new HardBot(), new HardBot()];
    const rec = newRecord(33, players, STANDARD_RULES);
    let st = createGame(33, players);
    while (st.phase !== 'main') {
      const p = legalActions(st)[0].player;
      const a = bots[p].chooseAction(st, p);
      rec.actions.push(a);
      st = applyAction(st, a).state;
    }
    return { rec, st };
  }

  it('jumps over unreplayable moves to a checkpoint and resumes exactly from the snapshot', () => {
    const { rec, st } = recordToMain();
    const me = st.current;
    rec.actions.push({ type: 'buildCity', player: me, vertex: 0 });
    rec.checkpoints = [{ index: rec.actions.length, state: st }];
    rec.actions.push({ type: 'endTurn', player: me });
    const r = replayRecord(rec);
    expect(r.complete).toBe(true);
    expect(r.unknown).toBe(1);
    expect(r.steps[r.steps.length - 1].after.current).toBe((me + 1) % 4);
  });
});
