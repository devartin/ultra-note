/**
 * Rust `emp_finance::portfolio::broker`: history files from brokers (Fidelity, Schwab, Vanguard, Robinhood, Trading 212,
 * Interactive Brokers, any plain sheet) as entries of Investments. Both read the same fixtures
 * (crates/emp-finance/tests/fixtures/broker_files.json) to the same lines.
 */
import type { PortfolioImportKind, PortfolioImportPreview } from '../types';
import { parseDate } from './commands/finance';

export interface BrokerRow {
  idx: number;
  date: string | null;
  action: string;
  kind: PortfolioImportKind | null;
  symbol: string | null;
  name: string;
  account: string;
  qty: number | null;
  price: number | null;
  amount: number;
  fees: number;
  ratio: number | null;
  currency: string | null;
  problem: string | null;
}
export interface BrokerFile {
  broker: PortfolioImportPreview['broker'];
  rows: BrokerRow[];
  accounts: string[];
}

const SWEEP = ['SPAXX', 'FDRXX', 'FCASH', 'FZFXX', 'FDIC', 'CORE', 'VMFXX', 'SWGXX', 'BDPS'];
const COLS = {
  date: ['run date', 'trade date', 'activity date', 'tradedate', 'transaction date', 'date/time', 'date', 'time', 'settle date', 'datum'],
  action: ['action', 'trans code', 'transaction type', 'buy/sell', 'activity type', 'activity', 'type', 'transaction', 'side', 'what'],
  symbol: ['symbol', 'ticker', 'ticker symbol', 'instrument', 'symbol/cusip', 'stock symbol', 'stock', 'security'],
  name: ['investment name', 'security description', 'security name', 'fund name', 'name', 'investment', 'fund', 'company', 'description'],
  qty: ['quantity', 'shares', 'no. of shares', 'number of shares', 'shares/unit', 'units', 'qty'],
  price: ['price', 'share price', 'price / share', 'price per share', 't. price', 'tradeprice', 'unit price', 'price/share'],
  amount: ['net amount', 'amount', 'total', 'proceeds', 'netcash', 'total amount', 'value'],
  account: ['account name', 'account', 'account number', 'clientaccountid'],
  currency: ['currency (total)', 'currency', 'currencyprimary'],
  class: ['asset category', 'assetclass'],
} as const;
const FEES = ['commission', 'fees', 'fee', 'fees & comm', 'commission fees', 'comm/fee', 'ibcommission', 'commissions', 'fees and commissions', 'currency conversion fee', 'stamp duty', 'stamp duty reserve tax', 'transaction fee', 'finra fee'];

type Col = keyof typeof COLS;
type Cols = Partial<Record<Col, number>> & { fees: number[] };

const head = (h: string) =>
  h
    .trim()
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/\((\$|usd)\)$/, '')
    .trim();

function colsOf(row: string[]): Cols {
  const h = row.map(head);
  const out: Cols = { fees: h.flatMap((x, i) => (FEES.includes(x) ? [i] : [])) };
  for (const k of Object.keys(COLS) as Col[]) {
    const name = COLS[k].find((n) => h.includes(n));
    if (name) out[k] = h.indexOf(name);
  }
  return out;
}
const history = (c: Cols) => c.date !== undefined && c.action !== undefined && (c.amount !== undefined || c.qty !== undefined);

function brokerOf(header: string[]): BrokerFile['broker'] {
  const h = new Set(header.map(head));
  if (h.has('run date') && h.has('action')) return 'fidelity';
  if (h.has('fees & comm')) return 'schwab';
  if (h.has('trans code') && h.has('activity date')) return 'robinhood';
  if (h.has('transaction type') && h.has('investment name')) return 'vanguard';
  if (h.has('no. of shares') && (h.has('isin') || h.has('price / share'))) return 'trading212';
  if (h.has('tradeprice') || h.has('ibcommission')) return 'interactive_brokers';
  return 'other';
}

