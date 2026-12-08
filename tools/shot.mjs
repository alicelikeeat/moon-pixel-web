// Open the built site in Chromium (Playwright), wait for the world, take screenshots and report errors and
// timings. Usage: node tools/shot.mjs site out   (serves `site` on a local port)
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';

const [root = 'site', out = 'shots'] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  try {
    let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    if (p.endsWith('/')) p += 'index.html';
    const body = await readFile(join(root, p));
    res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
}).listen(8765);

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const report = [];
let failed = false, pageErrors = 0;
for (const [name, viewport, query] of [['desktop', { width: 1280, height: 800 }, '?perf&shot&vrmmax=6'], ['town', { width: 1280, height: 800 }, '?perf&shot&vrmmax=6&warm=1800'], ['phone', { width: 390, height: 844 }, '?perf&shot&vrmmax=6'], ['phone-landscape', { width: 844, height: 390 }, '?perf&shot&vrmmax=6']]) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, hasTouch: name.startsWith('phone'), isMobile: name.startsWith('phone') });
  const logs = [];
  page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => { pageErrors++; if (logs.filter((l) => l.startsWith('[pageerror]')).length < 4) logs.push(`[pageerror] ${e.message} @ ${(e.stack || '').split('\n').slice(1, 6).join(' | ')}`); });
  const t0 = Date.now();
  await page.goto(`http://localhost:8765/${query}`);
  try {
    await page.waitForFunction(() => window.__moonpixelReady || window.__moonpixelError, null, { timeout: 180000 });
  } catch { logs.push('[timeout] the world did not appear in 3 minutes'); }
  const readyS = (Date.now() - t0) / 1000;
  const err = await page.evaluate(() => window.__moonpixelError);
  const full = name === 'phone' || name === 'desktop';   // the long tour (summons, panels) on two sizes only
  await page.waitForTimeout(12000);       // let the chunks stream in and the people move
  await page.screenshot({ path: `${out}/${name}-1.png`, timeout: 120000 });
  if (!full) { report.push({ name, readyS, error: err ?? null, logs: logs.slice(0, 20) }); if (err) failed = true; await page.close(); continue; }
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  await page.mouse.down(); await page.mouse.move(viewport.width / 2 + 180, viewport.height / 2 - 60, { steps: 10 }); await page.mouse.up();
  await page.mouse.wheel(0, -900);
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${out}/${name}-2-closer.png`, timeout: 120000 });
  await page.mouse.wheel(0, -1500);
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${out}/${name}-3-closest.png`, timeout: 120000 });
  await page.evaluate(() => window.__moonpixelFollow && window.__moonpixelFollow());
  await page.waitForTimeout(9000);      // the anime 3D characters load (about 2 MB each)
  await page.screenshot({ path: `${out}/${name}-4-follow.png`, timeout: 120000 });
  // do people move on the page? positions now and 6 s later (at 4x)
  await page.click('[data-speed="4"]').catch(() => {});
  const a = new Map(await page.evaluate(() => window.__moonpixelSample()).then((l) => l.map(([id, x, z]) => [id, [x, z]])));
  await page.waitForTimeout(6000);
  const b = await page.evaluate(() => window.__moonpixelSample());
  let moved = 0;
  for (const [id, x, z] of b) { const q = a.get(id); if (q && Math.hypot(q[0] - x, q[1] - z) > 0.05) moved++; }
  logs.push(`[moved] ${moved} of ${b.length} people moved in 6 s at 4x`);
  // the other style
  await page.evaluate(() => window.__moonpixelStyle('anime'));
  await page.waitForTimeout(5000);
  await page.screenshot({ path: `${out}/${name}-5-anime.png`, timeout: 120000 });
  // summon ten legends and photograph the show and the result
  if (name === 'phone') {
    await page.evaluate(() => window.__moonpixelStyle('vrm'));
    await page.click('#summon').catch((e) => logs.push('[summon] ' + e.message));
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${out}/${name}-6-summon-panel.png`, timeout: 120000 });
    await page.click('#g10').catch((e) => logs.push('[g10] ' + e.message));
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${out}/${name}-7-falling-star.png`, timeout: 120000 });
    await page.waitForTimeout(2500);
    for (let i = 0; i < 10; i++) { await page.mouse.click(viewport.width / 2, 20); await page.waitForTimeout(250); }
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${out}/${name}-8-cards.png`, timeout: 120000 });
    await page.mouse.click(viewport.width / 2, 20);
    await page.waitForTimeout(1500);
    await page.click('[data-tab="album"]').catch(() => {});
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${out}/${name}-9-album.png`, timeout: 120000 });
    // a profile card: an owned legend if there is one, else the rarest
    await page.click('.galbum-item:not(.locked)').catch(() => page.click('.galbum-item').catch(() => {}));
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${out}/${name}-9b-profile.png`, timeout: 120000 });
    await page.click('#p-more').catch(() => {});
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${out}/${name}-9c-profile-more.png`, timeout: 120000 });
    await page.click('#p-back').catch(() => {});
    await page.waitForTimeout(500);
  }
  // the panels (the summon panel closed first)
  await page.click('#gclose').catch(() => {});
  await page.waitForTimeout(500);
  for (const panel of name === 'phone' ? ['nations', 'chronicle', 'map'] : []) {
    await page.click(`[data-panel="${panel}"]`).catch((e) => logs.push('[panel] ' + e.message));
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${out}/${name}-p-${panel}.png`, timeout: 120000 });
    await page.click('#sheet-close').catch(() => {});
    await page.waitForTimeout(500);
  }
  // a famous battle, on the phone: the panel, the field, the end
  if (name === 'phone') {
    await page.click('#dock-battle').catch((e) => logs.push('[battle] ' + e.message));
    await page.waitForTimeout(2000);
    await page.screenshot({ path: `${out}/${name}-b-1-panel.png`, timeout: 120000 });
    await page.click('[data-start="chibi"]').catch((e) => logs.push('[chibi] ' + e.message));
    await page.waitForTimeout(6000);
    await page.screenshot({ path: `${out}/${name}-b-2-field.png`, timeout: 120000 });
    await page.waitForTimeout(20000);
    await page.screenshot({ path: `${out}/${name}-b-3-later.png`, timeout: 120000 });
  }
  const perf = await page.evaluate(() => window.__moonpixelPerf);
  report.push({ name, readyS, error: err ?? null, perf, logs: logs.slice(0, 40) });
  if (err) failed = true;
  await page.close();
}
await browser.close();
server.close();
await writeFile(`${out}/report.json`, JSON.stringify(report, null, 2));
if (pageErrors) { console.log(`${pageErrors} errors on the page: not deploying`); failed = true; }
console.log(JSON.stringify(report, null, 2));
if (failed) process.exit(1);
