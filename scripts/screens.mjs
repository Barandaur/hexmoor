// Screenshot smoke test against `vite preview` on 127.0.0.1:4173.
import { chromium } from 'playwright';
const out = process.argv[2] ?? '/tmp/hexshots';
const browser = await chromium.launch();
const errors = [];
for (const [label, vp] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]]) {
  const page = await browser.newPage({ viewport: vp });
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${label} console: ${m.text()}`));
  await page.goto('http://127.0.0.1:4173/');
  await page.screenshot({ path: `${out}/${label}-home.png` });
  await page.click('text=New game');
  await page.waitForTimeout(300);
  // Human setup: click the first glowing target twice per round (settlement then road).
  for (let i = 0; i < 2; i++) {
    await page.locator('circle.target').first().click({ force: true });
    await page.waitForTimeout(100);
    await page.locator('line.target').first().click({ force: true });
    await page.waitForFunction(() => document.querySelector('circle.target') || document.querySelector('.controls button'), null, { timeout: 20000 });
    await page.waitForTimeout(2500);
  }
  await page.screenshot({ path: `${out}/${label}-game.png` });
  await page.goto('http://127.0.0.1:4173/');
  await page.setInputFiles('input[type=file]', `${out}/sample.json`);
  await page.waitForSelector('.hero', { timeout: 60000 });
  await page.waitForFunction(() => !document.body.innerText.includes('Analysing'), null, { timeout: 120000 });
  await page.screenshot({ path: `${out}/${label}-summary.png`, fullPage: true });
  for (const tab of ['Luck & fun', 'Move review', 'Building ROI', 'Replay']) {
    await page.click(`button.tab:has-text("${tab}")`);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${out}/${label}-${tab.split(' ')[0].toLowerCase()}.png`, fullPage: true });
  }
  await page.close();
}
await browser.close();
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
