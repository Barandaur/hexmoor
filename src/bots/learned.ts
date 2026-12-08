import { DEFAULT_EVAL_PARAMS, evaluate, type EvalParams } from './eval';
import { HardBot } from './hard';
import tuned from './weights/tuned-params.json';
import type { Bot } from './types';

export class LearnedBot extends HardBot {
  override id = 'learned';
  override label = 'Learned';
  constructor(params: EvalParams = { ...DEFAULT_EVAL_PARAMS, ...tuned }) {
    super(evaluate, params);
  }
}

export const BOT_KINDS: [string, string][] = [
  ['hard', 'Hard (hand-tuned)'],
  ['learned', 'Learned (trained by self-play)'],
];

export function makeBot(kind: string | undefined): Bot {
  return kind === 'learned' ? new LearnedBot() : new HardBot();
}
