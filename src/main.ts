import { registerSW } from 'virtual:pwa-register';
import { BOT_KINDS, BOT_LEVEL, makeBot } from './bots/learned';
import type { Bot } from './bots/types';
import { DICE_SOUNDS, MUSIC_STYLES, MusicEngine } from './audio/music';
import { PlaylistPlayer } from './audio/player';
import { RECORDED_TRACKS } from './audio/tracks';
import { addOwnTrack, listOwnTracks, removeOwnTrack, type OwnTrack } from './store/ownMusic';
import { PLAYER_COUNTS, RULE_PRESETS, rulesForPlayers } from './engine/config';
import { finalState, newRecord, type GameRecord } from './engine/record';
import { clearHistory, loadHistory, loadInProgress, loadRecord, saveInProgress } from './store/history';
import { THEMES, type Theme } from './themes/theme';
import { barChart } from './ui/charts';
import { clear, h } from './ui/dom';
import { GameScreen } from './ui/game';
import { installTooltips } from './ui/help';
import { Link, type Message } from './ui/online';
import { download, PostGameScreen } from './ui/postgame';
import './ui/styles.css';

registerSW({ immediate: true });
installTooltips();

const root = document.getElementById('app')!;
const HUMAN = 0;
const SETTINGS_KEY = 'hexmoor.settings.v1';

interface Settings {
  name: string;
  themeId: string;
  rulesId: string;
  botDelay: number;
  music: boolean;
  sfx: boolean;
  /** '' = the theme's own style. */
  musicStyle: string;
  diceSound: string;
  musicVolume: number;
  opponents: string;
  watchMix: string;
  color: string;
  players: number;
  /** Seats played by people passing this device; bots fill the rest. */
  humans: number;
  otherNames: string[];
  handover: number;
  advanced: boolean;
}
const settings: Settings = {
  name: 'You',
  themeId: THEMES[0].id,
  rulesId: RULE_PRESETS[0].id,
  botDelay: 450,
  music: true,
  sfx: true,
  musicStyle: '',
  musicVolume: 0.6,
  diceSound: 'felt',
  opponents: 'hard',
  watchMix: 'mixed',
  color: '',
  players: 4,
  humans: 1,
  otherNames: [],
  handover: 3,
  advanced: false,
  ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>),
};
if (settings.musicStyle && !settings.musicStyle.includes(':')) settings.musicStyle = '';
if (!(settings.diceSound in DICE_SOUNDS) || !localStorage.getItem('hexmoor.dicePicked')) settings.diceSound = 'felt';
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
const theme = (): Theme => THEMES.find((t) => t.id === settings.themeId) ?? THEMES[0];
const COLOR_NAMES = ['Red', 'Blue', 'White', 'Orange', 'Purple', 'Green'];
function gameTheme(rec: GameRecord): Theme {
  const t = theme();
  if (!rec.players.some((p) => p.color)) return t;
  return { ...t, colors: { ...t.colors, players: rec.players.map((p, i) => p.color ?? t.colors.players[i]) } };
}
function seatColors(n: number): string[] {
  const palette = theme().colors.players;
  const mine = palette.includes(settings.color) ? settings.color : palette[0];
  return [mine, ...palette.filter((c) => c !== mine)].slice(0, n);
}

function applyTheme(t: Theme) {
  const st = document.documentElement.style;
  st.setProperty('--bg', t.colors.background);
  st.setProperty('--panel', t.colors.panel);
  st.setProperty('--text', t.colors.text);
  st.setProperty('--accent', t.colors.accent);
  st.setProperty('--font', t.fontFamily);
  document.title = t.title;
}

