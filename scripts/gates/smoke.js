/**
 * Smoke gate: opens every route in routes.json in each theme, in one session per theme, and writes a screenshot of
 * each plus report.json to OUT. Fails (exit code 1) on a page or console error, an error, missing or not-set-up
 * screen, sideways scrolling or emoji.
 *
 *   PORT=1702 [THEMES=light,dark] [SEED=demo] [OUT=dir] [WAIT=ms] [ROUTES=home,@money-hq/budget] node scripts/gates/smoke.js
 */
const fs = require('fs');
const path = require('path');
const { parseArgs, launch, appUrl, resolveRoutes, deadReason, closeDialogs } = require('./lib');
const names = process.env.ROUTES ? process.env.ROUTES.split(',') : JSON.parse(fs.readFileSync(path.join(__dirname, 'routes.json'), 'utf8'));
const themes = (process.env.THEMES || 'light,dark').split(',');
const OUT = process.env.OUT || path.join(__dirname, '..', 'smoke');
const SEED = process.env.SEED || 'demo';
fs.mkdirSync(OUT, { recursive: true });
const opts = { ...parseArgs([]), port: Number(process.env.PORT || 1420), seed: SEED };
const EMOJI = /\p{Extended_Pictographic}/u;
(async () => {
  const b = await launch();
  const routes = await resolveRoutes(b, opts, names);
  const report = [];
  for (const theme of themes) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme === 'light' ? 'light' : 'dark' });
    await ctx.addInitScript((t) => { try { localStorage.setItem('emp.boot', JSON.stringify({ theme: t, accent: 'graphite', motion: 'system', density: 'comfortable', textSize: 'm' })); } catch {} }, theme);
    const p = await ctx.newPage();
    let errs = [], warns = [];
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 300)); else if (m.type() === 'warning') warns.push(m.text().slice(0, 200)); });
    await p.goto(appUrl(opts, '/home'), { waitUntil: 'networkidle' });
    await p.waitForTimeout(1500);
    for (const { name: r, route } of routes) {
      errs = []; warns = [];
      await p.evaluate((h) => { location.hash = h; }, '#' + route);
      await p.waitForTimeout(+(process.env.WAIT || 1400));
      const info = await p.evaluate((src) => {
        const EM = new RegExp(src, 'u');
        const de = document.documentElement;
        const docOverflowX = Math.max(de.scrollWidth, document.body.scrollWidth) - innerWidth;
        const bodyScrollY = Math.max(de.scrollHeight, document.body.scrollHeight) - innerHeight;
        const emoji = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n; while ((n = walker.nextNode())) {
          const s = n.nodeValue.replace(/[©™®]/g, '');
          if (EM.test(s)) { const el = n.parentElement; const cs = el && getComputedStyle(el); if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) continue; emoji.push(s.trim().slice(0, 60) + ' <' + (el ? el.tagName.toLowerCase() + '.' + (typeof el.className === 'string' ? el.className.split(' ')[0] : '') : '') + '>'); }
        }
        for (const el of document.querySelectorAll('[aria-label],[title],[alt],[placeholder]')) {
          for (const a of ['aria-label', 'title', 'alt', 'placeholder']) { const v = (el.getAttribute(a) || '').replace(/[©™®]/g, ''); if (EM.test(v)) emoji.push('@' + a + '=' + v.slice(0, 60)); }
        }
        for (const el of document.querySelectorAll('body *')) {
          for (const ps of ['::before', '::after']) { const c = getComputedStyle(el, ps).content; if (c && c !== 'none' && c !== 'normal' && EM.test(c.replace(/[©™®]/g, ''))) emoji.push(ps + ' ' + c.slice(0, 20) + ' <' + el.tagName.toLowerCase() + '>'); }
        }
        const h1 = (document.querySelector('main h1, h1') || {}).innerText || '';
        return { docOverflowX, bodyScrollY, emoji: [...new Set(emoji)].slice(0, 8), h1: h1.slice(0, 50), title: document.title };
      }, EMOJI.source);
      const dead = await deadReason(p, route);
      const name = theme + '_' + r.replace(/[^\w.-]+/g, '_').slice(0, 60);
      await p.screenshot({ path: `${OUT}/${name}.jpg`, type: 'jpeg', quality: 55 });
      report.push({ theme, r, errs: [...new Set(errs)].slice(0, 6), warns: [...new Set(warns)].slice(0, 3), dead, ...info });
      // Settings and the shortcuts sheet are dialogs: they would stay open over every route after them.
      await closeDialogs(p);
    }
    await ctx.close();
  }
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
  let bad = 0;
  for (const x of report) {
    if (x.errs.length || x.docOverflowX > 0 || x.dead || x.emoji.length) { bad++; console.log(JSON.stringify(x)); }
  }
  console.log('done', report.length, 'flagged', bad);
  await b.close();
  if (bad) process.exitCode = 1;
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
