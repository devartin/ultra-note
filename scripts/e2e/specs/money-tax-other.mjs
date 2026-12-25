// Taxes outside the US on the real desktop app (r5-fin-taxother): the Generic organizer a person gets by choosing
// another country in the Taxes set-up, and a tune-up back to the United States.
//
//   currency  Settings → General → Currency set to EUR (saved, and Settings still reads EUR a moment later).
//   setup     Set up Taxes: Country → Germany says "Generic organizer"; the set-up asks no US questions (filing
//             status, income, payments, deadline reminders), its preview names no US deadline or reminder and counts
//             "3 databases · 1 dashboard"; "Create Taxes" builds it.
//   organizer the hub is the organizer ("<year> · Germany · Organizer, no tax estimate", "Last year’s tax return"),
//             with no US wording (US Federal, W-2, 1099, IRS, estimated payments, Standard deduction, ...); no US pages
//             (Estimator, Quarterly payments, ...); the Document checklist has no US forms; the Deductions & credits
//             categories are the generic ones. A deduction of 250 reads in euros on the hub ("Logged €250", its
//             category line) and in its database, never in dollars. The workspace currency then changes to GBP: the
//             Deductions database keeps the euros it was made with, and so does the hub ("Logged €250", never £).
//   tuneup    Tune up Taxes → Country → United States: the review adds the US pages (Estimator, Quarterly payments),
//             "Apply tune-up" ends "Taxes is tuned up" with "Added ..."; the hub is then the US one (Estimator and
//             Quarterly payments tabs), the Document checklist lists W-2, and the deduction logged before stays.
//
// Two passes: a plain workspace, then an encrypted one (first run with a password). E2E_TAX_PASSES=plain or
// =encrypted runs one of them. Port from E2E_PORT (default 5200).
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, onboardEncrypted, waitBoot } from '../lib/flows.mjs';
import { onboard } from './money.mjs';

export const name = 'money-tax-other';
const here = dirname(fileURLToPath(import.meta.url));
const norm = (t) => String(t ?? '').replace(/[‘’]/g, "'").replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const PASSWORD = 'plinth-ocelot-marzipan-quaver-87';
const COUNTRY = 'Germany';
const CURRENCY = 'EUR';
// Words only the US organizer uses.
const US = /US Federal|US federal|Estimated balance|Marginal rate|Standard deduction|Quarterly payments|[Ee]stimated payments?|W-2|1099|\bIRS\b|Form 1040|Filing status|\bAGI\b/;
const US_PAGES = /Estimator|Quarterly payments|Preparer packet|Year-end planning|Record retention|Estimated payments/;
const US_ONLY_CATS = ['State & local taxes', 'HSA contribution', 'Traditional IRA contribution'];

export default async function run({ shots }) {
  const which = (process.env.E2E_TAX_PASSES || 'plain,encrypted').split(',').map((x) => x.trim());
  const problems = [];
  for (const kind of ['plain', 'encrypted']) {
    if (!which.includes(kind)) continue;
    const found = await pass({ shots, encrypted: kind === 'encrypted' });
    problems.push(...found.map((x) => `${kind}: ${x}`));
  }
  return problems;
}

