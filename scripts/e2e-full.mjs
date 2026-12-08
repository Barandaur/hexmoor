// Plays a full game as the human through the UI (rolling, robber, discards, steals, declining offers,
// ending turns) against bots with zero delay, then checks the report and history. Needs `npm run preview`.
import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
await page.goto('http://127.0.0.1:5174/');
await page.evaluate(() => { localStorage.clear(); localStorage.setItem('hexmoor.settings.v1', JSON.stringify({ botDelay: 0 })); });
await page.goto('http://127.0.0.1:5174/');
await page.click('text=New game');
let moves = 0;
for (let i = 0; i < 4000; i++) {
  if (await page.locator('.post').count() || await page.locator('button:has-text("📊 Report")').count()) break;
  await page.waitForTimeout(15);
  const status = (await page.locator('.status').textContent().catch(() => '')) ?? '';
  if (status.includes('thinking')) continue;
  const clickFirst = async (sel) => { const l = page.locator(sel).first(); if (await l.count()) { await l.click({ force: true, timeout: 2000 }).catch(() => {}); moves++; return true; } return false; };
  if (await page.locator('h3:has-text("Discard")').count()) {
    const plus = page.locator('.modal .stepper button:has-text("+"):not([disabled])').first();
    if (await plus.count()) await plus.click();
    else await clickFirst('.modal button:has-text("Discard")');
    continue;
  }
  if (await page.locator('h3:has-text("offers everyone a trade")').count()) { await clickFirst('.modal button:has-text("Decline")'); continue; }
  if (await clickFirst('circle.target')) continue;
  if (await clickFirst('line.target')) continue;
  if (await clickFirst('g.hex.target')) continue;
  if (await clickFirst('.controls button:has-text("Steal"), .controls button:has-text("Nobody")')) continue;
  if (await clickFirst('.controls button:has-text("Roll")')) continue;
  if (await clickFirst('.controls button:has-text("End turn")')) continue;
}
await page.waitForSelector('button:has-text("📊 Report")', { timeout: 120000 });
await page.click('button:has-text("📊 Report")');
await page.waitForSelector('.post', { timeout: 30000 });
await page.waitForFunction(() => !document.body.innerText.includes('Analysing'), null, { timeout: 120000 });
const acc = await page.locator('.hero').first().textContent();
const hist = await page.evaluate(() => JSON.parse(localStorage.getItem('hexmoor.history.v1') ?? '[]').length);
await page.screenshot({ path: (process.argv[2] ?? '/tmp') + '/e2e-summary.png', fullPage: true });
console.log({ humanClicks: moves, accuracy: acc, historyEntries: hist, errors });
await browser.close();
