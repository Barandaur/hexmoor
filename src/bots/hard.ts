import { applyAction, hasBag, legalActions, MAX_OFFERS_PER_TURN, publicVP } from '../engine/game';
import { type Action, type GameState, type PlayerId, type Resource, RESOURCES, bagOf, bagTotal } from '../engine/types';
import { evaluate } from './eval';
import { scoreActions } from './search';
import type { Bot } from './types';

/**
 * "Hard" bot: greedy one-ply search on the shared evaluator, with two-step lookahead
 * for bank trades, expected-value handling of steals and dev draws, and simple
 * one-for-one trade offers when a single card blocks a build.
 */
export class HardBot implements Bot {
  id = 'hard';
  label = 'Hard';

  chooseAction(s: GameState, p: PlayerId): Action {
    const actions = legalActions(s);
    if (actions.length === 1) return actions[0];
    if (s.phase === 'roll') return this.rollPhase(s, p, actions);
    if (s.phase === 'tradeResponse') return this.respond(s, p);
    if (s.phase === 'main') {
      const offer = this.maybeOffer(s, p);
      const scored = scoreActions(s, p, actions);
      const best = scored[0];
      const pass = scored.find((x) => x.action.type === 'endTurn')!;
      if (offer && best.action.type === 'endTurn') return offer;
      if (best.value <= pass.value + 0.5) return pass.action;
      return best.action;
    }
    return scoreActions(s, p, actions)[0].action;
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
    if (!hasBag(s.players[p].hand, t.get)) return reject;
    if (publicVP(s, t.from) >= s.config.vpToWin - 2) return reject;
    const before = evaluate(s, p);
    const after = evaluate(applyAction(s, { type: 'respondTrade', player: p, accept: true }).state, p);
    return after > before + 3 ? { type: 'respondTrade', player: p, accept: true } : reject;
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
      const partners = s.players
        .filter((o) => o.id !== p && o.hand[want] > 0 && publicVP(s, o.id) < s.config.vpToWin - 2)
        .sort((a, b) => publicVP(s, a.id) - publicVP(s, b.id));
      // Offers this turn rotate through partners so we never spam the same one.
      const partner = partners[s.tradeOffersThisTurn];
      if (!partner) continue;
      if (bagTotal(me.hand) === 0) continue;
      return { type: 'offerTrade', player: p, to: partner.id, give: bagOf({ [spare]: 1 }), get: bagOf({ [want]: 1 }) };
    }
    return null;
  }
}