async function pass({ shots, encrypted }) {
  const port = Number(process.env.E2E_PORT || 5200);
  if (process.env.E2E_DBUS) process.env.DBUS_SESSION_BUS_ADDRESS = process.env.E2E_DBUS;
  const s = await desktopSession({ app: process.env.ULTRANOTE_BIN || resolve(here, '..', '..', '..', 'target', 'devurl', 'debug', 'emp-app'), port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: encrypted ? `${name}-enc` : name });
  const problems = [];
  const expect = (ok, what) => {
    if (!ok) problems.push(what);
  };
  const step = async (label, fn) => {
    try {
      await fn();
    } catch (e) {
      problems.push(`${label}: ${e.message}`);
      await u.shot(`fail-${label.replace(/\W+/g, '_')}`).catch(() => undefined);
    }
  };
  const inv = async (cmd, req) => {
    const r = await s.execAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(r=>done({ok:r}),e=>done({err:(e&&e.message)||JSON.stringify(e)}))`, [cmd, req]);
    if (r.err) throw new Error(`${cmd}: ${r.err}`);
    return r.ok;
  };
  const waitFor = async (fn, ms, what) => {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < ms) {
      last = await fn();
      if (last) return last;
      await sleep(300);
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  const main = async () => norm(await s.exec(`return document.querySelector('main')?.innerText ?? ''`));
  const wiz = async () => norm(await s.exec(`return document.querySelector('.la-wiz')?.innerText ?? ''`));
  // A wizard button by its own words (without a keyboard hint such as "Continue ↵").
  const wizButton = (label, prefix = false) =>
    s.exec(
      `const own=e=>{const c=e.cloneNode(true);c.querySelectorAll('kbd,.emp-kbd,[class*=kbd]').forEach(k=>k.remove());return c.textContent.replace(/\\s+/g,' ').trim()};` +
        `const b=[...document.querySelectorAll('.la-wiz button')].find(e=>!e.disabled&&(arguments[1]?own(e).startsWith(arguments[0]):own(e)===arguments[0]));if(!b)return false;b.click();return true`,
      [label, prefix],
    );
  // Opens the set-up's Country list and picks `label`.
  const pickCountry = async (label) => {
    await s.exec(`const b=[...document.querySelectorAll('.la-wiz button[aria-haspopup=listbox]')].find(x=>x.offsetParent);b&&b.click()`);
    return waitFor(
      async () => s.exec(`const o=[...document.querySelectorAll('[role=listbox] [role=option]')].find(e=>e.textContent.trim()===arguments[0]);if(!o)return null;o.click();return true`, [label]),
      5000,
      `the ${label} option`,
    ).catch(() => false);
  };
  const today = iso(new Date());
  // Euros as the app writes them (whole units, as the hub shows tax figures).
  const eur = new Intl.NumberFormat('en-US', { style: 'currency', currency: CURRENCY, maximumFractionDigits: 0 }).format(250);

  try {
    await waitBoot(s, u);
    if (encrypted) await onboardEncrypted(s, u, { apps: [], tasks: false, password: PASSWORD });
    else await onboard(s, u, []);
    await sleep(1500);
    const ws = (await inv('workspace_list', {}))[0].id;
    let taxes = null;
    let year = null;
    const taxPages = async () => (await inv('workspace_open', { id: ws })).pages.filter((p) => p.appInstanceId === taxes && !p.deletedAt);
    const taxDb = async (re) => (await taxPages()).find((p) => p.kind === 'database' && re.test(p.title))?.id ?? null;
    const titles = async (dbId) => {
      const schema = await inv('db_get_schema', { id: dbId });
      const t = schema.database.primaryPropId;
      const res = await inv('db_query', { databaseId: dbId, window: { offset: 0, limit: 200 }, reqId: 1 });
      return res.rows.map((r) => (r.values[t]?.t === 'text' ? r.values[t].v.map((x) => x.text).join('') : ''));
    };
    const categories = async () => {
      const id = await taxDb(/Deductions & credits/);
      if (!id) return null;
      const p = (await inv('db_get_schema', { id })).properties.find((x) => x.role === 'taxded.category');
      return (p?.config?.options ?? []).map((o) => o.name);
    };
    const hub = async (ready) => {
      await u.route(`#/app/${taxes}`);
      return waitFor(async () => {
        const t = await main();
        return ready(t) ? t : null;
      }, 20000, 'the Taxes hub').catch(async () => main());
    };

    // Settings → General → Currency → `code`; true once it is saved and Settings still reads it a moment later.
    const chooseCurrency = async (code) => {
      await u.route('#/settings/general');
      await u.waitText('Currency', 15000);
      await sleep(500);
      await s.exec(`const b=document.querySelector('button[aria-label="Currency"][aria-haspopup=listbox]');b&&b.scrollIntoView({block:'center'});b&&b.click()`);
      await sleep(400);
      await s.keys(code);
      const picked = await waitFor(
        async () => s.exec(`const o=[...document.querySelectorAll('[role=listbox] [role=option]')].find(e=>e.textContent.trim().startsWith(arguments[0]+' ·'));if(!o)return null;o.click();return true`, [code]),
        5000,
        `the ${code} currency`,
      ).catch(() => false);
      expect(picked, `Settings: no ${code} in the Currency list`);
      const set = await waitFor(async () => ((await inv('settings_get', {})).vault?.baseCurrency === code ? true : null), 10000, `the currency to be ${code}`).catch(() => false);
      expect(set, `Settings: the workspace currency is not ${code} after choosing it`);
      // What the app shows, not only what it saved: Settings still reads it a moment later.
      await sleep(1500);
      const shown = await s.exec(`return document.querySelector('button[aria-label="Currency"][aria-haspopup=listbox]')?.textContent.trim() ?? ''`);
      expect(shown.includes(code), `Settings: the Currency picker reads ${JSON.stringify(shown)} after choosing ${code}`);
      await u.shot(`currency-${code}`);
      await s.keys(KEY.escape);
      await sleep(600);
      return picked && set;
    };

    await step('currency', async () => {
      await chooseCurrency(CURRENCY);
    });

    await step('setup', async () => {
      await u.route('#/lifeapps/tax-organizer');
      await u.waitText('Set up Taxes', 20000);
      await sleep(600);
      expect(await pickCountry(COUNTRY), `Taxes: no "${COUNTRY}" in the country list`);
      const generic = await waitFor(async () => ((await wiz()).includes('Generic organizer: documents, deductions and deadlines you add. No tax estimate.') ? true : null), 5000, 'the Generic organizer note').catch(() => false);
      expect(generic, `Taxes: picking ${COUNTRY} does not say "Generic organizer"`);
      const usPreview = /Next deadline|Apr 15|Jan 15|Deadline reminders|Estimated payment reminder|Estimator|Quarterly payments/;
      const side0 = await waitFor(async () => {
        const t = norm(await s.exec(`return document.querySelector('.la-wiz .la-wiz-side')?.innerText ?? ''`));
        return t && !usPreview.test(t) ? t : null;
      }, 8000, `the ${COUNTRY} preview`).catch(async () => norm(await s.exec(`return document.querySelector('.la-wiz .la-wiz-side')?.innerText ?? ''`)));
      expect(!usPreview.test(side0), `Taxes for ${COUNTRY}, first step preview: ${side0.slice(0, 400)}`);
      await u.shot('setup-country');
      const asked = [];
      let counts = '';
      let side = '';
      let made = false;
      for (const t0 = Date.now(); Date.now() - t0 < 60000 && !made; ) {
        await sleep(450);
        const t = await s.exec(`return document.querySelector('.la-wiz .la-q-title')?.textContent.trim()||null`);
        if (t && !asked.includes(t)) asked.push(t);
        counts = (await s.exec(`return document.querySelector('.la-wiz .la-preview-counts')?.textContent.trim()||''`)) || counts;
        side = norm(await s.exec(`return document.querySelector('.la-wiz .la-wiz-side')?.innerText ?? ''`)) || side;
        made = await wizButton('Create Taxes');
        if (!made) await wizButton('Continue');
      }
      expect(made, 'the Taxes set-up never offered "Create Taxes"');
      expect(!asked.some((t) => /Filing status|income|deductions|Payments so far|prepare the return|Deadline reminders/i.test(t)), `Taxes for ${COUNTRY} asks US questions: ${JSON.stringify(asked)}`);
      expect(counts === '3 databases · 1 dashboard', `Taxes for ${COUNTRY}: "What gets created" reads ${JSON.stringify(counts)}`);
      expect(!usPreview.test(side), `Taxes for ${COUNTRY}, preview: ${side.slice(0, 400)}`);
      taxes = await waitFor(async () => (await inv('lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'tax-organizer')?.id, 60000, 'the Taxes app');
      await waitFor(async () => ((await u.hash()).startsWith('#/app/') ? true : null), 30000, 'the Taxes hub').catch(() => undefined);
      // The build stage's veil lifts off the new hub (lifeapps handoff.ts) before anything is judged or pictured.
      const t0 = Date.now();
      await waitFor(async () => ((await s.exec(`return !document.querySelector('.la-handoff')`)) ? true : null), 8000, 'the hand-off veil to lift').catch(() => undefined);
      console.log(`[${name}${encrypted ? ' enc' : ''}] hand-off veil gone ${Date.now() - t0} ms after the hub opened`);
      const answers = (await inv('kv_get', { ns: 'ui.lifeapps', key: `answers:${taxes}` })) ?? {};
      year = answers.jurisdiction?.year ?? new Date().getFullYear();
      expect(answers.jurisdiction?.country === 'DE', `the stored answers name ${JSON.stringify(answers.jurisdiction)}`);
    });

    await step('organizer', async () => {
      if (!taxes) throw new Error('no Taxes app');
      const t = await hub((x) => /Organizer, no tax estimate/.test(x) && /Last year[’']s tax return/.test(x));
      expect(new RegExp(`${year} · ${COUNTRY} · Organizer, no tax estimate`).test(t), `the organizer's subtitle: ${t.slice(0, 300)}`);
      expect(/Last year[’']s tax return/.test(t), `the organizer lists no "Last year’s tax return": ${t.slice(0, 400)}`);
      expect(!US.test(t), `the organizer uses US wording (${(t.match(US) || [''])[0]}): ${t.slice(0, 500)}`);
      expect(!/\$/.test(t), `the organizer shows dollars: ${t.slice(0, 400)}`);
      await sleep(600);
      await u.shot('organizer');
      const made = (await taxPages()).map((p) => p.title);
      expect(!made.some((x) => US_PAGES.test(x)), `Taxes for ${COUNTRY} made US pages: ${JSON.stringify(made)}`);
      const docs = await titles(await taxDb(/Document checklist/));
      expect(docs.some((x) => /Last year.s tax return/.test(x)) && !docs.some((x) => /W-2|1099|1098/.test(x)), `the Document checklist: ${JSON.stringify(docs)}`);
      const cats = await categories();
      expect(!!cats && !cats.some((c) => US_ONLY_CATS.includes(c)) && cats.includes('Charitable gifts'), `the Deductions & credits categories: ${JSON.stringify(cats)}`);

      // A deduction of 250, in the workspace's currency everywhere it shows.
      await inv('tax_deduction_add', { instanceId: taxes, desc: 'Food bank donation', date: today, category: 'charity', amount: '250', year });
      const logged = await hub((x) => x.includes(`Logged ${eur}`));
      expect(logged.includes(`Logged ${eur}`), `the organizer's Deductions do not read "Logged ${eur}": ${(logged.match(/Deductions.{0,160}/) || [logged.slice(0, 300)])[0]}`);
      expect(new RegExp(`Charitable gifts\\s*${eur.replace(/[$€£]/g, (c) => `\\${c}`)}`).test(logged), `the organizer's Deductions do not list "Charitable gifts ${eur}": ${(logged.match(/Deductions.{0,200}/) || [''])[0]}`);
      expect(!/\$\s?250/.test(logged), `the deduction shows in dollars: ${(logged.match(/Deductions.{0,160}/) || [''])[0]}`);
      await u.shot('organizer-deduction');
      const dedId = await taxDb(/Deductions & credits/);
      await u.route(`#/page/${dedId}`);
      const page = await waitFor(async () => {
        await s.exec(`for(const e of document.querySelectorAll('main *')){if(e.scrollWidth>e.clientWidth+40&&getComputedStyle(e).overflowX!=='visible'){e.scrollLeft=e.scrollWidth}}`);
        const x = await main();
        return x.includes('Food bank donation') && /€\s?250/.test(x) ? x : null;
      }, 15000, 'the deduction in its database').catch(async () => main());
      expect(/€\s?250/.test(page) && !/\$\s?250/.test(page), `the Deductions & credits database does not show €250: ${page.slice(0, 400)}`);
      await u.shot('deductions-db');

      // A new workspace currency: the database keeps the euros it was made with, and the hub reads as it does.
      if (!(await chooseCurrency('GBP'))) return;
      const after = await hub((x) => x.includes(`Logged ${eur}`));
      expect(after.includes(`Logged ${eur}`) && !/£\s?250/.test(after), `after the workspace currency became GBP the organizer's Deductions read: ${(after.match(/Deductions.{0,160}/) || [after.slice(0, 300)])[0]}`);
      await u.shot('organizer-gbp');
    });

    await step('tuneup', async () => {
      if (!taxes) throw new Error('no Taxes app');
      await u.route('#/lifeapps');
      const btn = await waitFor(async () => ((await s.exec(`return !!document.querySelector('button[aria-label="Tune up Taxes"]')`)) ? true : null), 15000, 'Tune up Taxes').catch(() => false);
      expect(btn, 'no "Tune up Taxes" in the Apps gallery');
      if (!btn) return;
      await s.exec(`document.querySelector('button[aria-label="Tune up Taxes"]').click()`);
      await u.waitText('Where and for which year?', 15000);
      await sleep(600);
      expect(await pickCountry('United States'), 'Taxes tune-up: no "United States" in the country list');
      let review = '';
      let ready = false;
      for (const t0 = Date.now(); Date.now() - t0 < 60000 && !ready; ) {
        await sleep(450);
        ready = await s.exec(`return [...document.querySelectorAll('.la-wiz button')].some(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled)`);
        if (!ready) await wizButton('Continue');
      }
      expect(ready, 'the Taxes tune-up never offered "Apply tune-up"');
      const adds = await waitFor(async () => {
        const l = await s.exec(`return [...document.querySelectorAll('.la-diff [data-diff-line=add]')].map(l=>(l.lastElementChild?.textContent??'').trim())`);
        return l.includes('Estimator') && l.includes('Quarterly payments') ? l : null;
      }, 10000, 'the review to add the US pages').catch(async () => s.exec(`return [...document.querySelectorAll('.la-diff [data-diff-line]')].map(l=>l.getAttribute('data-diff-line')+':'+(l.lastElementChild?.textContent??'').trim())`));
      review = norm(await s.exec(`return document.querySelector('.la-wiz .la-diff')?.innerText ?? ''`));
      expect(Array.isArray(adds) && adds.includes('Estimator') && adds.includes('Quarterly payments'), `the tune-up to the US does not add Estimator and Quarterly payments: ${JSON.stringify(adds)} / ${review.slice(0, 400)}`);
      expect(!review.includes('No changes yet'), `the tune-up review reads "No changes yet": ${review.slice(0, 300)}`);
      await u.shot('tuneup-review');
      const applied = await s.exec(`const b=[...document.querySelectorAll('.la-wiz button')].find(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled);if(!b)return false;b.click();return true`);
      expect(applied, 'Taxes tune-up: "Apply tune-up" could not be pressed');
      await u.waitText('Taxes is tuned up', 60000);
      await sleep(600);
      const done = await s.exec(`return [...document.querySelectorAll('.la-wiz .la-build-row')].map(r=>r.innerText.replace(/\\s+/g,' ').trim())`);
      expect(done.some((t) => /^Added .*Estimator/.test(t)), `the tune-up's done screen: ${JSON.stringify(done)}`);
      await u.shot('tuneup-done');
      await s.keys(KEY.escape);
      await sleep(800);
      const made = await waitFor(async () => {
        const t = (await taxPages()).map((p) => p.title);
        return t.includes('Estimator') && t.includes('Quarterly payments') ? t : null;
      }, 30000, 'the US pages').catch(async () => (await taxPages()).map((p) => p.title));
      expect(made.includes('Estimator') && made.includes('Quarterly payments'), `after the tune-up to the US the app has ${JSON.stringify(made)}`);
      const docs = await waitFor(async () => {
        const d = await titles(await taxDb(/Document checklist/));
        return d.includes('W-2') ? d : null;
      }, 30000, 'W-2 in the Document checklist').catch(async () => titles(await taxDb(/Document checklist/)));
      expect(docs.includes('W-2'), `after the tune-up to the US the Document checklist reads ${JSON.stringify(docs)}`);
      const ded = await titles(await taxDb(/Deductions & credits/));
      expect(ded.includes('Food bank donation'), `the deduction logged before the tune-up is gone: ${JSON.stringify(ded)}`);
      const cats = await categories();
      expect(!!cats && US_ONLY_CATS.every((c) => cats.includes(c)), `after the tune-up to the US the deduction categories read ${JSON.stringify(cats)}`);
      const us = await hub((x) => !/Organizer, no tax estimate/.test(x) && /Estimator/.test(x) && /Quarterly payments/.test(x));
      const tabs = await s.exec(`return [...document.querySelectorAll('main [role=tab]')].map(t=>t.textContent.replace(/\\s+/g,' ').trim())`);
      expect(!/Organizer, no tax estimate/.test(us) && tabs.some((x) => x.startsWith('Estimator')) && tabs.some((x) => x.startsWith('Quarterly payments')), `after the tune-up to the US the hub is not the US one: tabs ${JSON.stringify(tabs)}, ${us.slice(0, 300)}`);
      await u.shot('us-hub');
    });

    const errs = await u.errors();
    expect(!errs.length, `console errors: ${errs.join(' | ')}`);
  } finally {
    await endSession(s);
  }
  return problems;
}
