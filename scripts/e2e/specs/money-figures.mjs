// Money and Investments figures a newcomer meets first, on the real desktop app (fix round 1, finance lane).
//
//   Figures     one expense and no budget (Checking at −$42.80): the Overview names the overdraft ("Overdrawn",
//               "Checking is below zero") with the same amount as the net-worth Debts, never "Nothing owed" beside it
//               (e2e-a#7, e2e-b#6, walk-plain#9, walk-enc#8); the net-worth chart asks for a second month rather than
//               "2+ transactions", and no "(0.0%) since" change is claimed from one month (e2e-b#5); the Emergency fund
//               caption is not clipped at 1280×820 (e2e-b#7). Home calls nothing "over budget" while nothing is
//               assigned (walk-enc#7); under the wizard's 50/30/20 budget its Money line reads the Overview's own left
//               to spend, below zero before any income, never "Set a budget" (fix 2C r2, MO-15 no-income edge).
//   Edit        a transaction's payee and amount are edited in place from the payee and from the row menu, the
//               balance follows, and the toast's Undo puts them back (walk-enc#2).
//               A new spelling of the payee (capitals only) is shown, and its Undo puts the old one back (fix1 review);
//               moving another transaction onto it with other capitals renames nothing, and Undo restores it (r3).
//   900 px      the payee column keeps its width and its header does not run into Category; Budget category names
//               are not truncated (walk-plain#1, walk-enc#3, walk-enc#13). With the side panel open at 1100 px
//               nothing hangs past the Transactions or Budget card and no name is cut (fix1 review); at 900 and
//               1000 px with the panel every Money tab and Investments fit their column (fix1 r3 review).
//   Investments with nothing held: "No holdings yet" (no "Prices as of"), no "Rebuild lots" in the header (the app menu
//               has "Recalculate cost basis"), no "Example starting points" footer (e2e-b#8, walk-plain#14); the first
//               trade shows at once (walk-plain#11) and, unpriced, claims no change today (fix1 review); tile ink
//               reads at ≥ 4.5:1 in Dark (walk-enc#11); after a
//               relaunch the positions show without waiting for prices (walk-enc#12). With a holding, at 900, 1000
//               and 1100 px with the side panel, the hero's six ranges and its figures stay in view (fix1 r4 review),
//               and a click on each reaches it, not the chart's hidden "View as table" chip (fix 2C r1-fin-r4#1).
//   Markets     a first visit reads the watchlists and the Investments summary once each (K2), and asks for prices,
//               names and sparklines once, the watchlist rows with the strip (fix 2C marketdup).
//   Debt plan   a card added while the Debt planner is open shows up in it (K3).
//
// Market data is not needed (holdings without quotes are valued at cost).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, waitBoot, waitHome } from '../lib/flows.mjs';
import { setWindowSize } from '../lib/shell.mjs';
import { onboard, press, setInput } from './money.mjs';

export const name = 'money-figures';

const norm = (s) => String(s ?? '').replace(/[‘’]/g, "'").replace(/ /g, ' ').replace(/\s+/g, ' ').trim();

/** WCAG contrast of each Treemap tile's text against its tile as drawn (fill × opacity over what is under it). */
const TILE_CONTRAST = `
  const parse=c=>{const m=String(c||'').match(/rgba?\\(([^)]+)\\)/);if(!m)return null;const p=m[1].split(/[\\s,\\/]+/).filter(Boolean).map(Number);return{r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1}};
  const mix=(a,b,o)=>({r:a.r*o+b.r*(1-o),g:a.g*o+b.g*(1-o),b:a.b*o+b.b*(1-o),a:1});
  const lin=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)};
  const L=c=>0.2126*lin(c.r)+0.7152*lin(c.g)+0.0722*lin(c.b);
  const ratio=(a,b)=>{const x=L(a),y=L(b);return(Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
  const under=el=>{let e=el;while(e){const c=parse(getComputedStyle(e).backgroundColor);if(c&&c.a>0.5)return c;e=e.parentElement}return{r:255,g:255,b:255,a:1}};
  const out=[];
  for(const rect of document.querySelectorAll('main svg g > rect[rx="6"]')){
    const g=rect.parentElement;const texts=[...g.querySelectorAll('text')];if(!texts.length)continue;
    const fill=parse(getComputedStyle(rect).fill);if(!fill)continue;
    const tile=mix(fill,under(rect.closest('svg')),Number(rect.getAttribute('fill-opacity')||1));
    for(const t of texts){const ink=parse(getComputedStyle(t).fill);const op=Number(t.getAttribute('fill-opacity')||1);
      out.push({text:t.textContent,ratio:Math.round(ratio(mix(ink,tile,op),tile)*100)/100})}
  }
  return out;`;

