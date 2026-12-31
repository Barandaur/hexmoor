import { applyAction, cloneState, hasBag, legalActions, MAX_OFFERS_PER_TURN, publicVP } from '../engine/game';
import { type Action, type GameState, type PlayerId, type Resource, type ResourceBag, RESOURCES, bagOf, bagTotal } from '../engine/types';
import { evaluate, withEvalParams, type EvalParams, type Evaluator } from './eval';
import { pruneActions } from './prune';
import { scoreActions } from './search';
import { observe } from './view';
import { planMain, type PlanOptions } from './plan';
import type { Bot } from './types';

/**
 * "Hard" bot: greedy one-ply search on the shared evaluator, with two-step lookahead
 * for bank trades, expected-value handling of steals and dev draws, and simple
 * one-for-one trade offers when a single card blocks a build.
 */
export interface Margins {
  pass: number;
  accept: number;
  counterMine: number;
  counterTheirs: number;
  choose: number;
  /** When set, trade offers are chosen by the evaluator; an offer must gain at least this much. */
  netOffer?: number;
  /** With netOffer: also offer mid-turn when the trade beats the best move by this much. */
  offerEager?: number;
  devLook?: number;
}

export const DEFAULT_MARGINS: Margins = { pass: 0.5, accept: 3, counterMine: 3, counterTheirs: -2, choose: 1 };

export class HardBot implements Bot {
  id = 'hard';
  label = 'Hard';

  constructor(
    protected ev: Evaluator = evaluate,
    protected params?: EvalParams,
    protected prune = false,
    protected plan?: PlanOptions,
    protected m: Margins = DEFAULT_MARGINS,
  ) {}

  chooseAction(s: GameState, p: PlayerId): Action {
    const view = observe(s, p);
    return withEvalParams(this.params, () => this.decide(view, p));
  }

  private decide(s: GameState, p: PlayerId): Action {
    const legal = legalActions(s);
    const actions = this.prune ? pruneActions(s, p, legal) : legal;
    if (actions.length === 1) return actions[0];
    if (s.phase === 'roll') return this.rollPhase(s, p, actions);
    if (s.phase === 'tradeResponse') return this.respond(s, p);
    if (s.phase === 'tradeChoose') return this.choose(s, p, actions);
    if (s.phase === 'main') {
      const net = this.m.netOffer === undefined ? null : this.netOffer(s, p, this.m.netOffer);
      const offer = this.m.netOffer === undefined ? this.maybeOffer(s, p) : (net?.action ?? null);
      const scored = scoreActions(s, p, actions, this.ev, { devLook: !!this.m.devLook });
      const best = scored[0];
      if (this.plan && best.action.type !== 'playKnight' && best.action.type !== 'playRoadBuilding') {
        const planned = planMain(s, p, actions, this.ev, this.plan).action;
        return offer && planned.type === 'endTurn' ? offer : planned;
      }
      const pass = scored.find((x) => x.action.type === 'endTurn')!;
      if (offer && best.action.type === 'endTurn') return offer;
      if (net && this.m.offerEager !== undefined && net.value > best.value + this.m.offerEager) return net.action;
      if (best.value <= pass.value + this.m.pass) return pass.action;
      return best.action;
    }
    return scoreActions(s, p, actions, this.ev, { devLook: !!this.m.devLook })[0].action;
  }

  private rollPhase(s: GameState, p: PlayerId, actions: Action[]): Action {
    const knight = actions.find((a) => a.type === 'playKnight');
    if (knight) {
      const blocked = s.board.hexes[s.robberHex].vertices.some((v) => s.buildings[v]?.owner === p);
      const armyClose = s.largestArmyOwner !== p && s.players[p].playedKnights + 1 >= s.config.largestArmyMin;
      if (blocked || armyClose) return knight;
    }
    return actions.find((a) => a.type === 'roll')!;
  }

  private respond(s: GameState, p: PlayerId): Action {
    const t = s.pendingTrade!;
    const reject: Action = { type: 'respondTrade', player: p, accept: false };
    if (publicVP(s, t.from) >= s.config.vpToWin - 2) return reject;
    const before = this.ev(s, p);
    if (hasBag(s.players[p].hand, t.get) && this.ev(swap(s, t.from, p, t.give, t.get), p) > before + this.m.accept)
      return { type: 'respondTrade', player: p, accept: true };
    let best: { give: ResourceBag; get: ResourceBag; gain: number } | null = null;
    for (const c of counterCandidates(s, p, t.give, t.get)) {
      const after = swap(s, t.from, p, c.give, c.get);
      const mine = this.ev(after, p) - before;
      const theirs = this.ev(after, t.from) - this.ev(s, t.from);
      if (mine > this.m.counterMine && theirs > this.m.counterTheirs && (!best || mine > best.gain)) best = { ...c, gain: mine };
    }
    return best ? { type: 'counterTrade', player: p, give: best.give, get: best.get } : reject;
  }

