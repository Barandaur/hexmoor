import { DEFAULT_EVAL_PARAMS, evaluate, type EvalParams } from './eval';
import { HardBot, type Margins } from './hard';
import type { PlanOptions } from './plan';
import { evolvedModel, learnedEvaluator } from './model';
import evolved from './weights/evolved.json';
import { rawEnsemble, type RawNet } from './raw';
import rawNet from './weights/raw.json';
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
  ['raw', '#1 Self-taught (strongest; raw board plus measured facts, no hand-tuning)'],
  ['learned', '#2 Learned (trained by self-play)'],
  ['evolved', '#3 Evolved (from scratch, no hand-tuning)'],
  ['hard', '#4 Hard (hand-tuned)'],
];

export class RawBot extends HardBot {
  override id = 'raw';
  override label = 'Self-taught';
  constructor(net: RawNet | RawNet[] = rawNet as RawNet, plan?: PlanOptions, m?: Margins) {
    const nets = Array.isArray(net) ? net : [net];
    super(rawEnsemble(nets), undefined, !!nets[0].nf, plan, m);
  }
}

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
  if (kind === 'raw') return new RawBot();
  return new HardBot();
}