/**
 * The page column with the side panel open: its width, sideways scroll of the page, the header's title over its
 * actions, tabs out of view, the furthest anything visible hangs past the column (a row's hover bleed into its list's
 * negative margin and content a scroller can bring into view are fine; so are decoration and ellipsis-truncated text
 * cut off by a box that does not scroll, but a control or text cut off by one is not: fix1 r4, the Investments hero
 * hid its Range control and figures behind its overflow), and the Budget hero label's line count.
 */
const NARROW_LAYOUT = `
  const r=e=>e.getBoundingClientRect();const page=document.querySelector('main .fh-page');if(!page)return null;
  const cs=getComputedStyle(page);const right=r(page).right-parseFloat(cs.paddingRight);let past=0,what='';
  for(const el of page.querySelectorAll('*')){const b=r(el);if(!b.width||!b.height)continue;
    let bleed=0;for(let p=el;p&&p!==page;p=p.parentElement)bleed+=Math.max(0,-parseFloat(getComputedStyle(p).marginRight));
    if(el.matches('.fh-strat-check'))continue;
    if(b.right<=right+bleed+1||b.right-right<=past)continue;
    let clipped=false;for(let p=el.parentElement;p&&p!==page;p=p.parentElement){const o=getComputedStyle(p);if(/(auto|scroll|hidden|clip)/.test(o.overflowX)&&r(p).right<=right+1){
      const reachable=/(auto|scroll)/.test(o.overflowX)||o.textOverflow==='ellipsis';
      const content=el.matches('button,a,input,select,textarea,[role=radio],[role=tab],[role=button],[tabindex]')||[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());
      clipped=reachable||!content;break}}
    if(!clipped){past=Math.round(b.right-right);what=(typeof el.className==='string'?el.className:el.tagName).slice(0,40)+' '+(el.textContent||'').slice(0,24)}}
  let sc=page.parentElement;while(sc&&!/(auto|scroll)/.test(getComputedStyle(sc).overflowY+getComputedStyle(sc).overflowX))sc=sc.parentElement;sc=sc||document.scrollingElement;
  const title=page.querySelector('.fh-title'),actions=page.querySelector('.fh-head-actions');
  const overlap=!!(title&&actions)&&(()=>{const a=r(title),b=r(actions);return Math.min(a.right,b.right)>Math.max(a.left,b.left)&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)})();
  const list=page.querySelector('.fh-tabs [role="tablist"]');
  const hiddenTabs=list?[...list.querySelectorAll('[role="tab"]')].filter(t=>{const a=r(t),b=r(list);return a.right>b.right+1||a.left<b.left-1}).map(t=>t.textContent):[];
  const label=page.querySelector('.fh-budget-hero > :first-child > :first-child');
  const heroLabel=label?Math.round(r(label).height/parseFloat(getComputedStyle(label).lineHeight||'16')):null;
  return{col:Math.round(right-r(page).left-parseFloat(cs.paddingLeft)),sideways:sc.scrollWidth-sc.clientWidth,overlap,titleCut:title?title.scrollWidth>title.clientWidth+1:false,hiddenTabs,past,what,heroLabel}`;

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 4630);
  if (process.env.E2E_DBUS) process.env.DBUS_SESSION_BUS_ADDRESS = process.env.E2E_DBUS;
  const home = mkdtempSync(join(tmpdir(), 'ultranote-figures-'));
  let s = await desktopSession({ port, nativePort: port + 1, dataHome: home });
  let u = ui(s, { shotsDir: shots, prefix: name });
  const problems = [];
  const expect = (ok, msg) => {
    if (!ok) problems.push(msg);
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
  const main = async () => norm(await u.text('main'));
  /** Waits until main's text satisfies `pred`; returns the milliseconds it took (NaN on timeout). */
  const until = async (pred, ms = 10000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (pred(await main())) return Date.now() - t0;
      await sleep(50);
    }
    return Number.NaN;
  };
  let money;
  let pf;
  let checking;
  let txn;
  try {
    await waitBoot(s, u);
    await onboard(s, u, ['Money', 'Investments']);
    await setWindowSize(s, port, 1280, 820);
    const ws = (await inv('workspace_list', {}))[0].id;
    const apps = await inv('lifeapp_instances', { workspaceId: ws });
    money = apps.find((i) => i.appId === 'money-hq')?.id;
    pf = apps.find((i) => i.appId === 'portfolio')?.id;
    if (!money || !pf) throw new Error(`apps: Money ${money}, Investments ${pf}`);
    const l = await inv('finance_ledger', { instanceId: money });
    checking = l.accounts.find((a) => a.type === 'checking') ?? l.accounts[0];
    const groceries = l.categories.find((c) => /grocer/i.test(c.name)) ?? l.categories.find((c) => !c.isIncome);
    const today = new Date().toISOString().slice(0, 10);
    txn = (await inv('finance_txn_create', { instanceId: money, date: today, payee: 'pingo doce', amount: '-42.80', accountId: checking.id, categoryId: groceries.id })).id;

    await step('overview figures', async () => {
      await u.route(`#/app/${money}`);
      // Nobody said yet what was in the account: a first purchase asks for the balance and calls nothing overdrawn.
      const asked = await until((t) => t.includes('Set balance') || t.includes('Overdrawn') || t.includes('Nothing owed'), 15000);
      expect(Number.isFinite(asked), 'the Overview never showed its debt figure');
      const before = await main();
      expect(before.includes('Set balance') && !before.includes('Overdrawn'), `a first purchase should ask for the balance: ${before.slice(0, 400)}`);
      // Checked against a statement, the account really is below zero.
      await inv('finance_reconcile', { instanceId: money, accountId: checking.id, asOf: today, commit: true });
      const ms = await until((t) => t.includes('Overdrawn'), 15000);
      expect(Number.isFinite(ms), 'a checked account below zero should be named overdrawn');
      await sleep(1500);
      const t = await main();
      expect(t.includes('Overdrawn') && t.includes(`${checking.name} is below zero`), `an overdrawn ${checking.name} should be named as such: ${t.slice(0, 400)}`);
      expect(!t.includes('Nothing owed'), '"Nothing owed" beside an overdrawn account');
      const debts = (t.match(/Debts\s*\$([\d,]+)/) || [])[1];
      const over = (t.match(/Overdrawn\s*\$([\d,]+)/) || [])[1];
      expect(debts === '43' && over === '43', `Debts ($${debts}) and Overdrawn ($${over}) should both read $43`);
      expect(t.includes("Your trend appears once there's a second month to compare") /* main() folds ’ to ' */, 'the net-worth chart should ask for a second month');
      expect(!/Add 2\+ transactions/.test(t), 'the old "Add 2+ transactions" copy is back');
      expect(!/\(0\.0%\) since/.test(t), 'a "(0.0%) since" change is claimed from one month');
      const ef = await s.exec(`const e=[...document.querySelectorAll('main .fh-metric-sub')].find(x=>/essential/.test(x.textContent));if(!e)return null;return{text:e.textContent,clipped:e.scrollHeight>e.clientHeight+1||e.scrollWidth>e.clientWidth+1}`);
      expect(ef && !ef.clipped, `the Emergency fund caption is clipped or missing: ${JSON.stringify(ef)}`);
      await u.shot('overview-1280');
    });

    await step('home glance', async () => {
      // Groceries bought before any income this month. Under a method budget (50/30/20, the wizard's default) Home
      // reads Overview's and Budget's own left to spend, below zero, never "Set a budget" (fix2c r2, MO-15 no-income
      // edge); under zero-based with nothing assigned it suggests setting one. No category is "over budget" either way.
      const ov = await inv('finance_overview', { instanceId: money, month: new Date().toISOString().slice(0, 7) });
      const lts = ov.leftToSpend ? Number(ov.leftToSpend.amount) : null;
      await u.route('#/home');
      const want = lts === null ? 'Set a budget for' : `$${Math.round(Math.abs(lts)).toLocaleString('en-US')} ${lts < 0 ? 'over' : 'left'} in`;
      let line = '';
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        line = norm(await s.exec(`const m=document.querySelector('section[aria-label="Money"] .hm-money');return m?m.innerText:''`));
        if (line.includes(want)) break;
        await sleep(200);
      }
      expect(line.includes(want), `Home's Money line should read "${want}" (Overview left to spend ${lts}): ${JSON.stringify(line)}`);
      if (lts !== null) expect(!/Set a budget/.test(line), `Home suggests setting a budget beside Overview's left to spend ${lts}: ${JSON.stringify(line)}`);
      await sleep(800);
      const t = norm(await u.text('body'));
      expect(!/over budget/.test(t), `Home calls something over budget with no budget set: ${(t.match(/.{40}over budget/) || [''])[0]}`);
    });

    await step('edit a transaction', async () => {
      await u.route(`#/app/${money}/transactions`);
      await u.waitText('pingo doce', 15000);
      await sleep(600);
      await press(s, 'Edit pingo doce', { selector: 'button' });
      await u.waitText('Edit transaction', 5000);
      await sleep(300);
      // Prefilled fields are replaced the way React sees typing over a selection (WebDriver's clear does not reach a
      // controlled input in WebKitGTK, so typing would append).
      await setInput(s, 'Payee', 'Pingo Doce', '[role=dialog]');
      await setInput(s, 'Amount', '24.80', '[role=dialog]');
      await sleep(300);
      await press(s, 'Save', { within: '[role=dialog]', selector: 'button' });
      await u.waitGone('Edit transaction', 8000);
      const ms = await until((t) => t.includes('Pingo Doce') && t.includes('24.80'), 5000);
      expect(Number.isFinite(ms), `the edited row did not show: ${(await main()).slice(0, 300)}`);
      const bal = async () => Number((await inv('finance_ledger', { instanceId: money })).accounts.find((a) => a.id === checking.id).balance);
      // The row shows the edit (and Undo) optimistically, before its write lands: the balance is polled, not read
      // once (fix1 r4: a read right after the row changed could still see the previous figure).
      const balReaches = async (want, ms = 5000) => {
        const t0 = Date.now();
        let v = await bal();
        while (Math.abs(v - want) >= 0.005 && Date.now() - t0 < ms) {
          await sleep(100);
          v = await bal();
        }
        return v;
      };
      const edited = await balReaches(-24.8);
      expect(Math.abs(edited + 24.8) < 0.005, `Checking should be −24.80 after the edit, is ${edited}`);
      await press(s, 'Undo', { selector: 'button', ms: 5000 });
      const back = await until((t) => t.includes('pingo doce') && t.includes('42.80'), 5000);
      expect(Number.isFinite(back), 'Undo did not put the payee and amount back');
      const restored = await balReaches(-42.8);
      expect(Math.abs(restored + 42.8) < 0.005, `Checking should be −42.80 after Undo, is ${restored}`);
      // The row menu offers the same dialog.
      await press(s, 'More', { selector: 'button' });
      await press(s, 'Edit…', { selector: '[role=menuitem]', ms: 4000 });
      await u.waitText('Edit transaction', 4000);
      // Opened right after Undo, the dialog holds the values Undo put back: a list read that started before the Undo
      // landed no longer puts the edited values back under it (fix1 r3: this dialog opened on "Pingo Doce" 24.80 and
      // its own Undo then wrote that spelling back).
      const field = (label) =>
        s.exec(
          `const norm=s=>(s||'').replace(/\\s+/g,' ').trim();const d=document.querySelector('[role=dialog]');if(!d)return null;` +
            `const lab=e=>{const l=e.id&&document.querySelector('label[for="'+CSS.escape(e.id)+'"]');return norm((l&&l.textContent)||(e.closest('label')&&e.closest('label').textContent)||'')};` +
            `const el=[...d.querySelectorAll('input')].find(e=>norm(e.getAttribute('aria-label'))===arguments[0]||lab(e)===arguments[0]);return el?el.value:null`,
          [label],
        );
      const prefilled = { payee: await field('Payee'), amount: await field('Amount') };
      expect(prefilled.payee === 'pingo doce' && /42\.80/.test(prefilled.amount ?? ''), `the Edit dialog opened after Undo shows ${JSON.stringify(prefilled)}`);
      // A new spelling of the same payee (capitals only) is saved and shown, not dropped (fix1 review: the row kept the
      // Payees row's old spelling while the toast said "Transaction updated").
      await setInput(s, 'Payee', 'PINGO DOCE', '[role=dialog]');
      await sleep(300);
      await press(s, 'Save', { within: '[role=dialog]', selector: 'button' });
      await u.waitGone('Edit transaction', 8000);
      const caps = await until((t) => t.includes('PINGO DOCE'), 5000);
      expect(Number.isFinite(caps), `a capitals-only payee rename did not show: ${(await main()).slice(0, 300)}`);
      await press(s, 'Undo', { selector: 'button', ms: 5000 });
      const unCaps = await until((t) => t.includes('pingo doce') && !t.includes('PINGO DOCE'), 5000);
      expect(Number.isFinite(unCaps), 'Undo did not put the payee\'s spelling back');
      // Moving another transaction onto this payee with other capitals joins it as it is spelled and renames nothing;
      // Undo puts that transaction back and leaves this one alone (fix1 r3 review: Undo restored only the edited row
      // while the others kept the new spelling).
      const lidl = (await inv('finance_txn_create', { instanceId: money, date: today, payee: 'Lidl Portugal', amount: '-9.10', accountId: checking.id, categoryId: groceries.id })).id;
      const payees = async () => Object.fromEntries((await inv('finance_ledger', { instanceId: money })).recent.filter((t) => t.id === txn || t.id === lidl).map((t) => [t.id === txn ? 'pingo' : 'lidl', t.payee]));
      await until((t) => t.includes('Lidl Portugal'), 8000);
      await sleep(400);
      await press(s, 'Edit Lidl Portugal', { selector: 'button' });
      await u.waitText('Edit transaction', 5000);
      await sleep(300);
      await setInput(s, 'Payee', 'PINGO doce', '[role=dialog]');
      await sleep(300);
      await press(s, 'Save', { within: '[role=dialog]', selector: 'button' });
      await u.waitGone('Edit transaction', 8000);
      const joined = await until((t) => !t.includes('Lidl Portugal') && !t.includes('PINGO doce'), 5000);
      expect(Number.isFinite(joined), `the edit onto a known payee shows a new spelling or kept the old payee: ${(await main()).slice(0, 300)}`);
      let both = await payees();
      expect(both.pingo === 'pingo doce' && both.lidl === 'pingo doce', `after moving a transaction onto the known payee: ${JSON.stringify(both)}`);
      await press(s, 'Undo', { selector: 'button', ms: 5000 });
      const undone = await until((t) => t.includes('Lidl Portugal') && t.includes('pingo doce') && !t.includes('PINGO doce'), 5000);
      expect(Number.isFinite(undone), `Undo of the move onto a known payee: ${(await main()).slice(0, 300)}`);
      both = await payees();
      expect(both.pingo === 'pingo doce' && both.lidl === 'Lidl Portugal', `after Undo the payees should be as before: ${JSON.stringify(both)}`);
      await inv('finance_txns_delete', { instanceId: money, ids: [lidl] });
      await until((t) => !t.includes('Lidl Portugal'), 5000);
    });

    await step('900 px layouts', async () => {
      await setWindowSize(s, port, 900, 900);
      await sleep(800);
      const cols = await s.exec(
        `const r=e=>e&&e.getBoundingClientRect();const head=document.querySelector('main .fh-txn-head');const p=r(head&&head.querySelector('.fh-txn-payee-col'));const c=r(head&&head.querySelector('.fh-txn-cat'));` +
          `const cell=[...document.querySelectorAll('main .fh-txn-payee')].find(e=>/pingo/i.test(e.textContent));const w=cell&&cell.getBoundingClientRect().width;` +
          `return{payee:p&&Math.round(p.width),overlap:p&&c?Math.round(p.right-c.left):null,cell:w&&Math.round(w),drawn:!!cell&&cell.scrollWidth>0&&getComputedStyle(cell).visibility!=='hidden'}`,
      );
      expect(cols.payee >= 96 && cols.cell >= 96 && cols.drawn, `the payee column at 900 px: ${JSON.stringify(cols)}`);
      expect(cols.overlap !== null && cols.overlap <= 0, `the Payee header runs into Category at 900 px: ${JSON.stringify(cols)}`);
      await u.shot('transactions-900');
      await u.route(`#/app/${money}/budget`);
      await u.waitText('Assigned', 10000);
      await sleep(1200);
      const cut = await s.exec(`return [...document.querySelectorAll('main .fh-bud-row .truncate')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.textContent)`);
      expect(cut.length === 0, `Budget names truncated at 900 px: ${cut.join(', ')}`);
      await u.shot('budget-900');
      await setWindowSize(s, port, 1280, 820);
      await sleep(500);
    });

    await step('1100 px with the side panel', async () => {
      // The side panel open at an 1100 px window leaves the ledger a ~424 px card: rows take two lines rather than
      // hanging the amount and the menu past the card or cutting category names (fix1 review).
      await setWindowSize(s, port, 1100, 800);
      await u.route(`#/app/${money}/transactions`);
      await u.waitText('pingo doce', 15000);
      await press(s, 'Show panel', { selector: 'button' });
      await sleep(1200);
      const past = `const card=document.querySelector(arguments[0]);if(!card)return null;const cr=card.getBoundingClientRect();let worst=0,what='';` +
        `for(const e of card.querySelectorAll('*')){const r=e.getBoundingClientRect();if(r.width&&r.right-cr.right>worst){worst=Math.round(r.right-cr.right);what=e.className||e.tagName}}return{card:Math.round(cr.width),past:worst,what:String(what).slice(0,60)}`;
      const tx = await s.exec(past, ['main .fh-txn-card']);
      expect(tx && tx.card < 640 && tx.past <= 1, `Transactions with the panel open at 1100 px: ${JSON.stringify(tx)}`);
      const amt = await s.exec(`const a=[...document.querySelectorAll('main .fh-txn-amt')].find(e=>/42\.80/.test(e.textContent));if(!a)return null;const r=a.getBoundingClientRect(),c=document.querySelector('main .fh-txn-card').getBoundingClientRect();return{inside:r.right<=c.right+1&&r.left>=c.left,text:a.textContent}`);
      expect(amt && amt.inside, `the amount is cut off with the panel open: ${JSON.stringify(amt)}`);
      await u.shot('transactions-1100-panel');
      await u.route(`#/app/${money}/budget`);
      await u.waitText('Assigned', 10000);
      await sleep(1200);
      const bud = await s.exec(past, ['main .fh-bud-card']);
      expect(bud && bud.past <= 1, `Budget with the panel open at 1100 px: ${JSON.stringify(bud)}`);
      const cut = await s.exec(`return [...document.querySelectorAll('main .fh-bud-row .truncate')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.textContent)`);
      expect(cut.length === 0, `Budget names truncated with the panel open at 1100 px: ${cut.join(', ')}`);
      await u.shot('budget-1100-panel');
      await press(s, 'Hide panel', { selector: 'button' });
      await setWindowSize(s, port, 1280, 820);
      await sleep(500);
    });

    await step('900 and 1000 px with the side panel', async () => {
      // A 900 px window with the side panel open leaves the page a ~224 px column (324 px at 1000): the header wraps
      // under the title, every tab stays in view, nothing scrolls the page sideways or hangs past the column, and the
      // Budget hero keeps its label on a line of its own (fix1 r3 review).
      const routes = ['overview', 'transactions', 'budget', 'accounts', 'recurring', 'debt', 'forecast', 'goals'];
      for (const w of [900, 1000]) {
        await setWindowSize(s, port, w, 860);
        await u.route(`#/app/${money}/overview`);
        await u.waitText('Overview', 10000);
        await sleep(600);
        if (await s.exec(`return !!document.querySelector('button[aria-label="Show panel"]')`)) await press(s, 'Show panel', { selector: 'button' });
        await sleep(900);
        for (const r of [...routes.map((t) => [t, `#/app/${money}/${t}`]), ['investments', `#/app/${pf}`], ['investment policy', `#/app/${pf}/ips`]]) {
          await u.route(r[1]);
          await sleep(1500);
          const m = await s.exec(NARROW_LAYOUT);
          const bad = !m || m.sideways > 0 || m.overlap || m.titleCut || m.hiddenTabs.length || m.past > 1 || (m.heroLabel !== null && m.heroLabel > 2);
          expect(!bad, `${r[0]} at ${w} px with the side panel: ${JSON.stringify(m)}`);
          if (r[0] === 'overview' || r[0] === 'budget' || r[0] === 'accounts') await u.shot(`${r[0]}-${w}-panel`);
        }
        await press(s, 'Hide panel', { selector: 'button' });
        await sleep(400);
      }
      await setWindowSize(s, port, 1280, 820);
      await sleep(500);
    });

    await step('investments empty', async () => {
      await u.route(`#/app/${pf}`);
      await u.waitText('No holdings yet', 15000);
      await sleep(600);
      const t = await main();
      expect(!/Prices as of/.test(t), 'an empty Investments claims "Prices as of"');
      expect(!/Example starting points/.test(t), 'the empty overview shows the example-allocations footer');
      const header = await s.exec(`return [...document.querySelectorAll('main button')].map(b=>b.textContent.trim()).filter(Boolean)`);
      expect(!header.some((b) => /Rebuild lots|Recalculate/.test(b)), `a maintenance action in the header: ${header.join(' | ')}`);
      await press(s, 'App menu', { selector: 'button' });
      await sleep(400);
      const items = await s.exec(`return [...document.querySelectorAll('[role=menuitem]')].map(e=>e.textContent.trim())`);
      expect(items.includes('Recalculate cost basis'), `the app menu should offer Recalculate cost basis: ${items.join(' | ')}`);
      await s.keys(KEY.escape);
      await sleep(300);
      await u.shot('investments-empty');
    });

    await step('first trade', async () => {
      await press(s, 'Add trade', { within: 'main' });
      await u.waitText('Add a trade');
      await press(s, 'Buy', { within: '[role=dialog]', selector: '[role=radio],button' });
      await u.fill('Ticker', 'VTI');
      await s.keys(KEY.tab);
      await setInput(s, 'Date', '2026-01-15', '[role=dialog]');
      await u.fill('Shares', '10');
      await s.keys(KEY.tab);
      await u.fill('Price per share', '250');
      await s.keys(KEY.tab);
      await sleep(300);
      await press(s, 'Add buy', { within: '[role=dialog]' });
      const ms = await until((t) => /\b1 holding\b/.test(t) && t.includes('2,500'), 8000);
      expect(ms <= 1500, `the first trade took ${ms} ms to show in the overview (limit 1,500 ms)`);
      console.log(`  first trade shown after ${ms} ms`);
      // Nothing priced (market data unreachable here): no change is claimed for today (fix1 review: "$0.00 (0.00%)
      // today" under a total valued at cost).
      await sleep(800);
      const t = await main();
      if (/No prices yet/.test(t)) {
        expect(!/\(0\.00%\) today/.test(t), `an unpriced portfolio claims a change today: ${(t.match(/.{60}today/) || [''])[0]}`);
        expect(t.includes("Today's change appears once prices arrive") /* main() folds ’ to ' */, 'the hero should say today\'s change waits for prices');
      }
    });

    await step('tile contrast in Dark', async () => {
      await u.waitText('Holdings by value', 8000).catch(() => undefined);
      await s.exec(`document.documentElement.setAttribute('data-theme','dark')`);
      await sleep(1000);
      const tiles = await s.exec(TILE_CONTRAST);
      expect(tiles.length > 0, 'no treemap tile text found');
      const low = tiles.filter((x) => x.ratio < 4.5);
      expect(low.length === 0, `treemap tile text below 4.5:1 in Dark: ${JSON.stringify(low)}`);
      await u.shot('investments-dark');
      await s.exec(`document.documentElement.setAttribute('data-theme','light')`);
      await sleep(600);
      const light = (await s.exec(TILE_CONTRAST)).filter((x) => x.ratio < 4.5);
      expect(light.length === 0, `treemap tile text below 4.5:1 in Light: ${JSON.stringify(light)}`);
    });

    await step('investments with a holding at 900, 1000 and 1100 px with the side panel', async () => {
      // The hero's Range control (six ranges) and its figures stay in view in a 224/324/424 px column: the range
      // control takes its own row and shares it (fix1 r4 review: only 1M, or no range at all, could be reached at 900 px,
      // and the hero clipped its figures at 1000 and 1100 px).
      for (const w of [900, 1000, 1100]) {
        await setWindowSize(s, port, w, 860);
        await u.route(`#/app/${pf}`);
        await u.waitText('Holdings by value', 10000);
        await sleep(600);
        if (await s.exec(`return !!document.querySelector('button[aria-label="Show panel"]')`)) await press(s, 'Show panel', { selector: 'button' });
        await sleep(1200);
        for (const r of [['investments', `#/app/${pf}`], ['holding', `#/app/${pf}/holding:VTI`]]) {
          await u.route(r[1]);
          await sleep(1500);
          const m = await s.exec(NARROW_LAYOUT);
          const bad = !m || m.sideways > 0 || m.overlap || m.titleCut || m.hiddenTabs.length || m.past > 1;
          expect(!bad, `${r[0]} with a holding at ${w} px with the side panel: ${JSON.stringify(m)}`);
          if (r[0] === 'investments') {
            const range = await s.exec(
              `const h=document.querySelector('main .fh-hero');const g=h&&h.querySelector('[role=radiogroup][aria-label="Range"]');if(!g)return null;const hb=h.getBoundingClientRect();` +
                // `hit`: a click at the option's centre reaches it (fix 2C r1-fin-r4#1: the chart's invisible "View as
                // table" chip lay over the options and took their clicks).
                `return [...g.querySelectorAll('[role=radio]')].map(e=>{const b=e.getBoundingClientRect();const x=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);return{t:e.textContent,in:b.left>=hb.left-1&&b.right<=hb.right+1&&e.scrollWidth<=e.clientWidth+1,hit:!!x&&(x===e||e.contains(x))}})`,
            );
            expect(range && range.length === 6 && range.every((x) => x.in && x.hit), `the Range options in the hero at ${w} px with the side panel: ${JSON.stringify(range)}`);
            await u.shot(`investments-${w}-panel`);
          }
        }
        await press(s, 'Hide panel', { selector: 'button' });
        await sleep(400);
      }
      await setWindowSize(s, port, 1280, 820);
      await sleep(500);
    });

    await step('markets first visit', async () => {
      await u.route('#/home');
      await sleep(1200);
      // Commands go out as fetches to the IPC protocol (__TAURI_INTERNALS__.invoke itself cannot be replaced).
      // Each call with its time from the route change, and the window's visibility changes, for the failure message.
      await s.exec(
        `window.__e2eIpc=[];window.__e2eT0=performance.now();if(!window.__e2eFetch){window.__e2eFetch=1;const of=window.fetch;window.fetch=function(x){const c=decodeURIComponent(String(x&&x.url||x).split('?')[0].split('/').pop()||'');if(c&&window.__e2eIpc)window.__e2eIpc.push(c+'@'+Math.round(performance.now()-window.__e2eT0));return of.apply(this,arguments)};document.addEventListener('visibilitychange',()=>window.__e2eIpc&&window.__e2eIpc.push('visibility:'+document.visibilityState+'@'+Math.round(performance.now()-window.__e2eT0)))}`,
      );
      await u.route('#/markets');
      await sleep(4000);
      const timeline = await s.exec('return window.__e2eIpc');
      const calls = timeline.map((x) => x.split('@')[0]);
      const n = (c) => calls.filter((x) => x === c).length;
      expect(calls.some((c) => /^market_/.test(c)), `no market reads seen on the Markets visit (is the IPC hook working?): ${calls.join(', ')}`);
      expect(n('watchlist_list') <= 1 && n('portfolio_summary') <= 1, `Markets' first visit read watchlist_list ×${n('watchlist_list')} and portfolio_summary ×${n('portfolio_summary')}`);
      // fix 2C marketdup: the strip, the chart and the watchlist rows (which mount after watchlist_list answers) share
      // one wave of price, name and sparkline reads, and one live subscription.
      const once = ['market_quotes', 'market_symbols', 'market_bars_batch', 'market_subscribe'].filter((c) => n(c) > 1);
      expect(!once.length, `Markets' first visit asked more than once: ${once.map((c) => `${c} ×${n(c)}`).join(', ')} (${timeline.join(', ')})`);
      await u.shot('markets');
    });

    await step('debt planner follows new accounts', async () => {
      await u.route(`#/app/${money}/debt`);
      await u.waitText('No debts to plan', 15000);
      await sleep(600);
      await inv('finance_account_create', { instanceId: money, name: 'Visa Figures', type: 'credit_card', opening: '-1200', apr: 19.9, minPayment: '35' });
      const ms = await until((t) => t.includes('Visa Figures'), 6000);
      expect(Number.isFinite(ms), 'a card added with the Debt planner open did not show in it');
      await u.shot('debt-planner');
    });

    const errs = await u.errors();
    problems.push(...errs.filter((e) => !/market_|PROVIDER|OFFLINE/.test(e)).map((e) => `console: ${e}`));
  } catch (e) {
    problems.push(`setup: ${e.message}`);
    await u.shot('fail-setup').catch(() => undefined);
  } finally {
    await endSession(s);
  }

  // A relaunch: Investments shows the positions it has without waiting for prices.
  if (pf) {
    s = await desktopSession({ port, nativePort: port + 1, dataHome: home });
    u = ui(s, { shotsDir: shots, prefix: name });
    try {
      await waitBoot(s, u);
      await waitHome(s);
      await sleep(1500);
      const seen = await s.execAsync(
        `const [hash,done]=arguments;const t0=performance.now();let loading=false;
         const tick=()=>{const t=(document.querySelector('main')||document.body).innerText;if(/Loading positions/.test(t))loading=true;
           if(/\\b1 holding\\b/.test(t))return done({ms:Math.round(performance.now()-t0),loading});
           if(performance.now()-t0>10000)return done({ms:NaN,loading});requestAnimationFrame(tick)};
         location.hash=hash;requestAnimationFrame(tick);`,
        [`#/app/${pf}`],
      );
      console.log(`  Investments after relaunch: ${JSON.stringify(seen)}`);
      expect(seen.ms <= 1000, `Investments took ${seen.ms} ms to show its positions after a relaunch (limit 1,000 ms)`);
      const errs = await u.errors();
      problems.push(...errs.filter((e) => !/market_|PROVIDER|OFFLINE/.test(e)).map((e) => `console after relaunch: ${e}`));
    } catch (e) {
      problems.push(`relaunch: ${e.message}`);
    } finally {
      await endSession(s);
    }
  }
  rmSync(home, { recursive: true, force: true });
  return problems;
}
