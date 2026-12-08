import { registerSW } from 'virtual:pwa-register';
import { HardBot } from './bots/hard';
import type { Bot } from './bots/types';
import { RULE_PRESETS } from './engine/config';
import { newRecord, type GameRecord } from './engine/record';
import { clearHistory, loadHistory, loadInProgress, loadRecord, saveInProgress } from './store/history';
import { THEMES, type Theme } from './themes/theme';
import { barChart } from './ui/charts';
import { clear, h } from './ui/dom';
import { GameScreen } from './ui/game';
import { PostGameScreen } from './ui/postgame';
import './ui/styles.css';

registerSW({ immediate: true });

const root = document.getElementById('app')!;
const HUMAN = 0;
const SETTINGS_KEY = 'hexmoor.settings.v1';

interface Settings {
  name: string;
  themeId: string;
  rulesId: string;
  botDelay: number;
  music: boolean;
}
const settings: Settings = {
  name: 'You',
  themeId: THEMES[0].id,
  rulesId: RULE_PRESETS[0].id,
  botDelay: 450,
  music: false,
  ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>),
};
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
const theme = (): Theme => THEMES.find((t) => t.id === settings.themeId) ?? THEMES[0];

function applyTheme(t: Theme) {
  const st = document.documentElement.style;
  st.setProperty('--bg', t.colors.background);
  st.setProperty('--panel', t.colors.panel);
  st.setProperty('--text', t.colors.text);
  st.setProperty('--accent', t.colors.accent);
  st.setProperty('--font', t.fontFamily);
  document.title = t.title;
}

// Audio: theme packs can provide a music loop and sound effects; nothing plays without them.
let music: HTMLAudioElement | null = null;
const audio = {
  sfx(k: 'roll' | 'build' | 'steal' | 'win') {
    const src = theme().sfx?.[k];
    if (src) void new Audio(src).play().catch(() => {});
  },
  syncMusic() {
    const src = theme().music;
    if (!settings.music || !src) {
      music?.pause();
      return;
    }
    if (!music || music.src !== src) {
      music?.pause();
      music = new Audio(src);
      music.loop = true;
    }
    void music.play().catch(() => {});
  },
};

let screen: { destroy(): void } | null = null;
function show(next: () => { destroy(): void } | null) {
  screen?.destroy();
  clear(root);
  screen = next();
}

function bots(): Record<number, Bot> {
  return { 1: new HardBot(), 2: new HardBot(), 3: new HardBot(), 4: new HardBot(), 5: new HardBot() };
}

function startGame(rec: GameRecord) {
  applyTheme(theme());
  audio.syncMusic();
  const b = bots();
  for (const k of Object.keys(b)) if (+k >= rec.players.length) delete b[+k];
  show(
    () =>
      new GameScreen(root, {
        record: rec,
        theme: theme(),
        bots: b,
        human: HUMAN,
        botDelay: settings.botDelay,
        audio,
        onFinish: (r) => showReport(r, true),
        onQuit: home,
      }),
  );
}

function showReport(rec: GameRecord, save: boolean) {
  show(() => new PostGameScreen(root, { record: rec, theme: theme(), human: HUMAN, save, onHome: home }));
}

function newGame(seedInput: string) {
  const rules = RULE_PRESETS.find((r) => r.id === settings.rulesId) ?? RULE_PRESETS[0];
  const seed = seedInput.trim() ? hashSeed(seedInput.trim()) : (Math.random() * 2 ** 32) >>> 0;
  const names = ['Ada', 'Brann', 'Corin', 'Dessa', 'Eli'];
  const players = [{ name: settings.name || 'You', isBot: false }];
  for (let i = 1; i < rules.playerCount; i++) players.push({ name: `${names[i - 1]} (bot)`, isBot: true });
  const rec = newRecord(seed, players, rules);
  saveInProgress(rec);
  startGame(rec);
}

function hashSeed(s: string): number {
  if (/^\d+$/.test(s)) return Number(s) >>> 0;
  let x = 2166136261;
  for (const c of s) x = Math.imul(x ^ c.charCodeAt(0), 16777619);
  return x >>> 0;
}

function home() {
  applyTheme(theme());
  audio.syncMusic();
  show(() => {
    const t = theme();
    const resume = loadInProgress();
    const seed = h('input', { placeholder: 'random', class: 'inp' }) as HTMLInputElement;
    const name = h('input', { value: settings.name, class: 'inp' }) as HTMLInputElement;
    name.addEventListener('change', () => ((settings.name = name.value), saveSettings()));
    const select = (val: string, opts: [string, string][], on: (v: string) => void) => {
      const el = h('select', { class: 'inp' }, ...opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l))) as HTMLSelectElement;
      el.addEventListener('change', () => on(el.value));
      return el;
    };
    const speed = h('input', { type: 'range', min: 0, max: 1500, step: 50, value: settings.botDelay }) as HTMLInputElement;
    speed.addEventListener('change', () => ((settings.botDelay = +speed.value), saveSettings()));
    const musicBox = h('input', { type: 'checkbox', checked: settings.music }) as HTMLInputElement;
    musicBox.addEventListener('change', () => ((settings.music = musicBox.checked), saveSettings(), audio.syncMusic()));
    root.append(
      h(
        'div',
        { class: 'home' },
        h('h1', {}, t.title),
        h('p', { class: 'muted' }, 'Settle a hex island against three hard bots. Every game is recorded so you can replay it and review each decision.'),
        resume ? h('button', { class: 'btn primary big', onclick: () => startGame(resume) }, `Resume game (${resume.actions.length} moves in)`) : null,
        h('button', { class: 'btn primary big', onclick: () => newGame(seed.value) }, 'New game'),
        h(
          'div',
          { class: 'form' },
          h('label', {}, 'Your name', name),
          h('label', {}, 'Rules', select(settings.rulesId, RULE_PRESETS.map((r) => [r.id, r.label]), (v) => ((settings.rulesId = v), saveSettings()))),
          h('label', {}, 'Theme', select(settings.themeId, THEMES.map((x) => [x.id, x.title]), (v) => ((settings.themeId = v), saveSettings(), home()))),
          h('label', {}, 'Seed (optional, same seed = same board and dice)', seed),
          h('label', {}, 'Bot speed', speed),
          t.music ? h('label', { class: 'row' }, musicBox, 'Music') : null,
        ),
        h('button', { class: 'btn', onclick: historyScreen }, 'History & progress'),
        h('input', { type: 'file', accept: 'application/json', class: 'file', onchange: (e: Event) => importFile(e) }),
      ),
    );
    return null;
  });
}

function importFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  void f.text().then((txt) => showReport(JSON.parse(txt) as GameRecord, false));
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
              h('p', {}, `${hist.length} games · ${wins} wins (${((wins / hist.length) * 100).toFixed(0)}%) · average accuracy ${(hist.reduce((a, g) => a + g.accuracy, 0) / hist.length).toFixed(0)}%`),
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
                    h('td', {}, rec ? h('button', { class: 'btn sm', onclick: () => showReport(rec, false) }, 'Review') : '—'),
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
