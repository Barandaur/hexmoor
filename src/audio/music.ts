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
}

export const MUSIC_STYLES: Record<string, MusicStyle> = {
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
  style: MusicStyle = MUSIC_STYLES.hexmoor;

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
    this.style = MUSIC_STYLES[id] ?? MUSIC_STYLES.hexmoor;
    this.rand = seeded(id.length * 7919);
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

    // Arpeggiated plucks on 8ths.
    if (pos % 2 === 0 && (this.intensity >= 1 || pos % 4 === 0)) {
      const d = chord[(pos / 2) % 3] + (pos >= 8 ? 7 : 0);
      this.pluck(midiHz(this.degreeToMidi(d, 1)), t, 0.09);
    }

    // Melody: a random walk that lands on chord tones on strong beats, with phrases and rests.
    const phraseRest = bar % 4 === 3 && pos >= 8;
    if (!phraseRest && (pos % 4 === 0 || (pos % 2 === 0 && this.rand() < 0.35)) && this.rand() < 0.75) {
      if (pos % 4 === 0) {
        const targets = chord.map((c) => c + 7);
        this.melodyDeg = targets.reduce((a, b) => (Math.abs(b - this.melodyDeg) < Math.abs(a - this.melodyDeg) ? b : a));
      } else this.melodyDeg += this.rand() < 0.5 ? -1 : 1;
      this.melodyDeg = Math.max(5, Math.min(13, this.melodyDeg));
      const f = midiHz(this.degreeToMidi(this.melodyDeg, 1));
      if (st.bell) this.bellTone(f, t, 0.08);
      else this.pluck(f, t, 0.12, 0.6);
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
    g.gain.exponentialRampToValueAtTime(0.035, t + dur * 0.35);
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

  sfx(kind: 'roll' | 'build' | 'steal' | 'win') {
    const t = this.ctx.currentTime + 0.01;
    if (kind === 'roll') {
      for (let i = 0; i < 6; i++) this.noiseBurst(t + i * 0.055 + Math.random() * 0.02, 0.35, 0.04, 'bandpass', 2500 + Math.random() * 1500, this.sfxBus);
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
