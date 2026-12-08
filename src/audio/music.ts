/**
 * Procedural, original soundtrack generated live with Web Audio: no files, works offline,
 * nothing to license. A style sets scale, chords, tempo and instrument colour; intensity
 * (0 calm .. 2 tense endgame) adds layers as the game heats up.
 */

export interface MusicStyle {
  id: string;
  bpm: number;
  /** Root as a MIDI note number. */
  root: number;
  /** Scale as semitone offsets from the root. */
  scale: number[];
  /** Chord roots as scale-degree indices, one per bar. */
  progression: number[];
  pluckWave: OscillatorType;
  padCutoff: number;
  bell: boolean;
  swing: number;
  label?: string;
  /** Accompaniment: 'arp' (straight arpeggio) or 'fingerpick' (alternating-bass guitar pattern). */
  accompaniment?: 'arp' | 'fingerpick';
  /** Melody voice: plucked string, bell, or a breathy flute. */
  lead?: 'pluck' | 'bell' | 'flute';
  /** Chance of a melody note on a quarter-note slot (0..1). */
  melodyDensity?: number;
  /** Percussion: 'folk' frame drum + shaker, 'soft' only in tense moments, 'none'. */
  drums?: 'folk' | 'soft' | 'none';
  reverbWet?: number;
}

export const MUSIC_STYLES: Record<string, MusicStyle> = {
  // Default: slow, warm and spacious. Fingerpicked guitar, soft string pad, a breathy flute that
  // comes and goes, almost no percussion until the endgame. Original material, written to sit
  // under long thinking turns without getting tiring.
  hearth: {
    id: 'hearth',
    label: 'Hearth (chill, acoustic)',
    bpm: 66,
    root: 55,
    scale: [0, 2, 4, 5, 7, 9, 11],
    progression: [0, 5, 3, 4, 0, 2, 3, 4, 5, 3, 0, 4, 5, 3, 1, 4],
    pluckWave: 'sawtooth',
    padCutoff: 750,
    bell: false,
    swing: 0.06,
    accompaniment: 'fingerpick',
    lead: 'flute',
    melodyDensity: 0.45,
    drums: 'soft',
    reverbWet: 0.5,
  },
  // Warm folk feel: D dorian, plucked strings over a soft pad, frame drum.
  hexmoor: {
    id: 'hexmoor',
    bpm: 92,
    root: 50,
    scale: [0, 2, 3, 5, 7, 9, 10],
    progression: [0, 0, 6, 3, 0, 4, 6, 0],
    pluckWave: 'triangle',
    padCutoff: 1100,
    bell: false,
    swing: 0.12,
    label: 'Tavern (upbeat folk)',
  },
  // Night/ethereal: E lydian, bells and a glassy pad.
  starfall: {
    id: 'starfall',
    bpm: 76,
    root: 52,
    scale: [0, 2, 4, 6, 7, 9, 11],
    progression: [0, 4, 5, 3, 0, 1, 4, 0],
    pluckWave: 'sine',
    padCutoff: 1800,
    bell: true,
    swing: 0,
    label: 'Starfall (ethereal)',
  },
};

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface DiceMaterial {
  click: number;
  clickDur: number;
  clickFreq: number;
  /** [frequency ratio, amplitude, decay seconds] resonances of the die/table. */
  modes: (readonly [number, number, number])[];
  thud?: number;
}

export interface DiceSound {
  label: string;
  dice: number;
  /** Seconds from the start until the first landing (lines up with the tumble animation). */
  land: number;
  pitch: number;
  bounces: number;
  gap: number;
  gapDecay: number;
  ampDecay: number;
  material: DiceMaterial;
  shake?: { count: number; spacing: number; freq: number; amp: number };
  slam?: number;
  rim?: boolean;
  whoosh?: number;
  chime?: number;
  rollDur?: number;
  rollAmp?: number;
  rollFreq?: number;
}

const WOOD: DiceMaterial = { click: 0.5, clickDur: 0.012, clickFreq: 3500, modes: [[1, 0.55, 0.05], [1.73, 0.3, 0.035], [0.22, 0.6, 0.07]] };

