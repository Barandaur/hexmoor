import { describeBag, describeHex, describeVertex } from '../analysis/describe';
import type { GameEvent, GameState } from '../engine/types';
import type { Theme } from '../themes/theme';

export function formatEvent(s: GameState, ev: GameEvent, t: Theme): string | null {
  const who = (p: number) => s.players[p]?.name ?? `P${p}`;
  const n = t.names;
  switch (ev.type) {
    case 'rolled':
      return `🎲 ${who(ev.player)} rolled ${ev.dice[0]}+${ev.dice[1]} = ${ev.total}`;
    case 'produced':
      return null; // aggregated by caller
    case 'blocked':
      return `☁ ${n.robber} blocked ${ev.amount}${t.icons[ev.resource]} for ${who(ev.player)}`;
    case 'bankShort':
      return `🏦 Bank ran short of ${n.resources[ev.resource]}`;
    case 'stole':
      return `🗡 ${who(ev.thief)} stole a card from ${who(ev.victim)}`;
    case 'discarded':
      return `🗑 ${who(ev.player)} discarded ${describeBag(ev.cards, t)}`;
    case 'built':
      if (ev.kind === 'road') return `🛤 ${who(ev.player)} built a ${n.road.toLowerCase()}`;
      return `🏠 ${who(ev.player)} built a ${(ev.kind === 'city' ? n.city : n.settlement).toLowerCase()} on ${describeVertex(s, ev.at, t)}`;
    case 'boughtDev':
      return `🃏 ${who(ev.player)} bought a development card`;
    case 'playedDev':
      return `✨ ${who(ev.player)} played ${n.dev[ev.card]}`;
    case 'monopolized':
      return `💰 ${who(ev.player)} took ${ev.amount} ${n.resources[ev.resource]}`;
    case 'traded':
      return `🔁 ${who(ev.from)} traded ${describeBag(ev.give, t)} for ${describeBag(ev.get, t)} with ${ev.to === 'bank' ? 'the bank' : who(ev.to)}`;
    case 'tradeOffered':
      return `📣 ${who(ev.from)} offers ${describeBag(ev.give, t)} for ${describeBag(ev.get, t)}`;
    case 'tradeAnswered':
      return ev.response.kind === 'accept'
        ? `   ${who(ev.by)} accepts`
        : ev.response.kind === 'counter'
          ? `   ${who(ev.by)} counters: ${describeBag(ev.response.get, t)} for ${describeBag(ev.response.give, t)}`
          : ev.response.kind === 'reject' && ev.response.auto
            ? `   ${who(ev.by)} can't (doesn't have the cards)`
            : `   ${who(ev.by)} declines`;
    case 'tradeRejected':
      return `✋ Offer by ${who(ev.from)}: no deal`;
    case 'longestRoad':
      return ev.player === null ? `${n.longestRoad} is unclaimed` : `🏅 ${who(ev.player)} takes ${n.longestRoad} (${ev.length})`;
    case 'largestArmy':
      return ev.player === null ? null : `🛡 ${who(ev.player)} takes ${n.largestArmy} (${ev.knights})`;
    case 'robberMoved':
      return `☁ ${who(ev.player)} moved the ${n.robber} to ${describeHex(s, ev.hex, t)}`;
    case 'won':
      return `🏆 ${who(ev.player)} wins with ${ev.vp} VP!`;
    case 'turnStarted':
      return `— Turn ${ev.turn}: ${who(ev.player)} —`;
  }
}

/** Event lines for one action, with production collapsed into one line per player. */
export function formatEvents(s: GameState, events: GameEvent[], t: Theme): string[] {
  const lines: string[] = [];
  const prod = new Map<number, Record<string, number>>();
  for (const ev of events) {
    if (ev.type === 'produced') {
      const m = prod.get(ev.player) ?? {};
      m[ev.resource] = (m[ev.resource] ?? 0) + ev.amount;
      prod.set(ev.player, m);
      continue;
    }
    const l = formatEvent(s, ev, t);
    if (l) lines.push(l);
  }
  for (const [p, m] of prod)
    lines.push(
      `   ${s.players[p].name} gets ${Object.entries(m)
        .map(([r, k]) => `${k}${t.icons[r as keyof Theme['icons']]}`)
        .join(' ')}`,
    );
  return lines;
}
