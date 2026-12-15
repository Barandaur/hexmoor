import type { RulesConfig } from '../engine/config';
import { type DevCard, type Resource, RESOURCES } from '../engine/types';
import type { Theme } from '../themes/theme';

const bagText = (t: Theme, b: Record<Resource, number>) =>
  RESOURCES.filter((r) => b[r]).map((r) => `${b[r]} ${t.names.resources[r]}`).join(', ');

export function devCardHelp(t: Theme, c: RulesConfig, card: DevCard): string {
  const n = t.names;
  switch (card) {
    case 'knight':
      return `${n.dev.knight}: move the ${n.robber} to any tile and steal a card from a player next to it. Counts toward ${n.largestArmy} (${c.largestArmyMin}+ played, worth 2 VP). Playable before or after rolling.`;
    case 'victoryPoint':
      return `${n.dev.victoryPoint}: worth 1 VP, kept hidden from other players. Counts automatically, no need to play it.`;
    case 'roadBuilding':
      return `${n.dev.roadBuilding}: place 2 ${n.road.toLowerCase()}s for free.`;
    case 'yearOfPlenty':
      return `${n.dev.yearOfPlenty}: take any 2 resource cards from the bank.`;
    case 'monopoly':
      return `${n.dev.monopoly}: name a resource; every other player gives you all of theirs.`;
  }
}

export function devCardRules(): string {
  return 'One development card per turn, and not on the turn you bought it (VP cards count immediately).';
}

export function buildHelp(t: Theme, c: RulesConfig, kind: 'road' | 'settlement' | 'city' | 'dev'): string {
  const n = t.names;
  switch (kind) {
    case 'road':
      return `${n.road} (${bagText(t, c.costs.road)}): extends your network. Needed to reach new building spots. ${c.longestRoadMin}+ in a row can win ${n.longestRoad} (2 VP).`;
    case 'settlement':
      return `${n.settlement} (${bagText(t, c.costs.settlement)}): 1 VP, produces 1 card from each adjacent tile when its number is rolled. Must be 2+ edges away from any other building and touch your ${n.road.toLowerCase()}.`;
    case 'city':
      return `${n.city} (${bagText(t, c.costs.city)}): upgrade a ${n.settlement.toLowerCase()} to 2 VP; it then produces 2 cards per matching roll.`;
    case 'dev':
      return `Development card (${bagText(t, c.costs.dev)}): a random card from the deck. ${devCardRules()}`;
  }
}

export function resourceHelp(t: Theme, r: Resource): string {
  return `${t.names.resources[r]}: produced by ${t.names.terrain[r]} tiles.`;
}

export function hideTooltip() {
  const tip = document.querySelector<HTMLElement>('.tip');
  if (!tip) return;
  tip.style.display = 'none';
  tip.textContent = '';
}

/** One floating tooltip for every element with a data-tip attribute (hover on desktop, tap on touch). */
export function installTooltips() {
  const tip = document.createElement('div');
  tip.className = 'tip';
  document.body.append(tip);
  let hideTimer = 0;
  const show = (el: HTMLElement) => {
    const text = el.dataset.tip;
    if (!text) return;
    tip.textContent = text;
    tip.style.display = 'block';
    const r = el.getBoundingClientRect();
    const w = tip.offsetWidth;
    const hgt = tip.offsetHeight;
    let x = r.left + r.width / 2 - w / 2;
    x = Math.max(6, Math.min(window.innerWidth - w - 6, x));
    let y = r.top - hgt - 8;
    if (y < 6) y = r.bottom + 8;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  };
  const hide = hideTooltip;
  document.addEventListener('click', hide, true);
  document.addEventListener('pointerover', (e) => {
    const el = (e.target as Element).closest?.('[data-tip]') as HTMLElement | null;
    if (el && e.pointerType === 'mouse') show(el);
  });
  document.addEventListener('pointerout', (e) => {
    const el = (e.target as Element).closest?.('[data-tip]');
    if (el && e.pointerType === 'mouse') hide();
  });
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    const el = (e.target as Element).closest?.('[data-tip]') as HTMLElement | null;
    if (!el) return hide();
    show(el);
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(hide, 3000);
  });
}