/** Every non-blank row; the delimiter is the one most lines agree on. */
export function csvRows(text: string): string[][] {
  const split = (delim: string): string[][] => {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let quoted = false;
    const end = () => {
      row.push(cell.trim());
      cell = '';
    };
    const line = () => {
      end();
      if (row.some(Boolean)) rows.push(row);
      row = [];
    };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') cell += c;
        else if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === delim) end();
      else if (c === '\n') line();
      else if (c !== '\r') cell += c;
    }
    line();
    return rows;
  };
  const width = (rows: string[][]) => {
    const n = new Map<number, number>();
    for (const r of rows.slice(0, 30)) if (r.length > 1) n.set(r.length, (n.get(r.length) ?? 0) + 1);
    return Math.max(0, ...[...n].map(([w, k]) => w * k));
  };
  return [',', ';', '\t', '|'].map(split).sort((a, b) => width(b) - width(a))[0];
}

interface Raw {
  date: string;
  action: string;
  symbol: string;
  name: string;
  qty: string;
  price: string;
  amount: string;
  fees: string[];
  account: string;
  currency: string;
  class: string;
}
function record(c: Cols, row: string[], action?: string): Raw {
  const at = (i: number | undefined) => (i === undefined ? '' : (row[i] ?? '').trim());
  return { date: at(c.date), action: action ?? at(c.action), symbol: at(c.symbol), name: at(c.name).split('\n')[0].trim(), qty: at(c.qty), price: at(c.price), amount: at(c.amount), fees: c.fees.map(at), account: at(c.account), currency: at(c.currency).toUpperCase(), class: at(c.class) };
}

/** The sections of an Interactive Brokers activity statement, each with its own header. */
function statement(rows: string[][]): Raw[] {
  const out: Raw[] = [];
  let cols: [string, Cols] | null = null;
  for (const [section, tag, ...rest] of rows) {
    if (tag === 'Header') cols = [section, colsOf(rest)];
    if (tag !== 'Data' || cols?.[0] !== section || rest.some((x) => x.startsWith('Total'))) continue;
    const c = cols[1];
    if (section === 'Trades' && rest[0] === 'Order') {
      const raw = record(c, rest, '');
      out.push({ ...raw, action: raw.qty.startsWith('-') ? 'Sell' : 'Buy' });
    } else if (section === 'Dividends' || section === 'Withholding Tax' || section === 'Corporate Actions') {
      const text = (c.name === undefined ? '' : rest[c.name]) ?? '';
      out.push({ ...record(c, rest, section === 'Dividends' ? 'Dividend' : section === 'Withholding Tax' ? 'Withholding tax' : text), symbol: text.split('(')[0].trim(), name: '' });
    } else if (section === 'Deposits & Withdrawals' || section === 'Interest' || section === 'Fees') {
      out.push({ ...record(c, rest, section === 'Interest' ? 'Interest' : section === 'Fees' ? 'Fee' : 'Transfer'), name: '' });
    }
  }
  return out;
}

const dayText = (s: string) => s.trim().split(' as of ')[0].split(/[,;]/)[0].trim().replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3').replace(/^(\d{1,2}\/\d{1,2}\/\d{2,4}) .*$/, '$1');

function dateFormat(cells: string[], broker: BrokerFile['broker'], dayFirst: boolean): string | null {
  const monthFirst = ['fidelity', 'schwab', 'vanguard', 'robinhood'].includes(broker) || !dayFirst;
  let best: [string, number] | null = null;
  for (const f of ['YYYY-MM-DD', ...(monthFirst ? ['MM/DD/YYYY', 'DD/MM/YYYY'] : ['DD/MM/YYYY', 'MM/DD/YYYY']), 'DD.MM.YYYY', 'D MMM YYYY']) {
    const n = cells.filter((c) => parseDate(c, f) !== null).length;
    if (n > (best?.[1] ?? 0)) best = [f, n];
  }
  return best?.[0] ?? null;
}

type Word = 'buy' | 'sell' | 'dividend' | 'interest' | 'reinvestShares' | 'fee' | 'cash' | 'withdraw' | 'split' | 'splitOld' | 'shares' | 'sweep' | 'option' | 'unknown';
const CODES: Record<string, Word> = { cdiv: 'dividend', mdiv: 'dividend', div: 'dividend', ach: 'cash', rtp: 'cash', wire: 'cash', eft: 'cash', spl: 'split', spr: 'split', int: 'interest', mint: 'interest', slip: 'interest', gdbp: 'interest', gold: 'fee', dfee: 'fee', afee: 'fee', dtax: 'fee', acati: 'shares', acato: 'shares', rec: 'shares', itrf: 'shares', bto: 'option', sto: 'option', btc: 'option', stc: 'option', oexp: 'option', oasgn: 'option', ocas: 'option', b: 'buy', s: 'sell' };

