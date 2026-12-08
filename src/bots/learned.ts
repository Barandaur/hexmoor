import { HardBot } from './hard';
import { learnedEvaluator, type ValueModelWeights } from './model';
import weights from './weights/learned.json';
import type { Bot } from './types';

export class LearnedBot extends HardBot {
  override id = 'learned';
  override label = 'Learned';
  constructor(w: ValueModelWeights = weights as ValueModelWeights) {
    super(learnedEvaluator(w));
  }
}

export const BOT_KINDS: [string, string][] = [
  ['hard', 'Hard (hand-tuned)'],
  ['learned', 'Learned (trained by self-play)'],
];

export function makeBot(kind: string | undefined): Bot {
  return kind === 'learned' ? new LearnedBot() : new HardBot();
}
