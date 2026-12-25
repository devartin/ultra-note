/**
 * Formula-editing helpers shared by the cell editor and the formula bar: syntax-coloured spans, the autocomplete
 * context at the caret, and the innermost function call (for signature help).
 */
import type { SheetFunctionInfo } from '@/backend/types';
import { api } from '@/backend';
import { tokenize, type Token } from './engine/lexer';
import { refColorIndex } from './GridCanvas';

export interface Span {
  text: string;
  cls: string;
  /** Reference colour index (cat palette) for ref tokens. */
  ref?: number;
}

/** Coloured spans for a formula (refs get the same colours as their grid highlights). */
export function formulaSpans(text: string): Span[] {
  if (!text.startsWith('=')) return [{ text, cls: '' }];
  const seen = new Map<string, number>();
  return tokenize(text).map((t) => {
    switch (t.t) {
      case 'ref': {
        const key = t.v.replace(/\$/g, '').toUpperCase();
        let i = seen.get(key);
        if (i === undefined) {
          i = seen.size;
          seen.set(key, i);
        }
        return { text: t.v, cls: 'tok-ref', ref: refColorIndex(i) + 1 };
      }
      case 'func':
        return { text: t.v, cls: 'tok-fn' };
      case 'num':
        return { text: t.v, cls: 'tok-num' };
      case 'str':
        return { text: t.v, cls: 'tok-str' };
      case 'bool':
        return { text: t.v, cls: 'tok-bool' };
      case 'err':
      case 'bad':
        return { text: t.v, cls: 'tok-err' };
      case 'name':
        return { text: t.v, cls: 'tok-name' };
      case 'op':
      case 'lp':
      case 'rp':
      case 'comma':
        return { text: t.v, cls: 'tok-op' };
      default:
        return { text: t.v, cls: '' };
    }
  });
}

export interface CompletionContext {
  /** Prefix being typed (function or name). */
  prefix: string;
  start: number;
  end: number;
}

/** The identifier being typed at the caret, when completion makes sense there. */
export function completionAt(text: string, caret: number): CompletionContext | null {
  if (!text.startsWith('=')) return null;
  const toks = tokenize(text.slice(0, caret));
  const last = toks[toks.length - 1];
  if (!last) return null;
  if (last.t !== 'name' && last.t !== 'ref' && last.t !== 'bool') return null;
  if (last.e !== caret) return null;
  if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(last.v)) return null;
  // A cell reference (B4, AA10) is not the start of a function or name.
  if (last.t === 'ref' && /^\$?[A-Za-z]{1,3}\$?\d+$/.test(last.v)) return null;
  // Only after an operator, '(', ',' or '='.
  let prev: Token | undefined;
  for (let i = toks.length - 2; i >= 0; i--) {
    if (toks[i].t !== 'ws') {
      prev = toks[i];
      break;
    }
  }
  if (prev && !(prev.t === 'op' || prev.t === 'lp' || prev.t === 'comma' || prev.t === 'semi')) return null;
  const after = text.slice(caret);
  if (/^[A-Za-z0-9_.(]/.test(after)) return null;
  return { prefix: last.v, start: last.s, end: last.e };
}

export interface CallContext {
  name: string;
  argIndex: number;
  /** Offset of the function name. */
  start: number;
}

/** The innermost function call containing the caret. */
export function callAt(text: string, caret: number): CallContext | null {
  if (!text.startsWith('=')) return null;
  const toks = tokenize(text.slice(0, caret));
  const stack: CallContext[] = [];
  let pendingFn: Token | null = null;
  let depthNonFn = 0;
  const parenKinds: ('fn' | 'group')[] = [];
  for (const t of toks) {
    if (t.t === 'func') {
      pendingFn = t;
      continue;
    }
    if (t.t === 'lp') {
      if (pendingFn) {
        stack.push({ name: pendingFn.v.toUpperCase(), argIndex: 0, start: pendingFn.s });
        parenKinds.push('fn');
      } else {
        parenKinds.push('group');
        depthNonFn++;
      }
      pendingFn = null;
      continue;
    }
    pendingFn = null;
    if (t.t === 'rp') {
      const k = parenKinds.pop();
      if (k === 'fn') stack.pop();
      else if (k === 'group') depthNonFn--;
      continue;
    }
    if (t.t === 'comma' && stack.length && parenKinds[parenKinds.length - 1] === 'fn') stack[stack.length - 1].argIndex++;
  }
  void depthNonFn;
  return stack[stack.length - 1] ?? null;
}