/** What the words of a row mean, before its figures are looked at. The first word decides: fund names carry "dividend" and "tax" too. */
function word(action: string): Word {
  const a = action.trim().toLowerCase();
  if (CODES[a]) return CODES[a];
  const starts = (...w: string[]) => w.some((x) => a.startsWith(x));
  const has = (...w: string[]) => w.some((x) => a.includes(x));
  if (has('to open', 'to close', 'option', 'expired', 'assigned')) return 'option';
  if (starts('sweep')) return 'sweep';
  if (starts('stock split close')) return 'splitOld';
  if (starts('you bought', 'bought', 'buy', 'purchase', 'market buy', 'limit buy', 'stop buy', 'stop limit buy')) return 'buy';
  if (starts('you sold', 'sold', 'sell', 'redemption', 'market sell', 'limit sell', 'stop sell', 'stop limit sell')) return 'sell';
  if (starts('reinvest dividend') || (starts('qual div', 'div') && has('reinvest'))) return 'dividend';
  if (starts('reinvest')) return 'reinvestShares';
  if (starts('dividend', 'qualified div', 'non-qualified div', 'cash div', 'special div', 'pr yr', 'ordinary div', 'capital gain', 'long term cap', 'short term cap', 'long-term cap', 'short-term cap')) return 'dividend';
  if (has('split')) return 'split';
  if (has('tax')) return 'fee';
  if (has('interest', 'lending')) return 'interest';
  if (has('fee', 'commission', 'charge')) return 'fee';
  if (starts('withdraw')) return 'withdraw';
  if (starts('distribution')) return 'split';
  if (has('exchange in', 'contribution')) return 'buy';
  if (has('exchange out')) return 'sell';
  if (has('(incoming)', 'security transfer', 'shares transferred')) return 'shares';
  if (has('deposit', 'funds', 'transfer', 'wire', 'moneylink', 'journal', 'rollover', 'withdraw', 'cash')) return 'cash';
  return 'unknown';
}

const to8 = (n: number) => Math.round(n * 1e8) / 1e8;

function ratioIn(text: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*(?:-?\s*for\s*-?|:)\s*(\d+(?:\.\d+)?)/i.exec(text);
  return m && Number(m[1]) > 0 && Number(m[2]) > 0 ? to8(Number(m[1]) / Number(m[2])) : null;
}

/** An amount in full precision (Rust `parse_amount`). */
function amountIn(raw: string, comma: boolean): number | null {
  let s = raw.trim();
  if (!s || s.length > 64) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) {
    sign = -1;
    s = s.slice(1, -1);
  }
  s = s.replace(/[−–]/g, '-').replace(/^[\p{L}\p{Sc}\s]+|[\p{L}\p{Sc}\s]+$/gu, '');
  if (s.startsWith('-') || s.endsWith('-')) sign = -sign;
  s = s.replace(/^[-+]|-$/g, '').replace(/[\s'\p{Sc}]/gu, '');
  if (!/^[\d.,]*\d[\d.,]*$/.test(s)) return null;
  const decimal = s.includes('.') && s.includes(',') ? (s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',') : comma ? ',' : '.';
  s = decimal === ',' ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? sign * n : null;
}

const CAPITALS = ['ETF', 'ETN', 'US', 'USA', 'UK', 'EU', 'MSCI', 'FTSE', 'NYSE', 'REIT', 'ADR', 'TIPS', 'AI', 'II', 'III', 'IV', 'PLC', 'LP', 'LLC', 'NV', 'SA', 'AG', 'SE', 'AT&T', 'IBM', 'CVS', 'UPS'];
/** Brokers write names in capitals: "NVIDIA CORP" reads better as "Nvidia Corp" (Rust `tidy_name`). */
export function tidyName(name: string): string {
  if (/\p{Ll}/u.test(name)) return name;
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (CAPITALS.includes(w) || /\d/.test(w) ? w : w.replace(/[\p{L}\p{N}]+/gu, (x) => x[0] + x.slice(1).toLowerCase())))
    .join(' ');
}