// Audio: theme packs give a music loop URL or a procedural style; the engine also synthesizes SFX.
// Browsers only allow audio after a user gesture, so the engine is created lazily on the first click.
let engine: MusicEngine | null = null;
const playlist = new PlaylistPlayer();
queueMicrotask(() => (playlist.volume = settings.musicVolume));
let ownUrls: string[] = [];
let music: HTMLAudioElement | null = null;
let gestureSeen = false;
function ensureEngine(): MusicEngine | null {
  if (!gestureSeen) return null;
  if (!engine) {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    engine = new MusicEngine(new Ctx());
    engine.setMusicVolume((0.7 * settings.musicVolume) / 0.6);
  }
  engine.diceStyle = settings.diceSound;
  if (engine.ctx instanceof AudioContext && engine.ctx.state === 'suspended') void engine.ctx.resume();
  return engine;
}
const audio = {
  sfx(k: 'roll' | 'build' | 'steal' | 'win') {
    if (!settings.sfx) return;
    const src = theme().sfx?.[k];
    if (src) void new Audio(src).play().catch(() => {});
    else ensureEngine()?.sfx(k);
  },
  setIntensity(n: number) {
    if (engine) engine.intensity = n;
  },
  get musicVolume() {
    return settings.musicVolume;
  },
  setMusicVolume(v: number) {
    settings.musicVolume = v;
    saveSettings();
    playlist.setVolume(v);
    engine?.setMusicVolume((0.7 * v) / 0.6);
    if (music) music.volume = v;
  },
  get musicOn() {
    return settings.music;
  },
  toggleMusic() {
    settings.music = !settings.music;
    saveSettings();
    audio.syncMusic();
  },
  syncMusic() {
    const choice = settings.musicStyle || theme().music || '';
    if (!settings.music || !choice) {
      music?.pause();
      engine?.stop();
      playlist.stop();
      return;
    }
    if (choice.startsWith('procedural:')) {
      music?.pause();
      playlist.stop();
      const e = ensureEngine();
      if (!e) return;
      const style = choice.slice('procedural:'.length);
      if (e.style.id !== style) {
        e.stop();
        e.setStyle(style);
      }
      e.start();
      return;
    }
    engine?.stop();
    if (!gestureSeen) return;
    if (choice.startsWith('recorded:')) {
      const id = choice.slice('recorded:'.length);
      const list = id === 'all' ? RECORDED_TRACKS : RECORDED_TRACKS.filter((t) => t.id === id);
      playlist.play(list.map((t) => t.url), choice);
      return;
    }
    if (choice === 'own:all') {
      void listOwnTracks().then((tracks) => {
        ownUrls.forEach((u) => URL.revokeObjectURL(u));
        ownUrls = tracks.map((t) => URL.createObjectURL(t.blob));
        playlist.play(ownUrls, `own:${tracks.map((t) => t.id).join(',')}`);
      });
      return;
    }
    playlist.stop();
    if (!music || music.src !== choice) {
      music?.pause();
      music = new Audio(choice);
      music.loop = true;
      music.volume = settings.musicVolume;
    }
    void music.play().catch(() => {});
  },
};
document.addEventListener(
  'pointerdown',
  () => {
    if (gestureSeen) return;
    gestureSeen = true;
    audio.syncMusic();
  },
  { capture: true },
);

let screen: { destroy(): void } | null = null;
function show(next: () => { destroy(): void } | null) {
  screen?.destroy();
  clear(root);
  try {
    screen = next();
  } catch (e) {
    console.error(e);
    screen = null;
    clear(root);
    root.append(
      h(
        'div',
        { class: 'home' },
        h('h2', {}, 'Something went wrong'),
        h('pre', { class: 'log full' }, String((e as Error)?.stack ?? e)),
        h('button', { class: 'btn primary big', onclick: () => (saveInProgress(null), home()) }, 'Discard the saved game and go to the menu'),
        h('button', { class: 'btn big', onclick: () => home() }, 'Back to the menu'),
      ),
    );
  }
}

function bots(rec: GameRecord): Record<number, Bot> {
  const out: Record<number, Bot> = {};
  rec.players.forEach((p, i) => {
    if (p.isBot) out[i] = makeBot(p.bot);
  });
  return out;
}

const botLabel = (kind: string) => BOT_LEVEL[kind] ?? BOT_LEVEL.hard;

interface Online {
  role: 'host' | 'guest';
  guests: number[];
}
type SavedRecord = GameRecord & { online?: Online };
type OnlineRecord = GameRecord & { online: Online };

function localSeats(rec: SavedRecord): number[] {
  const o = rec.online;
  return rec.players.flatMap((p, i) => (p.isBot || (o && o.guests.includes(i) !== (o.role === 'guest')) ? [] : [i]));
}

function select(val: string, opts: [string, string][], on: (v: string) => void) {
  const el = h('select', { class: 'inp' }, ...opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l))) as HTMLSelectElement;
  el.addEventListener('change', () => on(el.value));
  return el;
}

function startGame(rec: GameRecord, spectator = rec.players.every((p) => p.isBot)) {
  applyTheme(theme());
  audio.syncMusic();
  const b = bots(rec);
  if (spectator && !b[0]) b[0] = makeBot(rec.players[0]?.bot);
  show(
    () =>
      new GameScreen(root, {
        record: rec,
        theme: gameTheme(rec),
        bots: b,
        humans: spectator ? [] : localSeats(rec),
        handover: settings.handover,
        spectator,
        botDelay: settings.botDelay,
        audio,
        onFinish: (r) => (spectator ? showReport(r, false, finalState(r).winner ?? 0, true) : showReport(r, true)),
        onQuit: home,
      }),
  );
}

