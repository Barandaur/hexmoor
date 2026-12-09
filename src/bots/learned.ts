import { DEFAULT_EVAL_PARAMS, evaluate, type EvalParams } from './eval';
import { HardBot } from './hard';
import { evolvedModel, learnedEvaluator } from './model';
import evolved from './weights/evolved.json';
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
  ['evolved', 'Evolved (from scratch, no hand-tuning)'],
];

export class EvolvedBot extends HardBot {
  override id = 'evolved';
  override label = 'Evolved';
  constructor(w: number[] | { nHidden: number; v: number[] } = evolved as number[] | { nHidden: number; v: number[] }) {
    super(learnedEvaluator(evolvedModel(w)));
  }
}

export function makeBot(kind: string | undefined): Bot {
  if (kind === 'learned') return new LearnedBot();
  if (kind === 'evolved') return new EvolvedBot();
  return new HardBot();
}
