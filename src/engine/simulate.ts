import type { Bot } from '../bots/types';
import type { RulesConfig } from './config';
import { STANDARD_RULES } from './config';
import { actor, applyAction, createGame, type PlayerSpec } from './game';
import { newRecord, type GameRecord } from './record';
import type { GameState } from './types';

/** Plays a whole game between bots. Used by tests and for bot tuning. */
export function simulate(
  seed: number,
  bots: Bot[],
  rules: RulesConfig = STANDARD_RULES,
  maxActions = 5000,
): { record: GameRecord; state: GameState } {
  const specs: PlayerSpec[] = bots.map((b, i) => ({ name: `${b.label} ${i + 1}`, isBot: true }));
  const record = newRecord(seed, specs, rules);
  let s = createGame(seed, specs, rules);
  for (let i = 0; i < maxActions && s.phase !== 'gameOver'; i++) {
    const p = actor(s);
    const a = bots[p].chooseAction(s, p);
    s = applyAction(s, a).state;
    record.actions.push(a);
  }
  return { record, state: s };
}
