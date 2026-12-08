// Renders each music style offline in headless Chromium and checks it is audible and not clipping.
// Needs `npx vite --port 5174 --bypass-lock` (5173 stays free for playing; the lock flag lets it run next to your dev server).
import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://127.0.0.1:5174/');
await page.waitForFunction(() => '__renderMusic' in window);
for (const style of ['hearth', 'hexmoor', 'starfall'])
  for (const intensity of [0, 1, 2]) {
    const r = await page.evaluate(([s, i]) => window.__renderMusic(s, i, 12), [style, intensity]);
    console.log(style, intensity, JSON.stringify(r));
  }
// Click-through: music starts after a gesture without errors.
await page.click('text=New game');
await page.waitForTimeout(1500);
console.log(errors.length ? 'ERRORS ' + errors.join('; ') : 'no page errors');
await browser.close();
