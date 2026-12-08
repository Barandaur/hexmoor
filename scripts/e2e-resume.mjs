// Resume checks: a valid save resumes; a save with an action the engine rejects resumes its valid prefix.
// Needs a server on 127.0.0.1:5174.
import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://127.0.0.1:5174/');
await page.evaluate(() => { localStorage.clear(); localStorage.setItem('hexmoor.settings.v1', JSON.stringify({ botDelay: 0 })); });
await page.goto('http://127.0.0.1:5174/');
await page.click('text=New game');
for (let i = 0; i < 2; i++) {
  await page.locator('circle.target').first().click({ force: true });
  await page.waitForTimeout(100);
  await page.locator('line.target').first().click({ force: true });
  await page.waitForTimeout(800);
}
await page.waitForTimeout(500);
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('hexmoor.inprogress.v1')).actions.length);
await page.goto('http://127.0.0.1:5174/');
await page.click('text=Resume game');
await page.waitForSelector('svg.board', { timeout: 5000 });
const okResume = await page.locator('svg.board').count();
await page.evaluate(() => {
  const r = JSON.parse(localStorage.getItem('hexmoor.inprogress.v1'));
  r.actions.push({ type: 'offerTrade', player: 3, to: 1, give: { wood: 9, brick: 0, wool: 0, grain: 0, ore: 0 }, get: { wood: 0, brick: 0, wool: 0, grain: 0, ore: 1 } });
  r.actions.push({ type: 'endTurn', player: 0 });
  localStorage.setItem('hexmoor.inprogress.v1', JSON.stringify(r));
});
await page.goto('http://127.0.0.1:5174/');
await page.click('text=Resume game');
await page.waitForSelector('svg.board', { timeout: 5000 });
const toast = await page.locator('.toast').textContent().catch(() => null);
console.log({ savedActions: saved, okResume, toast, errors });
await browser.close();
