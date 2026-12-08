// Opens an unfinished game file from the menu and checks it resumes on the saved turn. Needs a server on 127.0.0.1:5174.
import { chromium } from 'playwright';
const file = process.argv[2];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://127.0.0.1:5174/');
await page.evaluate(() => { localStorage.clear(); localStorage.setItem('hexmoor.settings.v1', JSON.stringify({ botDelay: 100000, music: false })); });
await page.goto('http://127.0.0.1:5174/');
await page.setInputFiles('label.import input[type=file]', file);
await page.waitForSelector('svg.board', { timeout: 10000 });
const status = await page.locator('.status').textContent();
const vp = await page.locator('.pcard .pvp').allTextContents();
const toast = await page.locator('.toast').count();
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('hexmoor.inprogress.v1')).actions.length);
console.log({ status, vp, toast, saved, errors });
await browser.close();
