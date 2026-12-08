// Checks the recorded playlist is requested after the first click and the music picker lists every source.
// Needs a server on 127.0.0.1:5174.
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
const errors = [];
const music = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('request', (r) => r.url().includes('/music/') && music.push(r.url().split('/').pop()));
await page.goto('http://127.0.0.1:5174/');
await page.evaluate(() => localStorage.clear());
await page.goto('http://127.0.0.1:5174/');
const options = await page.locator('label:has-text("Music") select option').allTextContents();
await page.click('text=New game');
await page.waitForTimeout(2500);
console.log({ options, music, errors });
await browser.close();

const b2 = await chromium.launch();
const p2 = await b2.newPage();
await p2.goto('http://127.0.0.1:5174/');
await p2.setInputFiles('label:has-text("Add your own music") input[type=file]', 'public/music/town-theme.mp3');
await p2.waitForTimeout(800);
const own = await p2.locator('label:has-text("Music") select option:has-text("Your music")').textContent();
const selected = await p2.locator('label:has-text("Music") select').inputValue();
const listed = await p2.locator('label:has-text("Add your own music") .row').allTextContents();
console.log({ own, selected, listed });
await b2.close();