export const DICE_SOUNDS: Record<string, DiceSound> = {
  wood: { label: '1 · Wooden table', dice: 2, land: 0.42, pitch: 900, bounces: 6, gap: 0.13, gapDecay: 0.62, ampDecay: 0.55, material: WOOD, shake: { count: 7, spacing: 0.034, freq: 2600, amp: 0.12 }, rollDur: 0.18, rollAmp: 0.05, rollFreq: 1400 },
  felt: { label: '2 · Felt mat (soft)', dice: 2, land: 0.4, pitch: 520, bounces: 3, gap: 0.1, gapDecay: 0.5, ampDecay: 0.4, material: { click: 0.12, clickDur: 0.01, clickFreq: 1800, modes: [[1, 0.25, 0.03], [0.3, 0.5, 0.06]], thud: 0.35 }, shake: { count: 6, spacing: 0.04, freq: 1800, amp: 0.08 }, rollDur: 0.12, rollAmp: 0.03, rollFreq: 700 },
  cup: { label: '3 · Dice cup shake & slam', dice: 2, land: 0.75, pitch: 950, bounces: 4, gap: 0.09, gapDecay: 0.6, ampDecay: 0.5, material: WOOD, shake: { count: 18, spacing: 0.032, freq: 2000, amp: 0.16 }, slam: 0.7, rollDur: 0.14, rollAmp: 0.04, rollFreq: 1300 },
  stone: { label: '4 · Stone table (clacky)', dice: 2, land: 0.4, pitch: 1500, bounces: 6, gap: 0.12, gapDecay: 0.6, ampDecay: 0.55, material: { click: 0.7, clickDur: 0.008, clickFreq: 5000, modes: [[1, 0.45, 0.06], [2.3, 0.25, 0.05], [3.9, 0.12, 0.04]] }, shake: { count: 7, spacing: 0.033, freq: 3200, amp: 0.12 }, rollDur: 0.2, rollAmp: 0.05, rollFreq: 2600 },
  glass: { label: '5 · Glass tabletop (ringing)', dice: 2, land: 0.4, pitch: 2300, bounces: 5, gap: 0.12, gapDecay: 0.62, ampDecay: 0.55, material: { click: 0.4, clickDur: 0.006, clickFreq: 6000, modes: [[1, 0.35, 0.35], [2.76, 0.18, 0.25], [5.4, 0.08, 0.15]] } , shake: { count: 6, spacing: 0.035, freq: 3800, amp: 0.1 } },
  bone: { label: '6 · Bone dice from the hand', dice: 2, land: 0.22, pitch: 1200, bounces: 4, gap: 0.09, gapDecay: 0.55, ampDecay: 0.45, material: { click: 0.6, clickDur: 0.007, clickFreq: 4200, modes: [[1, 0.3, 0.025], [1.9, 0.15, 0.02]] }, shake: { count: 3, spacing: 0.05, freq: 3000, amp: 0.1 } },
  metal: { label: '7 · Heavy metal dice', dice: 2, land: 0.42, pitch: 640, bounces: 5, gap: 0.14, gapDecay: 0.6, ampDecay: 0.55, material: { click: 0.35, clickDur: 0.01, clickFreq: 3000, modes: [[1, 0.4, 0.4], [2.4, 0.2, 0.3], [4.1, 0.1, 0.2]], thud: 0.4 }, shake: { count: 7, spacing: 0.04, freq: 2400, amp: 0.13 }, rollDur: 0.22, rollAmp: 0.05, rollFreq: 1600 },
  tray: { label: '8 · Wooden tray with rim', dice: 2, land: 0.4, pitch: 800, bounces: 6, gap: 0.12, gapDecay: 0.64, ampDecay: 0.58, material: { ...WOOD, thud: 0.3 }, rim: true, shake: { count: 7, spacing: 0.034, freq: 2400, amp: 0.12 }, rollDur: 0.35, rollAmp: 0.07, rollFreq: 600 },
  snap: { label: '9 · Quick snap (minimal)', dice: 2, land: 0.05, pitch: 1100, bounces: 2, gap: 0.07, gapDecay: 0.5, ampDecay: 0.4, material: WOOD },
  arcane: { label: '10 · Arcane (whoosh + chime)', dice: 2, land: 0.45, pitch: 1000, bounces: 3, gap: 0.12, gapDecay: 0.6, ampDecay: 0.5, material: { click: 0.25, clickDur: 0.01, clickFreq: 4000, modes: [[1, 0.3, 0.12], [2.01, 0.15, 0.1]] }, whoosh: 0.25, chime: 0.12 },
};

export class MusicEngine {
  private master: GainNode;
  private musicBus: GainNode;
  private sfxBus: GainNode;
  private reverb: ConvolverNode;
  private noise: AudioBuffer;
  private timer: number | null = null;
  private nextTime = 0;
  private step = 0;
  private melodyDeg = 7;
  private rand = seeded(1);
  intensity = 1;
  style: MusicStyle = MUSIC_STYLES.hearth;
  private wet!: GainNode;