let fnCache: SheetFunctionInfo[] | null = null;
let fnPromise: Promise<SheetFunctionInfo[]> | null = null;

/** The function catalogue (`sheet_functions`), cached for the session. */
export function loadFunctions(): Promise<SheetFunctionInfo[]> {
  if (fnCache) return Promise.resolve(fnCache);
  fnPromise ??= api.sheet
    .functions({})
    .then((list) => {
      fnCache = list;
      return list;
    })
    .catch((e) => {
      fnPromise = null;
      throw e;
    });
  return fnPromise;
}

export function cachedFunctions(): SheetFunctionInfo[] | null {
  return fnCache;
}

/** Ranked completions: prefix matches first (popular functions boosted), then substring matches. */
export function rankFunctions(list: SheetFunctionInfo[], prefix: string, names: { name: string }[] = []): { kind: 'fn' | 'name'; name: string; info?: SheetFunctionInfo }[] {
  const p = prefix.toUpperCase();
  const popular = ['SUM', 'AVERAGE', 'IF', 'COUNT', 'MAX', 'MIN', 'ROUND', 'VLOOKUP', 'XLOOKUP', 'SUMIFS', 'COUNTIF', 'PMT', 'IFERROR', 'INDEX', 'MATCH', 'TODAY', 'TEXT', 'NPV', 'FILTER', 'SORT'];
  const score = (n: string) => {
    if (n === p) return 0;
    if (n.startsWith(p)) return 1 + (popular.includes(n) ? -0.5 + popular.indexOf(n) / 100 : 0) + n.length / 100;
    if (n.includes(p)) return 3 + n.length / 100;
    return 99;
  };
  const fns = list
    .map((f) => ({ kind: 'fn' as const, name: f.name, info: f, s: score(f.name) }))
    .filter((x) => x.s < 99);
  const nm = names.map((n) => ({ kind: 'name' as const, name: n.name, s: score(n.name.toUpperCase()) - 0.25 })).filter((x) => x.s < 99);
  return [...fns, ...nm].sort((a, b) => a.s - b.s || a.name.localeCompare(b.name)).slice(0, 8);
}

/** "ROUND needs 2 values, separated by commas." for the desktop's "ROUND takes 2 arguments". A function that takes
 *  any number of values (SUM, CHOOSE, IFS: up to the 254 or 255 a formula allows) "needs at least 1 value" — the
 *  limit is the spreadsheet's, not something to learn. */
function arityText(name: string, min: number, max: number): string {
  if (max === 0) return `${name} doesn’t take any values. Leave its brackets empty.`;
  const s = (n: number) => (n === 1 ? '' : 's');
  if (max >= 254) return `${name} needs at least ${min} value${s(min)}${min > 1 ? ', separated by commas' : ''}.`;
  const sep = max > 1 ? ', separated by commas' : '';
  if (min === max) return `${name} needs ${min} value${s(min)}${sep}.`;
  if (min === 0) return `${name} takes up to ${max} value${s(max)}${sep}.`;
  return `${name} needs ${min} to ${max} values${sep}.`;
}