function showReport(rec: GameRecord, save: boolean, human = localSeats(rec)[0] ?? HUMAN, pick = rec.players.filter((p) => !p.isBot).length !== 1) {
  show(
    () =>
      new PostGameScreen(root, {
        record: rec,
        theme: gameTheme(rec),
        human,
        save,
        onHome: home,
        onPerspective: pick ? (p) => showReport(rec, save && !loadHistory().some((g) => g.id === rec.id), p, true) : undefined,
      }),
  );
}

function startOnline(rec: OnlineRecord, link: Link) {
  applyTheme(theme());
  audio.syncMusic();
  show(() => {
    let game: GameScreen;
    try {
      game = new GameScreen(root, {
        record: rec,
        theme: gameTheme(rec),
        bots: rec.online.role === 'host' ? bots(rec) : {},
        humans: localSeats(rec),
        handover: settings.handover,
        botDelay: settings.botDelay,
        audio,
        online: { send: (i, a, c) => link.send({ t: 'act', i, a, c }), close: () => link.close() },
        onFinish: (r) => showReport(r, true),
        onQuit: home,
      });
    } catch (e) {
      link.close();
      throw e;
    }
    link.onMessage = (m) => m.t === 'act' && game.receive(m.i, m.a, m.c);
    link.onClose = () => game.disconnected();
    return { destroy: () => (link.close(), game.destroy()) };
  });
}

function onlineRecord(seats: string[], guests: number[], guestName: string): OnlineRecord {
  const rules = rulesForPlayers(RULE_PRESETS.find((r) => r.id === settings.rulesId) ?? RULE_PRESETS[0], seats.length);
  const people = seats.filter((k) => k === 'host' || k === 'guest').length;
  const base = guestName.trim() && guestName.trim() !== 'You' ? guestName.trim().slice(0, 24) : 'Guest';
  const botNames = ['Ada', 'Brann', 'Corin', 'Dessa', 'Eli'];
  const colors = seatColors(seats.length);
  const count = { host: 0, guest: 0, bot: 0 };
  const players = seats.map((k, i) => {
    if (k === 'host') return { name: humanName(count.host++, people), isBot: false, color: colors[i] };
    if (k === 'guest') {
      const g = count.guest++;
      return { name: g ? `${base} ${g + 1}` : base, isBot: false, color: colors[i] };
    }
    return { name: `${botNames[count.bot++]} (${botLabel(k)})`, isBot: true, bot: k, color: colors[i] };
  });
  const rec = newRecord((Math.random() * 2 ** 32) >>> 0, players, rules, Math.floor(Math.random() * players.length));
  return { ...rec, online: { role: 'host', guests } };
}