  constructor(readonly ctx: BaseAudioContext, destination: AudioNode = ctx.destination) {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    this.master = ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(comp).connect(destination);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.7;
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.55;
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulse(2.6);
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    this.wet = wet;
    this.reverb.connect(wet).connect(this.master);
    this.musicBus.connect(this.master);
    this.musicBus.connect(this.reverb);
    this.sfxBus.connect(this.master);
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  private impulse(seconds: number): AudioBuffer {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const ch = buf.getChannelData(c);
      for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    return buf;
  }

  setStyle(id: string) {
    this.style = MUSIC_STYLES[id] ?? MUSIC_STYLES.hearth;
    this.rand = seeded(id.length * 7919);
    this.wet.gain.value = this.style.reverbWet ?? 0.35;
  }

  setMusicVolume(v: number) {
    this.musicBus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.3);
  }

  get playing() {
    return this.timer !== null;
  }

  start() {
    if (this.timer !== null) return;
    this.nextTime = this.ctx.currentTime + 0.1;
    this.step = 0;
    this.timer = setInterval(() => this.scheduleAhead(this.ctx.currentTime + 0.2), 50) as unknown as number;
  }

  stop() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  /** Schedules every 16th-note step up to `until`. Public so offline rendering can drive it. */
  scheduleAhead(until: number) {
    const sixteenth = 60 / this.style.bpm / 4;
    while (this.nextTime < until) {
      const swing = this.step % 2 === 1 ? this.style.swing * sixteenth : 0;
      this.playStep(this.step, this.nextTime + swing);
      this.nextTime += sixteenth;
      this.step++;
    }
  }

  private degreeToMidi(deg: number, octave = 0): number {
    const sc = this.style.scale;
    const o = Math.floor(deg / sc.length);
    const idx = ((deg % sc.length) + sc.length) % sc.length;
    return this.style.root + sc[idx] + 12 * (o + octave);
  }

  private playStep(step: number, t: number) {
    const st = this.style;
    const barLen = 16;
    const bar = Math.floor(step / barLen) % st.progression.length;
    const pos = step % barLen;
    const chordRoot = st.progression[bar];
    const chord = [chordRoot, chordRoot + 2, chordRoot + 4];
    const beat = 60 / st.bpm;

    if (pos === 0) {
      // Pad: chord tones across the whole bar.
      for (const d of chord) this.pad(midiHz(this.degreeToMidi(d, 0)), t, beat * 4);
      this.bass(midiHz(this.degreeToMidi(chordRoot, -1)), t, beat * 2);
    }
    if (pos === 8) this.bass(midiHz(this.degreeToMidi(chordRoot + (this.rand() < 0.5 ? 4 : 0), -1)), t, beat * 2);

    if (st.accompaniment === 'fingerpick') {
      // Alternating bass on beats, upper chord tones on the off-8ths; thinner when calm.
      if (pos % 2 === 0) {
        const eighth = pos / 2;
        let midi: number;
        if (eighth % 2 === 0) midi = this.degreeToMidi(eighth % 4 === 0 ? chordRoot : chordRoot + 4, -1);
        else midi = this.degreeToMidi([chord[1], chord[2], chord[0] + 7][(eighth >> 1) % 3], 0);
        if (this.intensity >= 1 || eighth % 2 === 0) this.guitar(midiHz(midi), t, eighth % 2 === 0 ? 0.11 : 0.07);
      }
    } else if (pos % 2 === 0 && (this.intensity >= 1 || pos % 4 === 0)) {
      // Arpeggiated plucks on 8ths.
      const d = chord[(pos / 2) % 3] + (pos >= 8 ? 7 : 0);
      this.pluck(midiHz(this.degreeToMidi(d, 1)), t, 0.09);
    }

    // Melody: a random walk that lands on chord tones on strong beats, with phrases and rests.
    const flute = st.lead === 'flute';
    const density = st.melodyDensity ?? 0.75;
    // Flute phrases breathe: play two bars, rest two bars.
    const phraseRest = flute ? bar % 4 >= 2 : bar % 4 === 3 && pos >= 8;
    const slot = flute ? pos % 4 === 0 : pos % 4 === 0 || (pos % 2 === 0 && this.rand() < 0.35);
    if (!phraseRest && slot && this.rand() < density) {
      if (pos % 4 === 0) {
        const targets = chord.map((c) => c + 7);
        this.melodyDeg = targets.reduce((a, b) => (Math.abs(b - this.melodyDeg) < Math.abs(a - this.melodyDeg) ? b : a));
      } else this.melodyDeg += this.rand() < 0.5 ? -1 : 1;
      this.melodyDeg = Math.max(5, Math.min(13, this.melodyDeg));
      const f = midiHz(this.degreeToMidi(this.melodyDeg, 1));
      if (flute) this.flute(f, t, beat * (this.rand() < 0.4 ? 2 : 1), 0.05);
      else if (st.bell) this.bellTone(f, t, 0.08);
      else this.pluck(f, t, 0.12, 0.6);
    }

    if ((st.drums ?? 'folk') === 'none') return;
    if (st.drums === 'soft') {
      // Only a heartbeat-like low drum and a light shaker once the game gets tense.
      if (this.intensity >= 2) {
        if (pos === 0 || pos === 8) this.drum(t, 0.28, 70);
        if (pos % 4 === 2) this.shaker(t, 0.025);
      }
      return;
    }
    // Percussion: frame drum always, shaker from intensity 1, extra drive at 2.
    if (pos === 0 || pos === 10) this.drum(t, 0.5);
    if (pos === 4 || pos === 12) this.drum(t, 0.18, 160);
    if (this.intensity >= 1 && pos % 2 === 1) this.shaker(t, 0.05);
    if (this.intensity >= 2 && (pos === 6 || pos === 14)) this.drum(t, 0.35, 110);
  }

