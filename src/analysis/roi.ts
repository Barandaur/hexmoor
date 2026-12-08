import { PIPS } from '../engine/rng';
import type { ReplayStep } from '../engine/record';
import { RESOURCES, type PlayerId, type Resource, bagTotal } from '../engine/types';

export interface BuildingRoi {
  player: PlayerId;
  vertex: number;
  kind: 'settlement' | 'city';
  setup: boolean;
  builtAtTurn: number;
  builtAtRoll: number;
  cost: number;
  produced: number;
  producedBy: Record<Resource, number>;
  /** Expected production over the same rolls, to separate placement quality from luck. */
  expected: number;
  /** Rolls until the building had produced as many cards as it cost (null = never). */
  paybackRolls: number | null;
  rollsActive: number;
}

/**
 * Return on investment per settlement and city: what it cost, what it produced, and how quickly it paid back.
 * A city's ROI counts only the extra production from the upgrade.
 */
export function buildingRoi(steps: ReplayStep[]): BuildingRoi[] {
  const out: BuildingRoi[] = [];
  const open = new Map<string, BuildingRoi>();
  let rolls = 0;
  for (const st of steps) {
    if (st.action?.type === 'roll') {
      rolls++;
      for (const ev of st.events) {
        if (ev.type !== 'produced') continue;
        const city = open.get(`city:${ev.vertex}`);
        const settle = open.get(`settlement:${ev.vertex}`);
        if (city) {
          city.produced += ev.amount / 2;
          city.producedBy[ev.resource] += ev.amount / 2;
          if (settle) {
            settle.produced += ev.amount / 2;
            settle.producedBy[ev.resource] += ev.amount / 2;
          }
        } else if (settle) {
          settle.produced += ev.amount;
          settle.producedBy[ev.resource] += ev.amount;
        }
      }
      // Expected production for open buildings this roll, and payback tracking.
      for (const b of open.values()) {
        b.rollsActive++;
        const s = st.before;
        if (s.buildings[b.vertex]) {
          for (const hid of s.board.vertices[b.vertex].hexes) {
            const h = s.board.hexes[hid];
            if (!h.token || h.terrain === 'desert' || hid === s.robberHex) continue;
            b.expected += (PIPS[h.token] / 36) * s.config.yieldPerTile[h.terrain];
          }
        }
        if (b.paybackRolls === null && b.cost > 0 && b.produced >= b.cost) b.paybackRolls = b.rollsActive;
      }
    }
    for (const ev of st.events) {
      if (ev.type !== 'built' || ev.kind === 'road') continue;
      const s = st.before;
      const setup = st.action?.type === 'placeSetupSettlement';
      const cost = setup ? 0 : bagTotal(ev.kind === 'city' ? s.config.costs.city : s.config.costs.settlement);
      const rec: BuildingRoi = {
        player: ev.player,
        vertex: ev.at,
        kind: ev.kind,
        setup,
        builtAtTurn: s.turn,
        builtAtRoll: rolls,
        cost,
        produced: 0,
        producedBy: Object.fromEntries(RESOURCES.map((r) => [r, 0])) as Record<Resource, number>,
        expected: 0,
        paybackRolls: null,
        rollsActive: 0,
      };
      open.set(`${ev.kind}:${ev.at}`, rec);
      out.push(rec);
    }
    // Starting resources from the second setup settlement count toward that settlement.
    if (st.action?.type === 'placeSetupSettlement') {
      const rec = open.get(`settlement:${st.action.vertex}`)!;
      for (const ev of st.events) if (ev.type === 'produced') {
        rec.produced += ev.amount;
        rec.producedBy[ev.resource] += ev.amount;
      }
    }
  }
  return out;
}
