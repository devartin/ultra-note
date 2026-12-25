// Spreadsheet Studio on the real desktop app: every template makes a real spreadsheet with numbers that check out.
//
//   hub          Quick setup (first run, nothing picked) made the default blank "Spreadsheet" (fix1 walk-enc#1), so the
//                subtitle counts "1 spreadsheet" in words, no metric errors; at 900 px the title stays whole (the header
//                actions wrap below it, fix1 r2); every click makes a new spreadsheet
//                ("Loan calculator", then "Loan calculator 2"), Blank ("Spreadsheet 2"), Project budget and Savings
//                too, each listed under Spreadsheets in the sidebar
//   loan         250,000 at 6.5% over 30 years: 1,580.17 a month, 360 periods ending Dec 1, 2056, shown in the
//                workspace's date format, never ISO (fix1 walk-plain#18); an extra 200 a month pays it off in fewer
//                periods, and the answers beside the inputs follow it (payment 1,780.17, less total interest, the
//                interest saved); =B4 typed in a template stays =B4 and =Rate commits
//   date format  with day-first dates in Settings a new loan shows its start and payoff as 01/01/2027 and 01/12/2056
//   checks       the Checks tab is green with a tick while the checks pass and turns red with a cross when the
//                principal is negative (cells too)
//   decision     no hidden tie in the sample (ranks 1, 2, 3; Option B best) and a real tie is named
//   split        a new expense and a fourth person: everyone is included and the balances net to zero
//   inventory    a new item row gets its value (1 × 3), the total includes it, the reorder list has room
//   timesheet    a shift in a new week gets its own weekly total, and its Log row works out its hours and week
//   blank        the Output sheet promises no charts
//   tune up      reaches its review and applies
//   checklist    exporting a spreadsheet to Excel ticks Studio's "Export to Excel" step
//
// NOT RUN since the 1.0 template change (budget, decision and split on one sheet, amounts in the workspace's currency): the
// sheet names and figures below were updated on a Mac, where this spec cannot run.
//
// Needs xdotool for the save dialog. Port from E2E_PORT (default 5200).
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopSession, sleep } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, onboardPlain, waitBoot } from '../lib/flows.mjs';
import { openTuneUp, setWindowSize } from '../lib/shell.mjs';
import { cells, cell, grab, gtkFile, MORE, toolMenu, input, put, style, toSheet, type } from './sheets-grid.mjs';

