// Arrow Pro 3D browser test. Run: node tests/browser-test.js [baseUrl]
// Needs a static server on the repo root (default http://127.0.0.1:4173).
const { chromium } = require('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:4173';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const path = require('path');
const fs = require('fs');
// Optional: serve Three.js from a local folder when the CDN is unreachable (LOCAL_THREE=/dir).
async function maybeRouteThree(page) {
  const dir = process.env.LOCAL_THREE;
  if (!dir) return;
  await page.route('https://cdn.jsdelivr.net/npm/three@*/**', route => {
    const file = path.join(dir, path.basename(new URL(route.request().url()).pathname));
    route.fulfill({ status: 200, contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(file) });
  });
}

async function clearLevel(page, level, viewport) {
  await page.evaluate(l => window.__ARROW_PRO_TEST__.reloadLevel(l), level);
  await sleep(150);
  let clicks = 0, rotations = 0;
  for (let guard = 0; guard < 400; guard++) {
    const state = await page.evaluate(() => window.__ARROW_PRO_TEST__.getState());
    const left = state.arrows.filter(a => !a.removed);
    if (!left.length) break;
    const target = left.find(a => !a.animating && a.canSlide && a.visible &&
      a.x > 0 && a.x < viewport.width && a.y > 0 && a.y < viewport.height);
    if (!target) {
      if (left.every(a => a.animating)) { await sleep(200); continue; }
      if (++rotations > 40) throw new Error(`Level ${level}: no visible free arrow (${left.length} left)`);
      await page.evaluate(() => window.__ARROW_PRO_TEST__.rotateView(Math.PI / 5));
      await sleep(30);
      continue;
    }
    await page.mouse.click(target.x, target.y);
    clicks++;
    await sleep(60);
    const after = await page.evaluate(id => window.__ARROW_PRO_TEST__.getState().arrows[id], target.id);
    if (!after.animating && !after.removed) throw new Error(`Level ${level}: click on free arrow ${target.id} did nothing`);
  }
  await sleep(1500);
  const final = await page.evaluate(() => window.__ARROW_PRO_TEST__.getState());
  if (!final.solved) throw new Error(`Level ${level} not cleared: ${final.arrows.filter(a => !a.removed).length} left, status=${final.status}`);
  return { level, clicks, rotations, lives: final.lives };
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const results = {};
  try {
    for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      await maybeRouteThree(page);
      const errors = [];
      page.on('pageerror', e => errors.push(String(e)));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('requestfailed', r => errors.push(`Request failed: ${r.url()}`));
      await page.goto(`${BASE}/?test=1`, { waitUntil: 'networkidle' });
      await page.evaluate(() => localStorage.clear());
      await page.reload({ waitUntil: 'networkidle' });
      await sleep(400);

      const init = await page.evaluate(() => ({
        title: document.title,
        shape: document.querySelector('#shape-name').textContent,
        count: document.querySelector('#cell-count').textContent,
        webgl: !!document.querySelector('#game-canvas').getContext('webgl2'),
        hook: !!window.__ARROW_PRO_TEST__
      }));
      if (init.title !== 'Arrow Pro 3D' || !init.webgl || !init.hook || !init.count.includes('/') || init.shape === '—') {
        throw new Error(`Bad startup: ${JSON.stringify(init)}`);
      }

      // Every arrow is a bent multi-cell body.
      const st = await page.evaluate(() => window.__ARROW_PRO_TEST__.getState());
      if (!st.arrows.every(a => a.length >= 2)) throw new Error('Found a single-cell arrow');

      // Blocked feedback appears and clears.
      await page.evaluate(() => window.__ARROW_PRO_TEST__.reloadLevel(4));
      await sleep(100);
      if (!await page.evaluate(() => window.__ARROW_PRO_TEST__.forceBlockedScenario())) throw new Error('No blocked arrow on level 4');
      if (!await page.evaluate(() => window.__ARROW_PRO_TEST__.triggerBlockedFeedback())) throw new Error('Blocked feedback missing');
      await sleep(400);
      const after = await page.evaluate(() => window.__ARROW_PRO_TEST__.getState());
      if (after.status.includes('Blocked')) throw new Error('Blocked status did not clear');
      if (after.lives !== 2) throw new Error(`Blocked tap should cost a heart, lives=${after.lives}`);

      // Clear levels with real pointer clicks.
      const cleared = [];
      for (const level of viewport.width > 500 ? [1, 2, 3, 6, 9] : [1, 3]) cleared.push(await clearLevel(page, level, viewport));

      // Power-ups.
      await page.evaluate(() => window.__ARROW_PRO_TEST__.reloadLevel(5));
      await sleep(100);
      const p0 = (await page.evaluate(() => window.__ARROW_PRO_TEST__.getState())).power;
      await page.click('#pu-hint');
      await page.click('#pu-blast');
      const blocked = await page.evaluate(() => {
        const s = window.__ARROW_PRO_TEST__.getState();
        const a = s.arrows.find(x => !x.canSlide && !x.removed);
        return a ? a.id : -1;
      });
      if (blocked < 0) throw new Error('No blocked arrow to blast');
      await page.evaluate(id => window.__ARROW_PRO_TEST__.tap(id), blocked);
      await sleep(700);
      const s1 = await page.evaluate(() => window.__ARROW_PRO_TEST__.getState());
      if (!s1.arrows[blocked].removed) throw new Error('Blast did not remove a blocked arrow');
      const free = s1.arrows.find(a => a.canSlide && !a.removed);
      await page.evaluate(id => window.__ARROW_PRO_TEST__.tap(id), free.id);
      await sleep(1200);
      await page.click('#pu-undo');
      await sleep(600);
      const s2 = await page.evaluate(() => window.__ARROW_PRO_TEST__.getState());
      if (s2.arrows[free.id].removed) throw new Error('Undo did not bring the arrow back');
      if (s2.power.hint !== p0.hint - 1 || s2.power.blast !== p0.blast - 1 || s2.power.undo !== p0.undo - 1) {
        throw new Error(`Power-up counts wrong: ${JSON.stringify({ p0, now: s2.power })}`);
      }

      // Buttons.
      await page.getByRole('button', { name: /Next/ }).click();
      if (await page.locator('#level-num').textContent() !== '6') throw new Error('Next failed');
      await page.getByRole('button', { name: /Prev/ }).click();
      if (await page.locator('#level-num').textContent() !== '5') throw new Error('Prev failed');
      await page.getByRole('button', { name: /Random Shape/ }).click();
      await page.getByRole('button', { name: /Auto Spin/ }).click();
      if (!(await page.locator('#spin-btn').textContent()).includes('Stop')) throw new Error('Spin toggle failed');
      await page.getByRole('button', { name: /Stop Spin/ }).click();
      await page.locator('#level-input').fill('250');
      await page.getByRole('button', { name: /Load Level/ }).click();
      if (await page.locator('#level-num').textContent() !== '250') throw new Error('Load level 250 failed');

      if (errors.length) throw new Error(`Browser errors: ${errors.join(' | ')}`);
      results[`${viewport.width}x${viewport.height}`] = { init, cleared };
      await page.close();
    }

    // Generator: many levels, all solvable, all in bounds, all multi-cell.
    const page = await browser.newPage();
    await maybeRouteThree(page);
    await page.goto(`${BASE}/?test=1`, { waitUntil: 'networkidle' });
    const gen = await page.evaluate(() => {
      const bad = []; let arrows = 0;
      const levels = [...Array(120).keys()].map(i => i + 1).concat([500, 1000, 5000]);
      for (const level of levels) {
        const tower = window.ArrowTowerGenerator.generateTower({ level, seed: `gen-${level}` });
        const p = window.ArrowPuzzleGenerator.generate({ tower, level, seed: `gen-${level}` });
        arrows += p.total;
        const inMask = p.arrows.every(a => a.cells.every(c => tower.mask.has(`${c.x},${c.y},${c.z}`)));
        if (!p.solvable || !window.ArrowPuzzleGenerator.isSolvable(p.arrows, p.bounds) || p.total < 3 || !inMask ||
            p.arrows.some(a => a.cells.length < 2)) bad.push(level);
      }
      return { levels: levels.length, arrows, bad };
    });
    if (gen.bad.length) throw new Error(`Generator failures: ${gen.bad.join(',')}`);
    results.generator = gen;
    console.log(JSON.stringify({ result: 'PASS', ...results }, null, 2));
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