  // ------------------------------------------------------------ instruments

  private env(g: GainNode, t: number, a: number, peak: number, dur: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  private pad(f: number, t: number, dur: number) {
    const g = this.ctx.createGain();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = this.style.padCutoff;
    const padPeak = this.style.accompaniment === 'fingerpick' ? 0.022 : 0.035;
    for (const det of [-6, 6]) {
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      o.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.1);
    }
    lp.connect(g).connect(this.musicBus);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(padPeak, t + dur * 0.45);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  private bass(f: number, t: number, dur: number) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = f;
    o.connect(g).connect(this.musicBus);
    this.env(g, t, 0.02, 0.22, dur);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private pluck(f: number, t: number, peak: number, dur = 0.45) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(f * 6, t);
    lp.frequency.exponentialRampToValueAtTime(f * 1.2, t + dur);
    o.type = this.style.pluckWave;
    o.frequency.value = f;
    o.connect(lp).connect(g).connect(this.musicBus);
    this.env(g, t, 0.005, peak, dur);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** Nylon-ish guitar: bright filtered saw with a fast decay and a falling filter. */
  private guitar(f: number, t: number, peak: number) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(Math.min(5000, f * 8), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(200, f * 1.5), t + 0.6);
    o.type = 'sawtooth';
    o.frequency.value = f;
    o.connect(lp).connect(g).connect(this.musicBus);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(peak * 0.3, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
    o.start(t);
    o.stop(t + 1.5);
  }

  /** Breathy flute: sine + a touch of triangle, slow attack, delayed vibrato, a puff of noise. */
  private flute(f: number, t: number, dur: number, peak: number) {
    const g = this.ctx.createGain();
    const vib = this.ctx.createOscillator();
    const vibGain = this.ctx.createGain();
    vib.frequency.value = 5;
    vibGain.gain.setValueAtTime(0, t);
    vibGain.gain.linearRampToValueAtTime(f * 0.006, t + Math.min(0.5, dur * 0.6));
    vib.connect(vibGain);
    for (const [type, amp] of [['sine', 1], ['triangle', 0.25]] as const) {
      const o = this.ctx.createOscillator();
      const og = this.ctx.createGain();
      o.type = type;
      o.frequency.value = f;
      vibGain.connect(o.frequency);
      og.gain.value = amp;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(t + dur + 0.3);
    }
    vib.start(t);
    vib.stop(t + dur + 0.3);
    g.connect(this.musicBus);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.12);
    g.gain.setValueAtTime(peak, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.25);
    this.noiseBurst(t, peak * 0.25, 0.12, 'bandpass', f * 2, this.musicBus);
  }

  private bellTone(f: number, t: number, peak: number) {
    for (const [ratio, amp] of [[1, 1], [2.76, 0.4], [5.4, 0.2]] as const) {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f * ratio;
      o.connect(g).connect(this.musicBus);
      this.env(g, t, 0.004, peak * amp, 1.6 / ratio + 0.3);
      o.start(t);
      o.stop(t + 2);
    }
  }