const NO_PLACE = 'Investments has no place for this kind of entry.';

function understand(r: Raw, date: string | null, comma: boolean): BrokerRow {
  const number = (s: string) => amountIn(s.trim().replace(/s+$/i, ''), comma);
  const w = word(r.action);
  const signed = number(r.qty) || null;
  const price = number(r.price) ? Math.abs(number(r.price)!) : null;
  const cash = number(r.amount);
  const fees = to8(r.fees.reduce((a, f) => a + Math.abs(number(f) ?? 0), 0));
  const symbol = r.symbol.trim().replace(/^\$+/, '').toUpperCase();
  const out: BrokerRow = {
    idx: 0,
    date,
    action: r.action.split(/\s+/).filter(Boolean).join(' '),
    kind: null,
    symbol: symbol && symbol !== '--' && symbol.length <= 32 && /^[A-Z0-9./-]+$/.test(symbol) ? symbol.replace(/\//g, '.') : null,
    name: tidyName(r.name),
    account: r.account,
    qty: signed === null ? null : Math.abs(signed),
    price,
    amount: Math.abs(cash ?? 0),
    fees,
    ratio: null,
    currency: r.currency.length === 3 ? r.currency : null,
    problem: null,
  };
  const no = (why: string) => ({ ...out, problem: why });
  if (!date) return no('The date could not be read.');
  if (w === 'option' || r.symbol.trim().startsWith('-') || /option/i.test(r.class) || /^(CALL|PUT) /i.test(r.name) || (/ /.test(r.symbol.trim()) && /\d/.test(r.symbol))) return no('Options are not kept in Investments.');
  const sweep = !!out.symbol && (SWEEP.includes(out.symbol) || out.symbol.startsWith('CORE'));
  if (w === 'sweep' || (sweep && (w === 'reinvestShares' || w === 'buy' || w === 'sell'))) return no('Cash moved inside the account.');
  let kind: PortfolioImportKind;
  switch (w) {
    case 'buy':
      if (signed !== null) kind = 'buy';
      else if (!out.symbol && out.amount) kind = 'deposit';
      else return no('The number of shares is missing.');
      break;
    case 'sell':
      if (signed === null) return no('The number of shares is missing.');
      kind = 'sell';
      break;
    case 'reinvestShares':
      kind = signed === null ? 'dividend' : 'reinvest';
      break;
    case 'split':
      if (signed === null && out.amount) {
        kind = 'dividend';
        break;
      }
      kind = 'split';
      out.ratio = ratioIn(r.action) ?? ratioIn(r.name);
      out.qty = signed;
      out.price = null;
      out.amount = 0;
      if (out.ratio === null && signed === null) return no('The file does not say how the shares were split.');
      break;
    case 'dividend':
      kind = 'dividend';
      break;
    case 'interest':
      kind = (cash ?? 0) < 0 ? 'fee' : 'interest';
      break;
    case 'fee':
      kind = (cash ?? 0) > 0 && /tax/i.test(r.action) ? 'interest' : 'fee';
      break;
    case 'withdraw':
      kind = 'withdraw';
      break;
    case 'cash':
    case 'shares':
      if (signed !== null && out.symbol && !sweep) {
        if (signed < 0) return no('Shares moved to another broker. Add this by hand if you want it here.');
        if (price === null && !out.amount) return no('Shares moved in without what they cost. Use “Add what you own” for them.');
        kind = 'opening';
      } else kind = (cash ?? 0) < 0 ? 'withdraw' : 'deposit';
      break;
    default:
      return no(NO_PLACE);
  }
  const trade = kind === 'buy' || kind === 'sell' || kind === 'reinvest' || kind === 'opening';
  if ((trade || kind === 'dividend' || kind === 'split') && !out.symbol) return no('There is no ticker on this row.');
  if (trade) {
    const q = Math.abs(signed!);
    const byPrice = price === null ? null : to8(price * q);
    const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.01, b / 10_000) + 1e-9;
    const net = to8(kind === 'sell' ? out.amount + fees : out.amount - fees);
    if (byPrice !== null && !out.amount) out.amount = byPrice;
    else if (!(byPrice !== null && fees && same(out.amount, byPrice) && !same(net, byPrice))) out.amount = net;
    if (out.amount <= 0 && byPrice === null) return no('There is no price or amount on this row.');
    const unit = to8(out.amount / q);
    out.price = price !== null && Math.abs(price - unit) * 50 <= price ? price : unit;
  } else if (kind !== 'split') {
    if (!out.amount && kind === 'fee') out.amount = fees;
    out.fees = 0;
    out.qty = null;
    out.price = null;
    if (!out.amount) return no('There is no amount on this row.');
  }
  if (kind === 'deposit' || kind === 'withdraw') out.symbol = null;
  out.kind = kind;
  return out;
}