/** The common functions as Excel names them in other languages: a formula is written with the English names here. */
const ELSEWHERE: Record<string, string> = Object.fromEntries(
  [
    'SUM SUMME SOMME SUMA SOMMA SOM',
    'AVERAGE MITTELWERT MOYENNE PROMEDIO MEDIA GEMIDDELDE',
    'COUNT ANZAHL NB CONTAR CONTA.NUMERI AANTAL',
    'COUNTA ANZAHL2 NBVAL CONTARA CONTA.VALORI AANTALARG',
    'IF WENN SI SE ALS',
    'IFERROR WENNFEHLER SIERREUR SI.ERROR SE.ERRORE SEERRO ALS.FOUT',
    'SUMIF SUMMEWENN SOMME.SI SUMAR.SI SOMMA.SE SOMASE SOM.ALS',
    'SUMIFS SUMMEWENNS SOMME.SI.ENS SUMAR.SI.CONJUNTO SOMMA.PIÙ.SE SOMASES',
    'COUNTIF ZÄHLENWENN NB.SI CONTAR.SI CONTA.SE CONT.SE AANTAL.ALS',
    'VLOOKUP SVERWEIS RECHERCHEV BUSCARV BUSCAR.V CERCA.VERT PROCV VERT.ZOEKEN',
    'XLOOKUP XVERWEIS RECHERCHEX BUSCARX CERCA.X PROCX X.ZOEKEN',
    'ROUND RUNDEN ARRONDI REDONDEAR ARROTONDA ARRED AFRONDEN',
    'TODAY HEUTE AUJOURDHUI AUJOURD.HUI HOY OGGI HOJE VANDAAG',
    'NOW JETZT MAINTENANT AHORA ADESSO AGORA NU',
    'DATE DATUM FECHA DATA',
    'YEAR JAHR ANNEE AÑO ANNO ANO JAAR',
    'MONTH MONAT MOIS MES MESE MÊS MAAND',
    'PMT RMZ VPM PAGO RATA PGTO BET',
  ].flatMap((l) => {
    const [name, ...others] = l.split(' ');
    return others.map((o) => [o, name]);
  }),
);

/** The first function of a formula that goes by another name here. */
function foreignFunction(formula: string): { typed: string; name: string } | null {
  for (const [, fn] of formula.replace(/"[^"]*"/g, '').matchAll(/([\p{L}_][\p{L}\d_.]*)\s*\(/gu)) {
    const typed = fn.toUpperCase();
    if (Object.hasOwn(ELSEWHERE, typed)) return { typed, name: ELSEWHERE[typed] };
  }
  return null;
}

/**
 * A formula or cell error in plain words: the parser's position spans ("(at 3..4)") are dropped and the common
 * messages are explained the way a newcomer would understand them.
 */
export function friendlyFormulaError(message: string, formula = ''): string {
  const m = message.replace(/\s*\((?:at\s+)?\d+\.\.\d+\)\s*$/, '').trim();
  const known: [RegExp, string | ((x: RegExpExecArray) => string)][] = [
    [/^Unexpected end of formula$/i, 'This formula isn’t finished. Add the missing value or closing bracket.'],
    [/^Unexpected token$/i, 'Something in this formula is out of place. Check for a missing operator, comma or bracket.'],
    [/^Expected , or \)$/i, 'A comma or a closing bracket is missing.'],
    [/^Expected \($/i, 'Add an opening bracket after the function name.'],
    [/^Expected , ; or \}$/i, 'A list in braces needs commas or semicolons between its values.'],
    [/^Unexpected character '(.+)'$/i, (x) => `This formula can’t use the character “${x[1]}”.`],
    [/^Circular reference\.?$/i, 'This formula refers back to its own cell, directly or through other cells.'],
    [/^Unknown function or name\.?$/i, 'There is no function or named range with that name. Check the spelling.'],
    [/^([A-Z][A-Z0-9._]*) takes (\d+)(?: to (\d+))? arguments?$/, (x) => arityText(x[1], Number(x[2]), Number(x[3] ?? x[2]))],
  ];
  if (/^Unknown function or name\.?$|doesn’t recognise\.?$/i.test(m)) {
    const hint = foreignFunction(formula);
    if (hint) return `There is no function ${hint.typed}. Did you mean ${hint.name}?`;
  }
  for (const [re, out] of known) {
    const x = re.exec(m);
    if (x) return typeof out === 'string' ? out : out(x);
  }
  return m;
}