export const name = 'sheets-studio';
const here = dirname(fileURLToPath(import.meta.url));

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 5200);
  if (process.env.E2E_DBUS) process.env.DBUS_SESSION_BUS_ADDRESS = process.env.E2E_DBUS;
  const files = mkdtempSync(join(tmpdir(), 'ultranote-studio-'));
  const s = await desktopSession({ app: process.env.ULTRANOTE_BIN || resolve(here, '..', '..', '..', 'target', 'devurl', 'debug', 'emp-app'), port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: name });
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
  const openStudio = async () => {
    await u.click('Spreadsheet Studio', { within: 'aside' });
    await u.waitText('Start from a template', 15000);
    await sleep(800);
  };
  /** Click a template card; returns the new spreadsheet's title. */
  const template = async (label) => {
    await openStudio();
    const before = await u.hash();
    await s.exec(`const b=[...document.querySelectorAll('.st-tpl')].find(e=>e.textContent.includes(arguments[0]));b&&b.click()`, [label]);
    const t0 = Date.now();
    while (Date.now() - t0 < 15000 && (await u.hash()) === before) await sleep(250);
    if ((await u.hash()) === before) throw new Error(`"${label}" did not open a new spreadsheet`);
    if (!(await grab(s))) throw new Error(`"${label}" did not load`);
    return s.exec(`return document.querySelector('.emp-wb-title')?.value`);
  };
  const tabs = () => s.exec(`return [...document.querySelectorAll('.emp-sheet-tab')].map(t=>({name:t.textContent.trim(),color:t.getAttribute('data-color'),checks:t.getAttribute('data-checks')}))`);
  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { apps: ['Spreadsheets'], tasks: false });
    const ws = (await inv('workspace_list', {}))[0].id;
    const studio = (await inv('lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'spreadsheet-studio');
    if (!studio) throw new Error('Spreadsheet Studio was not set up');
    // Dates in Studio spreadsheets read in the workspace's date format (Settings, General), never ISO (fix1 walk-plain#18).
    const dateFormat = (await inv('settings_get', {})).vault?.dateFormat || 'full';
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const shown = (iso, fmt = dateFormat) => {
      const [y, m, d] = iso.split('-');
      if (fmt === 'mdy') return `${m}/${d}/${y}`;
      if (fmt === 'dmy') return `${d}/${m}/${y}`;
      if (fmt === 'ymd') return iso;
      return `${MON[Number(m) - 1]} ${Number(d)}, ${y}`;
    };
    const isoOf = (text, fmt = dateFormat) => {
      const t = String(text ?? '');
      let m;
      if (fmt === 'ymd') return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
      if (fmt === 'mdy' && (m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t))) return `${m[3]}-${m[1]}-${m[2]}`;
      if (fmt === 'dmy' && (m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t))) return `${m[3]}-${m[2]}-${m[1]}`;
      if ((m = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(t)) && MON.includes(m[1])) return `${m[3]}-${String(MON.indexOf(m[1]) + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
      return null;
    };
    const payoff = shown('2056-12-01');

    await step('hub', async () => {
      await u.hookErrors();
      await openStudio();
      const t = (await u.text('main')).replace(/\s+/g, ' ');
      expect(/· 1 spreadsheet\b/.test(t), `subtitle (Quick setup makes one blank spreadsheet): ${t.slice(0, 160)}`);
      const made = (await inv('workspace_open', { id: ws })).pages.filter((p) => p.kind === 'sheet' && !p.deletedAt).map((p) => p.title);
      expect(made.length === 1 && made[0] === 'Spreadsheet', `first run made ${JSON.stringify(made)}`);
      expect(!/Ultra Note/.test(t), 'the old product name is shown');
      await u.shot('hub');
      // fix1 r2: in a 900 px window the title is whole ("Spreadsheet Studio", not "Spreadshe…"): the header actions move
      // to their own line instead of cutting it short, and they all stay visible.
      const was = await fetch(`http://127.0.0.1:${port}/session/${s.id}/window/rect`).then((r) => r.json()).then((r) => r.value).catch(() => null);
      await setWindowSize(s, port, 900, 860);
      await sleep(700);
      const head = await s.exec(
        `const h=document.querySelector('.la-hero h1');const a=[...document.querySelectorAll('.la-hero-actions button')];` +
          `return h&&{text:h.textContent,cut:h.scrollWidth>h.clientWidth+1,actions:a.map(b=>{const r=b.getBoundingClientRect();return r.width>0&&r.right<=innerWidth+1})}`,
      );
      expect(head && head.text === 'Spreadsheet Studio' && !head.cut, `at 900 px the Studio title is cut short: ${JSON.stringify(head)}`);
      expect(head && head.actions.length >= 3 && head.actions.every(Boolean), `at 900 px a Studio header action is hidden: ${JSON.stringify(head)}`);
      await u.shot('hub-900');
      await setWindowSize(s, port, was?.width || 1440, was?.height || 900);
      await sleep(500);
    });

    await step('templates make spreadsheets', async () => {
      const titles = [];
      for (const label of ['Loan', 'Loan', 'Project budget', 'Savings', 'Blank']) {
        titles.push(await template(label));
        if (label === 'Loan' && titles.length === 1) {
          // The "created" toast sits above the sheet tabs, not over them (SH-32).
          const overlap = await s.exec(`const t=document.querySelector('.emp-toast');const f=document.querySelector('.emp-wb-footer');if(!t||!f)return null;const a=t.getBoundingClientRect(),b=f.getBoundingClientRect();return a.bottom>b.top+1&&a.top<b.bottom`);
          expect(overlap === false, `the created toast covers the sheet tabs (${overlap})`);
        }
      }
      expect(titles.join('|') === 'Loan calculator|Loan calculator 2|Project budget|Savings & compound interest|Spreadsheet 2', `titles ${titles.join(' | ')}`);
      const side = await u.text('aside');
      for (const t of ['Loan calculator', 'Loan calculator 2', 'Project budget']) expect(side.includes(t), `"${t}" is not under Spreadsheets in the sidebar`);
      await openStudio();
      expect(/· 6 spreadsheets/.test((await u.text('main')).replace(/\s+/g, ' ')), 'the Studio subtitle did not count 6 spreadsheets');
    });

    await step('loan', async () => {
      await template('Loan');
      // The answers sit next to the inputs (SH-N04).
      await toSheet(s, 'Inputs');
      const answers = await cells(s, 'D5:E8');
      expect(answers[0][0] === 'Payment per period' && answers[0][1] === '$1,580.17' && answers[2][1] === payoff, `answers beside the inputs (payoff ${payoff}): ${JSON.stringify(answers)}`);
      const start = await cell(s, 'B9');
      expect(start === shown('2027-01-01'), `the start date reads ${start}, not ${shown('2027-01-01')} (no ISO dates)`);
      const num = (v) => Number(String(v).replace(/[$,]/g, ''));
      const interest0 = num(answers[1][1]);
      expect(answers[3][0] === 'Interest saved by paying extra' && answers[3][1] === '$0.00', `interest saved with no extra: ${JSON.stringify(answers[3])}`);
      await toSheet(s, 'Calculations');
      const c = (await cells(s, 'B2:B5')).map((r) => r[0]);
      expect(c[0] === '$1,580.17' && c[2] === '360' && c[3] === payoff, `loan with no extra: ${c.join(' | ')}`);
      await toSheet(s, 'Inputs');
      await put(s, 'B8', '200');
      await toSheet(s, 'Calculations');
      await sleep(800);
      const periods = Number(await cell(s, 'B4'));
      expect(periods > 200 && periods < 360, `periods with an extra 200 a month: ${periods}`);
      // The answers beside the inputs follow the extra payment, not just the payoff date.
      await toSheet(s, 'Inputs');
      const extra = await cells(s, 'E5:E8');
      const [pay, interest, paidOff, saved] = extra.map((r) => r[0]);
      expect(pay === '$1,780.17', `payment with an extra 200: ${pay}`);
      expect(num(interest) < interest0 - 50000 && Math.abs(num(interest) + num(saved) - interest0) < 0.02, `interest ${interest} + saved ${saved} against ${interest0}`);
      expect(!!isoOf(paidOff) && isoOf(paidOff) < '2056-12-01', `paid off by ${paidOff}`);
      await toSheet(s, 'Calculations');
      // Writing your own formula in a template: =B4 stays a reference and a name commits on Enter.
      await type(s, 'K1', '=B4');
      expect((await input(s, 'K1')) === '=B4' && !(await s.exec('return !!window.__ctrl.edit')), `=B4 became ${await input(s, 'K1')}`);
      await type(s, 'K2', '=Rate');
      expect((await input(s, 'K2')) === '=Rate', `=Rate became ${await input(s, 'K2')}`);
      // A formula takes the format of the cell it reads.
      expect((await cell(s, 'K2')) === '6.50%', `=Rate shows ${await cell(s, 'K2')}`);
    });

    await step('checks', async () => {
      await toSheet(s, 'Inputs');
      await sleep(800);
      let t = (await tabs()).find((x) => x.name.startsWith('Checks'));
      expect(t?.color === 'green' && t?.checks === 'pass', `Checks tab while passing: ${JSON.stringify(t)}`);
      await type(s, 'B4', '-5');
      await sleep(1200);
      t = (await tabs()).find((x) => x.name.startsWith('Checks'));
      expect(t?.color === 'red' && t?.checks === 'fail', `Checks tab with a negative principal: ${JSON.stringify(t)}`);
      await u.shot('checks-failing');
      await toSheet(s, 'Checks');
      const st = await style(s, 'B2');
      expect((await cell(s, 'B2')) === 'FALSE' && st?.cf?.fill === '#FDE2E1', `failing check cell: ${await cell(s, 'B2')} ${JSON.stringify(st?.cf)}`);
      await toSheet(s, 'Inputs');
      await type(s, 'B4', '250000');
      await sleep(1200);
      t = (await tabs()).find((x) => x.name.startsWith('Checks'));
      expect(t?.checks === 'pass', 'the Checks tab did not turn back to passing');
    });

    // 1.0: the ranking and the winner stand beside the scores, on the first sheet.
    await step('decision', async () => {
      await template('Decision');
      await toSheet(s, 'Decision');
      const ranks = (await cells(s, 'G7:G9')).map((r) => r[0]).sort().join(',');
      expect(ranks === '1,2,3', `sample ranks ${ranks}`);
      expect((await cell(s, 'B11')) === 'Option B', `best option ${await cell(s, 'B11')}`);
      await put(s, 'D9', '8');
      await sleep(800);
      expect((await cell(s, 'B11')) === 'Tie: Option B and Option C', `a tie reads "${await cell(s, 'B11')}"`);
    });

    // 1.0: the expenses and the balances are on one sheet.
    await step('split', async () => {
      await template('Split');
      await toSheet(s, 'Expenses');
      await put(s, 'A8', '2026-11-23');
      await put(s, 'B8', 'Hotel');
      await put(s, 'C8', 'Cy');
      await put(s, 'D8', '300');
      await put(s, 'F8', 'Dee');
      await sleep(800);
      const b = await cells(s, 'F5:H8');
      expect(b.map((r) => r[0]).join(',') === 'Ana,Ben,Cy,Dee', `people ${b.map((r) => r[0]).join(',')}`);
      const net = b.reduce((a, r) => a + Number(String(r[2]).replace(/[$,]/g, '')), 0);
      expect(Math.abs(net) < 0.01, `balances net to ${net}`);
      expect(b[3][2] === '-$123.75', `Dee's share of 495 is −123.75, shows ${b[3][2]}`);
    });

    await step('inventory', async () => {
      await template('Inventory');
      await toSheet(s, 'Items');
      await put(s, 'A6', 'Tape');
      await put(s, 'B6', '1');
      await put(s, 'C6', '3');
      await put(s, 'D6', '2');
      expect((await cell(s, 'E6')) === '$3.00', `new item value ${await cell(s, 'E6')}`);
      await toSheet(s, 'Calculations');
      await sleep(800);
      const calc = await cells(s, 'A1:B7');
      const flat = calc.flat().join('|');
      expect(/413/.test(calc[0][1]) && /Tape/.test(flat) && !/#SPILL/.test(flat), `inventory: ${flat}`);
    });

    await step('timesheet', async () => {
      await template('Timesheet');
      await toSheet(s, 'Log');
      await put(s, 'A7', '2026-12-01');
      await put(s, 'B7', '09:00');
      await put(s, 'C7', '17:00');
      await put(s, 'D7', '0');
      const row = await cells(s, 'E7:F7');
      expect(row[0][0] === '8.00' && row[0][1] === '49', `the new Log row's hours and week: ${JSON.stringify(row[0])}`);
      await toSheet(s, 'Calculations');
      await sleep(1000);
      const w = await cells(s, 'A2:B3');
      expect(w[0][0] === '48' && w[0][1] === '40.00' && w[1][0] === '49' && w[1][1] === '8.00', `weekly totals ${JSON.stringify(w)}`);
      expect(!/1900/.test(await input(s, 'B2')), 'a time shows as a 1900 date');
    });

    await step('blank', async () => {
      await template('Blank');
      await toSheet(s, 'Output');
      const out = await cell(s, 'A2');
      expect(out && !/chart/i.test(out), `the Blank Output sheet says "${out}"`);
    });

    await step('tune up', async () => {
      await openStudio();
      await openTuneUp(s);
      await u.waitText('Sheets in each template', 10000);
      let applied = false;
      for (let i = 0; i < 5 && !applied; i++) {
        applied = await s.exec(`const b=[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.trim().startsWith('Apply tune-up'));if(!b)return false;b.click();return true`);
        if (!applied) {
          await s.exec(`const b=[...document.querySelectorAll('[role=dialog] button')].find(b=>/^(Continue|Next)/.test(b.textContent.trim()));b&&b.click()`);
          await sleep(1200);
        }
      }
      expect(applied, 'Tune up never reached its review step');
      await u.waitText('is tuned up', 15000);
      await u.click('Close', { within: '[role=dialog]' }).catch(() => undefined);
    });

    await step('export ticks the checklist', async () => {
      let inst = (await inv('lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'spreadsheet-studio');
      expect(inst.checklist.find((c) => c.id === 'export')?.done === false, 'Export to Excel was ticked before any export');
      await template('Budget');
      const xl = join(files, 'budget.xlsx');
      await toolMenu(s, port, MORE, 'Export as Excel');
      await gtkFile(s, xl, { save: true });
      await u.waitText('Export complete', 15000);
      expect(existsSync(xl), 'the export wrote no file');
      await sleep(1500);
      inst = (await inv('lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'spreadsheet-studio');
      expect(inst.checklist.find((c) => c.id === 'export')?.done === true, 'Export to Excel was not ticked by an export');
      // The budget is one sheet; a changelog comes only when the structure asks for one.
      expect(!(await tabs()).some((x) => x.name.startsWith('Changelog')), 'the budget has a Changelog nobody asked for');
      await toSheet(s, 'Budget');
      expect((await cell(s, 'C5')) === '$800.00', `left to assign ${await cell(s, 'C5')}`);
    });

    await step('dates follow the date format setting', async () => {
      await inv('settings_set_vault', { patch: { dateFormat: 'dmy' } });
      try {
        await template('Loan');
        await toSheet(s, 'Inputs');
        const start = await cell(s, 'B9');
        const paid = await cell(s, 'E7');
        expect(start === '01/01/2027' && paid === '01/12/2056', `day-first dates: start ${start}, paid off ${paid}`);
        await u.shot('loan-day-first');
      } finally {
        await inv('settings_set_vault', { patch: { dateFormat } });
      }
    });

    const errs = await u.errors();
    problems.push(...errs.map((e) => `console: ${e}`));
  } finally {
    await endSession(s);
    rmSync(files, { recursive: true, force: true });
  }
  return problems;
}
