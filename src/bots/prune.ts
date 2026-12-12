import { hasBag } from '../engine/game';
import { type Action, type GameState, type PlayerId, RESOURCES } from '../engine/types';
import { vertexPips } from './facts';

const SETUP_KEEP = 15;
const DISCARD_KEEP = 12;

export function pruneActions(s: GameState, p: PlayerId, actions: Action[]): Action[] {
  if (actions.length <= 2) return actions;
  const keep = (xs: Action[]) => (xs.length ? xs : actions);
  switch (s.phase) {
    case 'setupSettlement': {
      const ranked = [...actions].sort((a, b) => vertexPips(s, (b as { vertex: number }).vertex) - vertexPips(s, (a as { vertex: number }).vertex));
      return ranked.slice(0, SETUP_KEEP);
    }
    case 'moveRobber': {
      const touches = (hex: number, who: (o: PlayerId) => boolean) => s.board.hexes[hex].vertices.some((v) => s.buildings[v] && who(s.buildings[v].owner));
      return keep(
        actions.filter((a) => {
          const hex = (a as { hex: number }).hex;
          return s.board.hexes[hex].token && touches(hex, (o) => o !== p) && !touches(hex, (o) => o === p);
        }),
      );
    }
    case 'discard': {
      const hand = s.players[p].hand;
      const spread = (a: Action) => {
        const c = (a as { cards: Record<string, number> }).cards;
        return RESOURCES.reduce((x, r) => x + (hand[r] - c[r] > 0 ? 1 : 0) * 10 - Math.abs(hand[r] - c[r] - 2), 0);
      };
      return [...actions].sort((a, b) => spread(b) - spread(a)).slice(0, DISCARD_KEEP);
    }
  }
  const out: Action[] = [];
  const yop = actions.filter((a) => a.type === 'playYearOfPlenty');
  let yopUseful: Action[] = [];
  if (yop.length) {
    const me = s.players[p];
    const c = s.config.costs;
    yopUseful = yop.filter((a) => {
      const [x, y] = (a as { resources: [string, string] }).resources;
      const h = { ...me.hand } as Record<string, number>;
      h[x]++;
      h[y]++;
      return [c.city, c.settlement, c.dev, c.road].some((cost) => hasBag(h as typeof me.hand, cost) && !hasBag(me.hand, cost));
    });
  }
  for (const a of actions) {
    if (a.type === 'playYearOfPlenty' && yopUseful.length && !yopUseful.includes(a)) continue;
    out.push(a);
  }
  return out;
}