const days = (d: string) => Date.parse(`${d}T12:00:00Z`) / 86_400_000;

/** A reinvested dividend written as two rows is a dividend and a buy; without its cash row it is a reinvested dividend. */
function settleReinvestments(rows: BrokerRow[]): void {
  const used = new Set<BrokerRow>();
  for (const r of rows) {
    if (r.kind !== 'reinvest') continue;
    const cash = rows.find((d) => !used.has(d) && d.kind === 'dividend' && d.symbol === r.symbol && d.account === r.account && Math.abs(days(d.date!) - days(r.date!)) <= 5 && Math.abs(d.amount - r.amount - r.fees) <= 0.01 + 1e-9);
    if (cash) {
      used.add(cash);
      r.kind = 'buy';
    }
  }
}

/** Reads a broker's history file; throws a plain sentence when it is not one. */
export function readBrokerFile(text: string, dayFirst: boolean): BrokerFile {
  const rows = csvRows(text);
  let broker: BrokerFile['broker'];
  let raws: Raw[];
  if (rows.some((r) => r.length > 3 && r[0] === 'Trades' && r[1] === 'Header')) {
    broker = 'interactive_brokers';
    raws = statement(rows);
  } else {
    const at = rows.findIndex((r) => history(colsOf(r)));
    if (at < 0) {
      const holdings = rows.slice(0, 20).some((r) => colsOf(r).symbol !== undefined && colsOf(r).qty !== undefined);
      throw new Error(holdings ? 'This file lists what you hold now, not what you did. Download your broker’s activity or history instead.' : 'No history was found in this file. It needs a row of column names with at least a date, an action and an amount.');
    }
    broker = brokerOf(rows[at]);
    const cols = colsOf(rows[at]);
    raws = rows
      .slice(at + 1)
      .filter((r) => r.filter(Boolean).length >= 3)
      .map((r) => record(cols, r));
  }
  const format = dateFormat(raws.map((r) => dayText(r.date)), broker, dayFirst);
  const written = raws.flatMap((r) => [r.amount, r.price]).filter((s) => /[.,]/.test(s));
  const comma = written.length > 0 && written.filter((s) => /\d,\d{2}$/.test(s.replace(/[^\d.,]+$/, ''))).length >= written.length * 0.8;
  const out: BrokerRow[] = [];
  const accounts: string[] = [];
  let closed: number | null = null;
  for (const r of raws) {
    const date = format ? parseDate(dayText(r.date), format) : null;
    if (!date && !/\d/.test(r.date)) continue;
    if (r.account && !accounts.includes(r.account)) accounts.push(r.account);
    const row = understand(r, date, comma);
    const w = word(r.action);
    if (w === 'splitOld') {
      closed = row.qty;
      continue;
    }
    if (w === 'split' && closed && row.qty) {
      row.ratio = to8(Math.abs(row.qty) / closed);
      row.kind = 'split';
      row.problem = null;
      closed = null;
    }
    out.push(row);
  }
  if (!out.length) throw new Error('This file has column names but no rows under them.');
  const first = out.find((r) => r.date)?.date;
  const last = [...out].reverse().find((r) => r.date)?.date;
  if (first && last && first > last && broker !== 'interactive_brokers') out.reverse();
  out.sort((a, b) => ((a.date ?? '9999') < (b.date ?? '9999') ? -1 : (a.date ?? '9999') > (b.date ?? '9999') ? 1 : 0));
  settleReinvestments(out);
  out.forEach((r, i) => (r.idx = i));
  return { broker, rows: out, accounts };
}
