import type { RulesConfig } from './config';
import { applyAction, createGame, type PlayerSpec } from './game';
import type { Action, GameEvent, GameState } from './types';

/** A complete, replayable game: the seed, rules and players plus every action taken. */
export interface GameRecord {
  version: 1;
  id: string;
  startedAt: string;
  seed: number;
  rules: RulesConfig;
  players: PlayerSpec[];
  actions: Action[];
}

export interface ReplayStep {
  index: number; // action index; -1 for the initial state
  action: Action | null;
  events: GameEvent[];
  before: GameState;
  after: GameState;
}

export function newRecord(seed: number, players: PlayerSpec[], rules: RulesConfig): GameRecord {
  return {
    version: 1,
    id: `${Date.now().toString(36)}-${seed.toString(36)}`,
    startedAt: new Date().toISOString(),
    seed,
    rules,
    players,
    actions: [],
  };
}

/** Re-runs a record from its seed. Deterministic: the same record always yields the same states. */
export function replay(rec: GameRecord, upTo = rec.actions.length): ReplayStep[] {
  let s = createGame(rec.seed, rec.players, rec.rules);
  const steps: ReplayStep[] = [];
  for (let i = 0; i < Math.min(upTo, rec.actions.length); i++) {
    const before = s;
    const r = applyAction(s, rec.actions[i]);
    s = r.state;
    steps.push({ index: i, action: rec.actions[i], events: r.events, before, after: s });
  }
  return steps;
}

export function finalState(rec: GameRecord): GameState {
  let s = createGame(rec.seed, rec.players, rec.rules);
  for (const a of rec.actions) s = applyAction(s, a).state;
  return s;
}

/**
 * Replays as far as the record stays legal under the current rules engine. Saved games from an older
 * build can contain actions the engine no longer accepts; those and everything after them are dropped.
 */
export function replayValidPrefix(rec: GameRecord): { steps: ReplayStep[]; dropped: number } {
  let s = createGame(rec.seed, rec.players, rec.rules);
  const steps: ReplayStep[] = [];
  for (let i = 0; i < rec.actions.length; i++) {
    try {
      const r = applyAction(s, rec.actions[i]);
      steps.push({ index: i, action: rec.actions[i], events: r.events, before: s, after: r.state });
      s = r.state;
    } catch {
      return { steps, dropped: rec.actions.length - i };
    }
  }
  return { steps, dropped: 0 };
}
