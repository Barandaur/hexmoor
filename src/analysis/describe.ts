import type { Action, GameState, ResourceBag } from '../engine/types';
import { RESOURCES } from '../engine/types';
import type { Theme } from '../themes/theme';

export function describeVertex(s: GameState, v: number, t: Theme): string {
  const vx = s.board.vertices[v];
  const parts = vx.hexes
    .map((h) => s.board.hexes[h])
    .filter((h) => h.terrain !== 'desert')
    .map((h) => `${t.icons[h.terrain as keyof Theme['icons']]}${h.token}`);
  if (vx.port) parts.push(vx.port === 'generic' ? '⚓3:1' : `⚓2:1${t.icons[vx.port]}`);
  return parts.join(' ') || 'coast';
}

export function describeEdge(s: GameState, e: number, t: Theme): string {
  const ed = s.board.edges[e];
  return `${describeVertex(s, ed.a, t)} ↔ ${describeVertex(s, ed.b, t)}`;
}

export function describeHex(s: GameState, h: number, t: Theme): string {
  const hx = s.board.hexes[h];
  if (hx.terrain === 'desert') return t.names.terrain.desert;
  return `${t.names.terrain[hx.terrain]} ${hx.token}`;
}

export function describeBag(b: ResourceBag, t: Theme): string {
  return (
    RESOURCES.filter((r) => b[r] > 0)
      .map((r) => `${b[r]}${t.icons[r]}`)
      .join(' ') || 'nothing'
  );
}

export function describeAction(s: GameState, a: Action, t: Theme): string {
  const n = t.names;
  const who = (p: number) => s.players[p]?.name ?? `P${p}`;
  switch (a.type) {
    case 'placeSetupSettlement':
      return `Start ${n.settlement.toLowerCase()} on ${describeVertex(s, a.vertex, t)}`;
    case 'placeSetupRoad':
      return `Start ${n.road.toLowerCase()} toward ${describeEdge(s, a.edge, t)}`;
    case 'roll':
      return 'Roll the dice';
    case 'discard':
      return `Discard ${describeBag(a.cards, t)}`;
    case 'moveRobber':
      return `Move the ${n.robber} to ${describeHex(s, a.hex, t)}`;
    case 'steal':
      return a.victim === null ? 'Steal from nobody' : `Steal from ${who(a.victim)}`;
    case 'buildRoad':
      return `Build ${n.road.toLowerCase()} ${describeEdge(s, a.edge, t)}`;
    case 'buildSettlement':
      return `Build ${n.settlement.toLowerCase()} on ${describeVertex(s, a.vertex, t)}`;
    case 'buildCity':
      return `Upgrade to ${n.city.toLowerCase()} on ${describeVertex(s, a.vertex, t)}`;
    case 'buyDev':
      return 'Buy a development card';
    case 'playKnight':
      return `Play ${n.dev.knight}`;
    case 'playRoadBuilding':
      return `Play ${n.dev.roadBuilding}`;
    case 'playYearOfPlenty':
      return `Play ${n.dev.yearOfPlenty} for ${t.icons[a.resources[0]]}${t.icons[a.resources[1]]}`;
    case 'playMonopoly':
      return `Play ${n.dev.monopoly} on ${n.resources[a.resource]}`;
    case 'bankTrade':
      return `Trade ${t.icons[a.give]} for ${t.icons[a.get]} with the bank`;
    case 'offerTrade':
      return `Offer everyone ${describeBag(a.give, t)} for ${describeBag(a.get, t)}`;
    case 'respondTrade':
      return a.accept ? 'Accept the trade' : 'Decline the trade';
    case 'counterTrade':
      return `Counter: they give ${describeBag(a.give, t)}, you give ${describeBag(a.get, t)}`;
    case 'confirmTrade':
      return `Trade with ${who(a.with)}`;
    case 'acceptCounter':
      return `Accept ${who(a.from)}'s counter`;
    case 'cancelTrade':
      return 'Cancel the trade';
    case 'endTurn':
      return 'End turn';
  }
}