function guestRecord(m: Extract<Message, { t: 'start' }>): OnlineRecord {
  const players = m.record.players.map((p) => ({ ...p, name: String(p.name).slice(0, 40), color: /^#[0-9a-f]{3,8}$/i.test(String(p.color)) ? p.color : undefined }));
  const guests = m.guests.filter((i) => Number.isInteger(i) && players[i] && !players[i].isBot);
  return { ...m.record, players, online: { role: 'guest', guests } };
}

function copyButton(el: HTMLTextAreaElement) {
  const b = h('button', { class: 'btn sm', type: 'button' }, '📋 Copy');
  b.addEventListener('click', () => {
    el.select();
    void navigator.clipboard?.writeText(el.value).then(() => (b.textContent = '✓ Copied'));
  });
  return b;
}

function hostScreen(resume?: OnlineRecord) {
  show(() => {
    let link: Link | null = null;
    let handed = false;
    let left = false;
    const n = rulesForPlayers(RULE_PRESETS.find((r) => r.id === settings.rulesId) ?? RULE_PRESETS[0], settings.players).playerCount;
    const bot = BOT_KINDS.some(([k]) => k === settings.opponents) ? settings.opponents : 'hard';
    const seats = Array.from({ length: n }, (_, i) => (i === 0 ? 'host' : i === 1 ? 'guest' : bot));
    const status = h('p', { class: 'muted' }, resume ? `Resuming your online game, ${resume.actions.length} moves in.` : `${n} players (change on the menu). Pick who plays each seat.`);
    const offer = h('textarea', { class: 'inp code', readonly: true, rows: 4 }) as HTMLTextAreaElement;
    const answer = h('textarea', { class: 'inp code', rows: 4, placeholder: 'Paste the answer code here' }) as HTMLTextAreaElement;
    const connect = h('button', { class: 'btn primary' }, 'Connect') as HTMLButtonElement;
    const step2 = h('div', { hidden: true }, h('div', { class: 'form' }, h('label', {}, '1. Send this invite code to your guest', offer, copyButton(offer)), h('label', {}, '2. Paste the answer code they send back', answer), connect));
    const seatForm = h('div', { class: 'form' }, ...seats.map((k, i) => h('label', {}, `Seat ${i + 1}`, select(k, [['host', 'Host (this device)'], ['guest', 'Guest (the other device)'], ...BOT_KINDS], (v) => (seats[i] = v)))));
    const create = h('button', { class: 'btn primary big' }, 'Create invite code') as HTMLButtonElement;
    create.addEventListener('click', () => {
      const guests = resume ? resume.online.guests : seats.flatMap((k, i) => (k === 'guest' ? [i] : []));
      if (!resume && (!guests.length || !seats.includes('host'))) return void (status.textContent = 'Pick at least one Host seat and one Guest seat.');
      create.disabled = true;
      seatForm.querySelectorAll('select').forEach((el) => (el.disabled = true));
      status.textContent = 'Preparing the invite code…';
      void Link.host().then(({ link: l, code }) => {
        if (left) return l.close();
        link = l;
        offer.value = code;
        step2.hidden = false;
        status.textContent = 'Send the invite code, then paste the answer code.';
        l.onOpen = () => (status.textContent = 'Connected. Waiting for the guest…');
        l.onClose = () => (status.textContent = 'The connection closed. Go back and create a new invite code.');
        l.onMessage = (m) => {
          if (m.t !== 'hello' || handed) return;
          const rec = resume ?? onlineRecord(seats, guests, String(m.name));
          handed = true;
          saveInProgress(rec);
          const sent: SavedRecord = { ...rec };
          delete sent.online;
          l.send({ t: 'start', record: sent, guests });
          startOnline(rec, l);
        };
      }, (e: Error) => {
        status.textContent = e.message;
        create.disabled = false;
        seatForm.querySelectorAll('select').forEach((el) => (el.disabled = false));
      });
    });
    connect.addEventListener('click', () => {
      if (!link) return;
      status.textContent = 'Connecting…';
      void link.accept(answer.value).catch((e: Error) => (status.textContent = e.message));
    });
    root.append(
      h(
        'div',
        { class: 'home' },
        h('div', { class: 'post-head' }, h('button', { class: 'link', onclick: home }, '← Menu'), h('h2', {}, resume ? 'Resume online game' : 'Host an online game')),
        status,
        resume ? null : seatForm,
        create,
        step2,
      ),
    );
    return { destroy: () => ((left = true), void (handed || link?.close())) };
  });
}

function joinScreen() {
  show(() => {
    let link: Link | null = null;
    let handed = false;
    let left = false;
    const status = h('p', { class: 'muted' }, 'Paste the invite code from the host.');
    const offer = h('textarea', { class: 'inp code', rows: 4, placeholder: 'Paste the invite code here' }) as HTMLTextAreaElement;
    const answer = h('textarea', { class: 'inp code', readonly: true, rows: 4 }) as HTMLTextAreaElement;
    const step2 = h('div', { hidden: true }, h('div', { class: 'form' }, h('label', {}, '2. Send this answer code back to the host', answer, copyButton(answer))));
    const make = h('button', { class: 'btn primary' }, 'Create answer code') as HTMLButtonElement;
    make.addEventListener('click', () => {
      make.disabled = true;
      void Link.join(offer.value).then(
        ({ link: l, code }) => {
          if (left) return l.close();
          link = l;
          answer.value = code;
          step2.hidden = false;
          status.textContent = 'Send the answer code to the host and wait for them to connect.';
          l.onOpen = () => {
            status.textContent = 'Connected. Waiting for the host to start…';
            l.send({ t: 'hello', name: settings.name });
          };
          l.onClose = () => (status.textContent = 'The connection closed. Ask the host for a new invite code.');
          l.onMessage = (m) => {
            if (m.t !== 'start' || handed) return;
            let rec: OnlineRecord;
            try {
              rec = guestRecord(m);
            } catch {
              status.textContent = "The host's game could not be read. Both devices need the same version of Hexmoor: reload and try again.";
              return l.close();
            }
            handed = true;
            saveInProgress(rec);
            startOnline(rec, l);
          };
        },
        (e: Error) => {
          status.textContent = e.message;
          make.disabled = false;
        },
      );
    });
    root.append(
      h(
        'div',
        { class: 'home' },
        h('div', { class: 'post-head' }, h('button', { class: 'link', onclick: home }, '← Menu'), h('h2', {}, 'Join an online game')),
        status,
        h('div', { class: 'form' }, h('label', {}, '1. Invite code from the host', offer), make),
        step2,
      ),
    );
    return { destroy: () => ((left = true), void (handed || link?.close())) };
  });
}

function watchBots() {
  const rules = rulesForPlayers(RULE_PRESETS.find((r) => r.id === settings.rulesId) ?? RULE_PRESETS[0], settings.players);
  const names = ['Ada', 'Brann', 'Corin', 'Dessa', 'Eli', 'Fenn'];
  const kinds = Array.from({ length: rules.playerCount }, (_, i) =>
    settings.watchMix === 'mixed'
      ? (i % 2 === 0 ? 'learned' : 'hard')
      : settings.watchMix === 'all'
        ? (['learned', 'evolved', 'hard'] as const)[i % 3]
        : settings.watchMix,
  );
  const players = kinds.map((k, i) => ({ name: `${names[i]} (${botLabel(k)})`, isBot: true, bot: k }));
  startGame(newRecord((Math.random() * 2 ** 32) >>> 0, players, rules, Math.floor(Math.random() * players.length)), true);
}

function newGame(seedInput: string) {
  const rules = rulesForPlayers(RULE_PRESETS.find((r) => r.id === settings.rulesId) ?? RULE_PRESETS[0], settings.players);
  const seed = seedInput.trim() ? hashSeed(seedInput.trim()) : (Math.random() * 2 ** 32) >>> 0;
  const names = ['Ada', 'Brann', 'Corin', 'Dessa', 'Eli'];
  const humans = Math.min(settings.humans, rules.playerCount);
  const players: { name: string; isBot: boolean; bot?: string; color?: string }[] = Array.from({ length: humans }, (_, i) => ({ name: humanName(i, humans), isBot: false }));
  const kind = settings.opponents;
  for (let i = 1; i <= rules.playerCount - humans; i++) {
    const k =
      kind === 'mixed' ? (i % 2 === 1 ? 'learned' : 'hard') : kind === 'trio' ? (['learned', 'evolved', 'raw'] as const)[(i - 1) % 3] : kind;
    players.push({ name: `${names[i - 1]} (${botLabel(k)})`, isBot: true, bot: k });
  }
  const colors = seatColors(players.length);
  players.forEach((p, i) => (p.color = colors[i]));
  const rec = newRecord(seed, players, rules, Math.floor(Math.random() * players.length));
  saveInProgress(rec);
  startGame(rec);
}

function humanName(i: number, people: number): string {
  const name = (i === 0 ? settings.name : settings.otherNames[i - 1]) ?? '';
  if (people === 1) return name || 'You';
  return name.trim() && name.trim() !== 'You' ? name : `Player ${i + 1}`;
}

function hashSeed(s: string): number {
  if (/^\d+$/.test(s)) return Number(s) >>> 0;
  let x = 2166136261;
  for (const c of s) x = Math.imul(x ^ c.charCodeAt(0), 16777619);
  return x >>> 0;
}

let ownTracks: OwnTrack[] = [];
let ownCount = 0;
function volumeSlider() {
  const el = h('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.round(settings.musicVolume * 100), class: 'slider', 'aria-label': 'Music volume' }) as HTMLInputElement;
  el.addEventListener('input', () => audio.setMusicVolume(+el.value / 100));
  return el;
}

function home() {
  applyTheme(theme());
  audio.syncMusic();
  void listOwnTracks()
    .then((t) => {
      const changed = t.length !== ownCount;
      ownTracks = t;
      ownCount = t.length;
      if (changed) home();
    })
    .catch(() => {});
  show(() => {
    const ownInput = h('input', { type: 'file', accept: 'audio/*', multiple: true, class: 'file' }) as HTMLInputElement;
    ownInput.addEventListener('change', () => {
      const files = [...(ownInput.files ?? [])];
      void Promise.all(files.map((f) => addOwnTrack(f))).then(() => {
        settings.musicStyle = 'own:all';
        saveSettings();
        audio.syncMusic();
        home();
      });
    });
    const t = theme();
    const resume = loadInProgress() as SavedRecord | null;
    const resumeOnline = () => (resume?.online?.role === 'host' ? hostScreen(resume as OnlineRecord) : joinScreen());
    const seed = h('input', { placeholder: 'random', class: 'inp' }) as HTMLInputElement;
    const name = h('input', { value: settings.name, class: 'inp' }) as HTMLInputElement;
    name.addEventListener('change', () => ((settings.name = name.value), saveSettings()));
    const humans = Math.min(settings.humans, settings.players);
    const otherNames = Array.from({ length: humans - 1 }, (_, i) => {
      const el = h('input', { value: settings.otherNames[i] ?? '', placeholder: `Player ${i + 2}`, class: 'inp' }) as HTMLInputElement;
      el.addEventListener('change', () => ((settings.otherNames[i] = el.value), saveSettings()));
      return h('label', {}, `Player ${i + 2} name`, el);
    });
    const handover = h('input', { type: 'number', min: 0, max: 30, step: 1, value: settings.handover, class: 'inp' }) as HTMLInputElement;
    handover.addEventListener('change', () => ((settings.handover = Math.min(30, Math.max(0, Math.round(+handover.value) || 0))), saveSettings()));
    const speed = h('input', { type: 'range', min: 0, max: 1500, step: 50, value: settings.botDelay }) as HTMLInputElement;
    speed.addEventListener('change', () => ((settings.botDelay = +speed.value), saveSettings()));
    const musicBox = h('input', { type: 'checkbox', checked: settings.music }) as HTMLInputElement;
    musicBox.addEventListener('change', () => ((settings.music = musicBox.checked), saveSettings(), audio.syncMusic()));
    const sfxBox = h('input', { type: 'checkbox', checked: settings.sfx }) as HTMLInputElement;
    sfxBox.addEventListener('change', () => ((settings.sfx = sfxBox.checked), saveSettings()));
    root.append(
      h(
        'div',
        { class: 'home' },
        h('h1', {}, t.title),
        h('p', { class: 'muted' }, 'Settle a hex island against one to three bots, or with friends passing one device around. Every game is recorded so you can replay it and review each decision.'),
        resume ? h('button', { class: 'btn primary big', onclick: () => (resume.online ? resumeOnline() : startGame(resume)) }, `${resume.online ? 'Resume online game' : 'Resume game'} (${resume.actions.length} moves in)`) : null,
        h('button', { class: 'btn primary big', onclick: () => newGame(seed.value) }, 'New game'),
        h('button', { class: 'btn big', onclick: watchBots }, '👀 Watch bots play'),
        h('button', { class: 'btn big', 'data-tip': 'Play someone on another device: you swap two codes by chat, no server needed.', onclick: () => hostScreen() }, '🌐 Host online game'),
        h('button', { class: 'btn big', onclick: joinScreen }, '🔗 Join online game'),
        h(
          'label',
          { class: 'btn big file-btn', 'data-tip': 'Unfinished games resume; finished ones open their report.' },
          '📂 Open a game file…',
          h('input', { type: 'file', accept: 'application/json,.json', class: 'import-input', onchange: (e: Event) => importFile(e) }),
        ),
        h(
          'div',
          { class: 'form' },
          h('label', {}, humans > 1 ? 'Player 1 name' : 'Your name', name),
          ...otherNames,
          h(
            'label',
            {},
            'Your colour',
            select(
              t.colors.players.includes(settings.color) ? settings.color : t.colors.players[0],
              t.colors.players.map((c, i): [string, string] => [c, COLOR_NAMES[i] ?? c]),
              (v) => ((settings.color = v), saveSettings()),
            ),
          ),
          h(
            'label',
            { 'data-tip': 'Levels run from 1 Easy to 5 Expert, measured over 400-game test matches.' },
            'Opponents',
            select(settings.opponents, [...BOT_KINDS, ['mixed', 'Mixed (Very strong and Normal)'], ['trio', 'One each: Strong, Very strong, Expert']], (v) => ((settings.opponents = v), saveSettings())),
          ),
          h('label', {}, 'Players', select(String(settings.players), PLAYER_COUNTS.map((n) => [String(n), `${n} players`]), (v) => ((settings.players = +v), saveSettings(), home()))),
          h(
            'label',
            { 'data-tip': 'Pass one device between people at the table. Bots take the other seats.' },
            'People playing on this device',
            select(
              String(humans),
              Array.from({ length: settings.players }, (_, i): [string, string] => [String(i + 1), i === 0 ? '1 (just you)' : `${i + 1} (pass the device)`]),
              (v) => ((settings.humans = +v), saveSettings(), home()),
            ),
          ),
          humans > 1
            ? h('label', { 'data-tip': 'When play passes to someone else, the screen is covered for this long so nobody sees the next hand. 0 switches straight away.' }, 'Hand-over pause (seconds)', handover)
            : null,
          h('label', {}, 'Theme', select(settings.themeId, THEMES.map((x) => [x.id, x.title]), (v) => ((settings.themeId = v), saveSettings(), home()))),
          h('label', {}, 'Bot speed', speed),
          t.music ? h('label', { class: 'row' }, musicBox, 'Music') : null,
          h(
            'label',
            {},
            'Music',
            select(
              settings.musicStyle,
              [
                ['', 'Theme default'],
                ['recorded:all', '🎻 Recorded: all tracks (playlist)'],
                ...RECORDED_TRACKS.map((t): [string, string] => [`recorded:${t.id}`, `🎻 ${t.title} (${t.author})`]),
                ...Object.values(MUSIC_STYLES).map((m): [string, string] => [`procedural:${m.id}`, `🎹 Generated: ${m.label ?? m.id}`]),
                ['own:all', `📁 Your music (${ownCount} file${ownCount === 1 ? '' : 's'})`],
              ],
              (v) => ((settings.musicStyle = v), saveSettings(), audio.syncMusic()),
            ),
          ),
          h(
            'label',
            {},
            'Add your own music (MP3/OGG, stays on this device)',
            ownInput,
            ...ownTracks.map((tr) => h('div', { class: 'row muted' }, `📁 ${tr.name}`, h('button', { class: 'link', type: 'button', onclick: () => void removeOwnTrack(tr.id).then(home) }, 'remove'))),
          ),
          h('label', {}, 'Music volume', volumeSlider()),
          h(
            'details',
            { class: 'advanced', open: settings.advanced, ontoggle: (e: Event) => ((settings.advanced = (e.currentTarget as HTMLDetailsElement).open), saveSettings()) },
            h('summary', {}, 'Advanced options'),
            h(
              'div',
              { class: 'advanced-body' },
              h(
                'label',
                {},
                'Watch bots: who plays',
                select(settings.watchMix, [['mixed', 'Very strong vs Normal'], ['all', 'Very strong vs Strong vs Normal'], ...BOT_KINDS], (v) => ((settings.watchMix = v), saveSettings())),
              ),
              h('label', {}, 'Rules', select(settings.rulesId, RULE_PRESETS.map((r) => [r.id, r.label]), (v) => ((settings.rulesId = v), saveSettings()))),
              h('label', {}, 'Seed (optional, same seed = same board and dice)', seed),
              h('label', { class: 'row' }, sfxBox, 'Sound effects'),
              h(
                'label',
                {},
                'Dice sound',
                h(
                  'div',
                  { class: 'row' },
                  select(settings.diceSound, Object.entries(DICE_SOUNDS).map(([id, d]): [string, string] => [id, d.label]), (v) => {
                    settings.diceSound = v;
                    localStorage.setItem('hexmoor.dicePicked', '1');
                    saveSettings();
                    ensureEngine()?.previewDice(v);
                  }),
                  h('button', { class: 'btn sm', type: 'button', onclick: (e: Event) => (e.preventDefault(), ensureEngine()?.previewDice(settings.diceSound)) }, '▶'),
                ),
              ),
            ),
          ),
        ),
        h('button', { class: 'btn', onclick: historyScreen }, 'History & progress'),

      ),
    );
    return null;
  });
}

function importFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  void f.text().then((txt) => {
    const parsed = JSON.parse(txt) as GameRecord | { games: GameRecord[] };
    let rec: GameRecord;
    if ('games' in parsed) {
      if (!parsed.games.length) return alert('That file has no games in it.');
      alert(`That file holds ${parsed.games.length} games. Opening the first one; open a single game file to pick another.`);
      rec = parsed.games[0];
    } else rec = parsed;
    delete (rec as SavedRecord).online;
    if (finalState(rec).phase === 'gameOver') return showReport(rec, false);
    saveInProgress(rec);
    startGame(rec);
  });
}

function opponentsLabel(rec: GameRecord): string | null {
  const bots = rec.players.filter((p) => p.isBot);
  if (!bots.length || bots.length === rec.players.length) return null;
  const counts = new Map<string, number>();
  for (const b of bots) {
    const l = BOT_LEVEL[b.bot ?? ''] ?? b.bot ?? 'bot';
    counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([l, n]) => `${n} ${l}`).join(' + ');
}

function byOpponents(hist: ReturnType<typeof loadHistory>) {
  const rows = new Map<string, { games: number; wins: number; vp: number }>();
  for (const g of hist) {
    const rec = loadRecord(g.id);
    const label = rec && opponentsLabel(rec);
    if (!label) continue;
    const r = rows.get(label) ?? { games: 0, wins: 0, vp: 0 };
    r.games++;
    r.wins += g.won ? 1 : 0;
    r.vp += g.myVP;
    rows.set(label, r);
  }
  if (!rows.size) return null;
  return h(
    'div',
    {},
    h('h3', {}, 'Your record by opponents'),
    h('p', { class: 'muted' }, 'From the games still stored on this device. With 3 opponents, winning 25% of games means you play level with them; with 2, 33%.'),
    h(
      'table',
      { class: 'tbl' },
      h('tr', {}, h('th', {}, 'Opponents'), h('th', {}, 'Games'), h('th', {}, 'Won'), h('th', {}, 'Average VP')),
      ...[...rows].sort((a, b) => b[1].games - a[1].games).map(([l, r]) => h('tr', {}, h('td', {}, l), h('td', {}, String(r.games)), h('td', {}, `${r.wins} (${((r.wins / r.games) * 100).toFixed(0)}%)`), h('td', {}, (r.vp / r.games).toFixed(1)))),
    ),
  );
}

function historyScreen() {
  show(() => {
    const hist = loadHistory().slice().reverse();
    const chrono = hist.slice().reverse().slice(-20);
    const wins = hist.filter((g) => g.won).length;
    root.append(
      h(
        'div',
        { class: 'post' },
        h('div', { class: 'post-head' }, h('button', { class: 'link', onclick: home }, '← Menu'), h('h2', {}, 'History & progress')),
        hist.length
          ? h(
              'div',
              {},
              h(
                'button',
                {
                  class: 'btn',
                  'data-tip': 'One file with every finished game still stored on this device (the last 50).',
                  onclick: () => {
                    const games = hist.map((g) => loadRecord(g.id)).filter(Boolean);
                    download(`hexmoor-games-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ version: 1, games }));
                  },
                },
                '⬇ Download all games',
              ),
              h('p', {}, `${hist.length} games · ${wins} wins (${((wins / hist.length) * 100).toFixed(0)}%) · average accuracy ${(hist.reduce((a, g) => a + g.accuracy, 0) / hist.length).toFixed(0)}%`),
              byOpponents(hist),
              barChart('Accuracy per game (oldest → newest)', chrono.map((g, i) => ({ label: String(i + 1), actual: Math.round(g.accuracy) })), { unit: '%' }),
              h(
                'table',
                { class: 'tbl' },
                h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Result'), h('th', {}, 'VP'), h('th', {}, 'Accuracy'), h('th', {}, 'Blunders'), h('th', {}, 'Luck pct'), h('th', {}, '')),
                ...hist.map((g) => {
                  const rec = loadRecord(g.id);
                  return h(
                    'tr',
                    {},
                    h('td', {}, new Date(g.finishedAt).toLocaleDateString()),
                    h('td', {}, g.won ? '🏆 Won' : `Lost to ${g.winnerName}`),
                    h('td', {}, String(g.myVP)),
                    h('td', {}, `${g.accuracy.toFixed(0)}%`),
                    h('td', {}, String(g.counts.blunder)),
                    h('td', {}, String(g.luckPercentile)),
                    h(
                      'td',
                      {},
                      rec ? h('button', { class: 'btn sm', onclick: () => showReport(rec, false) }, 'Review') : '—',
                      rec ? h('button', { class: 'btn sm', 'data-tip': 'Download this game file', onclick: () => download(`game-${rec.id}.json`, JSON.stringify(rec)) }, '⬇') : null,
                    ),
                  );
                }),
              ),
              h('button', { class: 'link', onclick: () => confirm('Delete all history?') && (clearHistory(), historyScreen()) }, 'Clear history'),
            )
          : h('p', {}, 'No finished games yet.'),
      ),
    );
    return null;
  });
}

home();

if (import.meta.env.DEV) {
  // Test hook: render the soundtrack offline and report loudness, for headless checks.
  (window as unknown as Record<string, unknown>).__renderDice = async (id: string) => {
    const ctx = new OfflineAudioContext(1, 44100 * 2, 44100);
    const e = new MusicEngine(ctx);
    e.setMusicVolume(0);
    e.diceRoll(0.05, id);
    const d = (await ctx.startRendering()).getChannelData(0);
    let peak = 0;
    for (const v of d) peak = Math.max(peak, Math.abs(v));
    return { peak, pcm: Array.from(d, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767)) };
  };
  (window as unknown as Record<string, unknown>).__renderMusic = async (style: string, intensity: number, seconds: number, withPcm = false) => {
    const ctx = new OfflineAudioContext(2, 44100 * seconds, 44100);
    const e = new MusicEngine(ctx);
    e.setStyle(style);
    e.intensity = intensity;
    e.scheduleAhead(seconds);
    e.sfx('roll');
    const buf = await ctx.startRendering();
    const d = buf.getChannelData(0);
    let sum = 0;
    let peak = 0;
    for (const v of d) {
      sum += v * v;
      peak = Math.max(peak, Math.abs(v));
    }
    const pcm = Array.from(d, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767));
    return { rms: Math.sqrt(sum / d.length), peak, clipped: d.filter((v) => Math.abs(v) >= 1).length, pcm: withPcm ? pcm : undefined };
  };
}