  private drum(t: number, peak: number, freq = 90) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq * 1.8, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.08);
    o.connect(g).connect(this.musicBus);
    this.env(g, t, 0.003, peak, 0.35);
    o.start(t);
    o.stop(t + 0.4);
  }

  private noiseBurst(t: number, peak: number, dur: number, type: BiquadFilterType, freq: number, bus: GainNode, sweepTo?: number) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const g = this.ctx.createGain();
    src.connect(f).connect(g).connect(bus);
    this.env(g, t, 0.002, peak, dur);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  private shaker(t: number, peak: number) {
    this.noiseBurst(t, peak, 0.06, 'highpass', 6000, this.musicBus);
  }

  // ------------------------------------------------------------------ SFX

  private tone(t: number, f: number, amp: number, dur: number, type: OscillatorType = 'sine', bend = 0.92) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * bend, t + dur);
    o.connect(g).connect(this.sfxBus);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private impact(t: number, amp: number, pitch: number, m: DiceMaterial) {
    this.noiseBurst(t, m.click * amp, m.clickDur, 'highpass', m.clickFreq, this.sfxBus);
    for (const [ratio, a, dur] of m.modes) this.tone(t, pitch * ratio, a * amp, dur);
    if (m.thud) this.tone(t, 140, m.thud * amp, 0.08, 'sine', 0.7);
  }

  diceStyle = 'wood';

  diceRoll(t: number, id = this.diceStyle) {
    const v = DICE_SOUNDS[id] ?? DICE_SOUNDS.wood;
    const rnd = Math.random;
    if (v.shake) {
      for (let i = 0; i < v.shake.count; i++) {
        const ti = t + i * v.shake.spacing + rnd() * v.shake.spacing * 0.4;
        this.noiseBurst(ti, v.shake.amp * (0.6 + rnd() * 0.4), 0.02, 'bandpass', v.shake.freq * (0.8 + rnd() * 0.4), this.sfxBus);
      }
    }
    if (v.whoosh) this.noiseBurst(t + v.land - 0.35, v.whoosh, 0.4, 'bandpass', 500, this.sfxBus, 5000);
    if (v.slam) {
      this.tone(t + v.land - 0.08, 90, v.slam, 0.18, 'sine', 0.6);
      this.noiseBurst(t + v.land - 0.08, v.slam * 0.4, 0.06, 'lowpass', 900, this.sfxBus);
    }
    let last = t + v.land;
    for (let d = 0; d < v.dice; d++) {
      const pitch = v.pitch * (0.85 + rnd() * 0.3) * (1 + d * 0.12);
      let ti = t + v.land + d * (0.02 + rnd() * 0.04);
      let gap = v.gap * (0.9 + rnd() * 0.2);
      let amp = 1;
      for (let b = 0; b < v.bounces; b++) {
        this.impact(ti, amp, pitch * (1 + (rnd() - 0.5) * 0.06), v.material);
        if (v.rim && b === 1) this.tone(ti + gap * 0.5, 210, 0.35 * amp, 0.09, 'triangle', 0.8);
        ti += gap;
        gap *= v.gapDecay;
        amp *= v.ampDecay;
      }
      if (v.rollDur) this.noiseBurst(ti, v.rollAmp ?? 0.05, v.rollDur, "bandpass", v.rollFreq ?? 1200, this.sfxBus, (v.rollFreq ?? 1200) * 0.5);
      last = Math.max(last, ti);
    }
    if (v.chime) [0, 7, 12].forEach((iv, i) => this.tone(last + 0.02 + i * 0.07, midiHz(84 + iv), v.chime! * (1 - i * 0.2), 1.2, 'sine', 1));
  }

  previewDice(id: string) {
    this.diceRoll(this.ctx.currentTime + 0.02, id);
  }

  sfx(kind: 'roll' | 'build' | 'steal' | 'win') {
    const t = this.ctx.currentTime + 0.01;
    if (kind === 'roll') {
      this.diceRoll(t);
    } else if (kind === 'build') {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.frequency.setValueAtTime(240, t);
      o.frequency.exponentialRampToValueAtTime(120, t + 0.12);
      o.connect(g).connect(this.sfxBus);
      this.env(g, t, 0.002, 0.5, 0.18);
      o.start(t);
      o.stop(t + 0.2);
      this.noiseBurst(t, 0.15, 0.05, 'bandpass', 900, this.sfxBus);
    } else if (kind === 'steal') {
      this.noiseBurst(t, 0.3, 0.35, 'bandpass', 600, this.sfxBus, 4000);
    } else {
      const base = this.degreeToMidi(7, 0);
      [0, 4, 7, 12].forEach((iv, i) => {
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'triangle';
        o.frequency.value = midiHz(base + iv);
        o.connect(g).connect(this.sfxBus);
        this.env(g, t + i * 0.14, 0.01, 0.3, 0.9);
        o.start(t + i * 0.14);
        o.stop(t + i * 0.14 + 1);
      });
    }
  }
}