  private choose(s: GameState, p: PlayerId, actions: Action[]): Action {
    const cancel: Action = actions.find((a) => a.type === 'cancelTrade')!;
    const base = this.ev(applyAction(s, cancel).state, p);
    let best: Action = cancel;
    let bestValue = base + this.m.choose;
    for (const a of actions) {
      if (a === cancel) continue;
      const v = this.ev(applyAction(s, a).state, p);
      if (v > bestValue) {
        best = a;
        bestValue = v;
      }
    }
    return best;
  }

  private netOffer(s: GameState, p: PlayerId, minGain: number): { action: Action; value: number } | null {
    if (s.tradeOffersThisTurn >= MAX_OFFERS_PER_TURN) return null;
    const me = s.players[p].hand;
    const others = s.players.filter((o) => o.id !== p);
    const before = this.ev(s, p);
    const cands: { give: ResourceBag; get: ResourceBag; gain: number }[] = [];
    for (const g of RESOURCES) {
      for (const n of [1, 2]) {
        if (me[g] < n) continue;
        for (const w of RESOURCES) {
          if (w === g) continue;
          const give = bagOf({ [g]: n }), get = bagOf({ [w]: 1 });
          const partner = others.find((o) => hasBag(o.hand, get));
          if (!partner) continue;
          cands.push({ give, get, gain: this.ev(swap(s, p, partner.id, give, get), p) - before });
        }
      }
    }
    cands.sort((a, b) => b.gain - a.gain);
    for (const c of cands.slice(0, 3)) {
      if (c.gain < minGain) break;
      const accepts = others.some((o) => hasBag(o.hand, c.get) && this.ev(swap(s, p, o.id, c.give, c.get), o.id) > this.ev(s, o.id));
      if (accepts) return { action: { type: 'offerTrade', player: p, give: c.give, get: c.get }, value: before + c.gain };
    }
    return null;
  }

  /** Offer 1:1 for the single card missing from a settlement or city, paying with a surplus card. */
  private maybeOffer(s: GameState, p: PlayerId): Action | null {
    if (s.tradeOffersThisTurn >= MAX_OFFERS_PER_TURN) return null;
    const me = s.players[p];
    const c = s.config.costs;
    const targets = [
      me.piecesLeft.city > 0 ? c.city : null,
      me.piecesLeft.settlement > 0 ? c.settlement : null,
    ].filter(Boolean) as (typeof c.city)[];
    for (const cost of targets) {
      const missing = RESOURCES.filter((r) => me.hand[r] < cost[r]);
      const short = missing.reduce((n, r) => n + cost[r] - me.hand[r], 0);
      if (short !== 1) continue;
      const want = missing[0];
      const spare = RESOURCES.filter((r) => r !== want && me.hand[r] > cost[r]).sort(
        (a, b) => me.hand[b] - cost[b] - (me.hand[a] - cost[a]),
      )[0] as Resource | undefined;
      if (!spare) continue;
      if (!s.players.some((o) => o.id !== p && o.hand[want] > 0)) continue;
      if (bagTotal(me.hand) === 0) continue;
      const give = s.tradeOffersThisTurn === 0 ? 1 : Math.min(2, me.hand[spare] - cost[spare]);
      return { type: 'offerTrade', player: p, give: bagOf({ [spare]: give }), get: bagOf({ [want]: 1 }) };
    }
    return null;
  }
}

/** State after `from` gives `give` to `to` and receives `get` from them. */
function swap(s: GameState, from: PlayerId, to: PlayerId, give: ResourceBag, get: ResourceBag): GameState {
  const n = cloneState(s);
  n.pendingTrade = null;
  n.phase = 'main';
  for (const r of RESOURCES) {
    n.players[from].hand[r] += get[r] - give[r];
    n.players[to].hand[r] += give[r] - get[r];
  }
  return n;
}

/** Small tweaks of an offer a responder might propose back: ask for one more, give one less, or swap what they hand over. */
function counterCandidates(s: GameState, p: PlayerId, give: ResourceBag, get: ResourceBag) {
  const t = s.pendingTrade!;
  const proposer = s.players[t.from].hand;
  const mine = s.players[p].hand;
  const out: { give: ResourceBag; get: ResourceBag }[] = [];
  for (const r of RESOURCES) {
    if (get[r] > 0) continue;
    if (proposer[r] > give[r]) out.push({ give: { ...give, [r]: give[r] + 1 }, get: { ...get } });
  }
  for (const r of RESOURCES) if (get[r] > 1) out.push({ give: { ...give }, get: { ...get, [r]: get[r] - 1 } });
  for (const r of RESOURCES) {
    if (mine[r] < 1 || give[r] > 0) continue;
    for (const w of RESOURCES) if (w !== r && proposer[w] > 0 && get[w] === 0) out.push({ give: bagOf({ [w]: 1 }), get: bagOf({ [r]: 1 }) });
  }
  return out.filter((c) => hasBag(mine, c.get) && hasBag(proposer, c.give) && !RESOURCES.some((r) => c.give[r] > 0 && c.get[r] > 0));
}
