import { vertexFree } from '../engine/game';
import { PIPS } from '../engine/rng';
import { type GameEvent, type GameState, type Resource, RESOURCES, emptyBag } from '../engine/types';
import type { Theme } from '../themes/theme';
import { barChart } from './charts';
import { h } from './dom';

export interface RollRecord {
  total: number;
  roller: number;
  produced: Record<number, Record<Resource, number>>;
  blocked: number;
}

export function rollRecord(events: GameEvent[]): RollRecord | null {
  const roll = events.find((e) => e.type === 'rolled');
  if (!roll || roll.type !== 'rolled') return null;
  const rec: RollRecord = { total: roll.total, roller: roll.player, produced: {}, blocked: 0 };
  for (const e of events) {
    if (e.type === 'produced') (rec.produced[e.player] ??= emptyBag())[e.resource] += e.amount;
    if (e.type === 'blocked') rec.blocked += e.amount;
  }
  return rec;
}

/** Pips each open corner would collect, for the board overlay. */
export function cornerHeat(s: GameState, t: Theme): Map<number, { pips: number; tip: string }> {
  const out = new Map<number, { pips: number; tip: string }>();
  for (const v of s.board.vertices) {
    if (!vertexFree(s, v.id)) continue;
    let pips = 0;
    const parts: string[] = [];
    for (const hid of v.hexes) {
      const hx = s.board.hexes[hid];
      if (hx.terrain === 'desert' || !hx.token) continue;
      const blocked = hid === s.robberHex;
      pips += blocked ? 0 : PIPS[hx.token];
      parts.push(`${t.icons[hx.terrain]}${hx.token} (${PIPS[hx.token]} pips${blocked ? `, blocked by the ${t.names.robber}` : ''})`);
    }
    if (!pips) continue;
    const port = v.port ? ` · port ${v.port === 'generic' ? `${s.config.genericPortRate}:1` : `${s.config.specificPortRate}:1 ${t.icons[v.port]}`}` : '';
    out.set(v.id, {
      pips,
      tip: `${pips} pips = ${(pips / 36).toFixed(2)} cards per roll for a ${t.names.settlement.toLowerCase()} (double for a ${t.names.city.toLowerCase()}). ${parts.join(', ')}${port}`,
    });
  }
  return out;
}

/** Board-wide pips per resource: lower means scarcer. */
export function scarcity(s: GameState): { resource: Resource; pips: number; active: number }[] {
  return RESOURCES.map((r) => {
    let pips = 0;
    let active = 0;
    for (const hx of s.board.hexes) {
      if (hx.terrain !== r || !hx.token) continue;
      pips += PIPS[hx.token];
      if (hx.id !== s.robberHex) active += PIPS[hx.token];
    }
    return { resource: r, pips, active };
  }).sort((a, b) => a.active - b.active);
}

export function insightPanel(s: GameState, t: Theme, rolls: RollRecord[]): HTMLElement {
  const sc = scarcity(s);
  const recent = rolls.slice(-6).reverse();
  const counts: Record<number, number> = {};
  for (let k = 2; k <= 12; k++) counts[k] = 0;
  for (const r of rolls) counts[r.total]++;
  const fmt = (b: Record<Resource, number>) => RESOURCES.filter((r) => b[r]).map((r) => `${b[r]}${t.icons[r]}`).join(' ');
  const totals = emptyBag();
  for (const r of recent) for (const b of Object.values(r.produced)) for (const x of RESOURCES) totals[x] += b[x];
  return h(
    'div',
    { class: 'insight-panel' },
    h('h4', {}, '📊 Board info'),
    h('p', { class: 'muted' }, 'Numbers on open corners: pips a new building there collects (36 = one card every roll). Hover or tap for details.'),
    h('div', { class: 'muted' }, 'Scarcest first (pips on the board, excluding the tile under the ' + t.names.robber + '):'),
    h(
      'div',
      { class: 'scarcity' },
      ...sc.map((x, i) =>
        h(
          'div',
          { class: 'sc-row', 'data-tip': `${t.names.resources[x.resource]}: ${x.active} active pips (${x.pips} total) = ${(x.active / 36).toFixed(2)} cards per roll if every spot were built.` },
          h('span', {}, `${i === 0 ? '⚠️ ' : ''}${t.icons[x.resource]} ${t.names.resources[x.resource]}`),
          h('span', { class: 'sc-bar', style: `--w:${Math.round((x.active / Math.max(...sc.map((y) => y.pips))) * 100)}%` }),
          h('b', {}, String(x.active)),
        ),
      ),
    ),
    h('div', { class: 'muted' }, `Last ${recent.length} rolls${recent.length ? ` · produced in total: ${fmt(totals) || 'nothing'}` : ''}`),
    ...recent.map((r) =>
      h(
        'div',
        { class: 'roll-row' },
        h('b', { class: r.total === 7 ? 'seven' : '' }, String(r.total)),
        h(
          'span',
          {},
          r.total === 7
            ? `${s.players[r.roller].name}: ${t.names.robber} moves`
            : Object.entries(r.produced)
                .map(([p, b]) => `${s.players[+p].name.replace(' (bot)', '')} ${fmt(b)}`)
                .join(' · ') || 'nobody produced',
          r.blocked ? ` · ${r.blocked} blocked` : '',
        ),
      ),
    ),
    rolls.length
      ? barChart(`Dice so far (${rolls.length} rolls)`, Object.keys(counts).map((k) => ({ label: k, actual: counts[+k], expected: (rolls.length * PIPS[+k]) / 36 })))
      : null,
  );
}
