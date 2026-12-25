/**
 * GridCanvas: retina-crisp canvas renderer for the sheet grid (§5.11 "Sheet grid (canvas)", §18 sheets budget).
 * Two layers:
 *   base     — cells: fills, gridlines, merges, data bars, borders, text (with overflow into empty neighbours),
 *              painted per pane (frozen corner / frozen rows / frozen cols / main).
 *   overlay  — headers, selection (1.5px accent border, accent wash, 6×6 fill handle), the copy marquee
 *              (marching ants), formula reference highlights, find matches, spill outline, resize guides.
 * The 1.0 look (brief §4): flat headers with hairlines, a flat fill handle, no halo or shadows. The selection and the
 * active cell move at once (keyboard navigation is instant, register C0); the copy marquee is drawn as static dashes, so
 * nothing repaints while nothing changes. A committed numeric result rolls its changed digits once, all together, over
 * REGISTER.numberRoll (200ms ease-out, no stagger, no overshoot; none under reduced motion). The fill drag shows a ghost
 * range with a count badge, and headers ghost-highlight the row and column under the pointer. Colours come from CSS
 * tokens and are re-read when the theme / accent changes; stored hex fills are adapted for dark themes.
 */
import { cellShown, regionShown } from './region';
import type { CellStyle, Rect } from '@/backend/types';
import { REGISTER } from '@/ui/motion/register';
import { ease } from '@/ui/motion/tokens';
import { subscribeRootAttrs, isReducedMotion } from '@/ui/motion/useReducedEffects';
import { cellKey, colName, MAX_COLS, MAX_ROWS, parseCell, rectContains, rectsIntersect, splitSheetRef } from './engine/addr';
import { tokenize } from './engine/lexer';
import type { CellData, GridController, Layout, PaintLayer } from './GridController';

interface Theme {
  dark: boolean;
  bg: string;
  text: string;
  text2: string;
  text3: string;
  grid: string;
  headerBg: string;
  ghost: string;
  ghostStrong: string;
  headerBorder: string;
  headerText: string;
  headerSelBg: string;
  headerSelFullBg: string;
  headerSelText: string;
  accent: string;
  accentText: string;
  accentSoft: string;
  inputBg: string;
  inputText: string;
  /** Fill and text of the colours the app's own sheets carry (`OWN_FILLS`, `OWN_TEXTS`). */
  tones: Record<Tone, { fill: string; text: string }>;
  loss: string;
  lossText: string;
  gainText: string;
  warning: string;
  warningSoft: string;
  borderStrong: string;
  /** Lines someone drew in the plain gray of the borders tool. */
  rule: string;
  gridCol: string;
  cat: string[];
  font: string;
  scale: number;
}

/** Parses #rgb / #rrggbb / rgb() / rgba() into [r, g, b, a]. */
function parseColor(c: string): [number, number, number, number] | null {
  const s = c.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return [parseInt(m[1][0] + m[1][0], 16), parseInt(m[1][1] + m[1][1], 16), parseInt(m[1][2] + m[1][2], 16), 1];
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, m[2] ? parseInt(m[2], 16) / 255 : 1];
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(s);
  if (m) return [+m[1], +m[2], +m[3], m[4] ? (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]) : 1];
  return null;
}

/** Mixes colour `a` into `b` by `t` (0..1), returning an opaque rgb(). */
function mixColor(a: string, b: string, t: number): string {
  const x = parseColor(a) ?? [94, 92, 230, 1];
  const y = parseColor(b) ?? [255, 255, 255, 1];
  const c = [0, 1, 2].map((i) => Math.round(y[i] + (x[i] - y[i]) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

function readTheme(): Theme {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const v = (n: string, fb = '') => cs.getPropertyValue(n).trim() || fb;
  const t = root.getAttribute('data-theme');
  const dark = t === 'dark' || t === 'midnight';
  const fontSize = parseFloat(cs.fontSize) || 14;
  const accent = v('--accent-solid', '#2F6EA7');
  const canvas = v('--bg-canvas', dark ? '#181818' : '#FCFCFC');
  const tone = (mark: string, ink: string, wash: number) => ({ fill: mixColor(v(mark, accent), canvas, wash), text: v(ink, accent) });
  const tag = dark ? 0.16 : 0.13;
  const tones: Theme['tones'] = {
    accent: { fill: mixColor(accent, canvas, dark ? 0.14 : 0.1), text: v('--accent-text', '#235F95') },
    blue: tone('--c-blue', '--c-blue-text', tag),
    green: tone('--c-green', '--c-green-text', tag),
    amber: tone('--c-amber', '--c-amber-text', tag),
    coral: tone('--c-coral', '--c-coral-text', tag),
  };
  return {
    dark,
    bg: v('--bg-canvas', dark ? '#111114' : '#FFFFFF'),
    text: v('--text-primary', dark ? '#EDEDF0' : '#18181B'),
    text2: v('--text-secondary', '#52525B'),
    text3: v('--text-tertiary', '#6E6E77'),
    // Rows are parted by the hairline of every table, columns by one half as strong (LOOK.md §2).
    grid: v('--line', dark ? 'rgba(240,240,240,0.06)' : 'rgba(20,20,20,0.075)'),
    gridCol: v('--line-column', dark ? 'rgba(240,240,240,0.035)' : 'rgba(20,20,20,0.05)'),
    headerBg: v('--bg-canvas', dark ? '#181818' : '#FCFCFC'),
    ghost: dark ? 'rgba(255,255,255,0.05)' : 'rgba(16,16,24,0.035)',
    ghostStrong: dark ? 'rgba(255,255,255,0.09)' : 'rgba(16,16,24,0.07)',
    headerBorder: v('--line', dark ? 'rgba(240,240,240,.06)' : 'rgba(20,20,20,.075)'),
    headerText: v('--text-tertiary', '#6E6E77'),
    headerSelBg: v('--state-selected', dark ? 'rgba(240,240,240,.085)' : 'rgba(20,20,20,.07)'),
    headerSelFullBg: mixColor(accent, v('--bg-canvas', '#FCFCFC'), dark ? 0.3 : 0.18),
    headerSelText: v('--text-primary', dark ? '#F0F0F0' : '#141414'),
    accent,
    accentText: v('--accent-text', '#235F95'),
    accentSoft: v('--accent-soft', 'rgba(47,110,167,.10)'),
    // Cells to fill in: the accent wash with accent text (LOOK.md §2).
    inputBg: tones.accent.fill,
    inputText: tones.accent.text,
    tones,
    loss: v('--loss', '#E5484D'),
    lossText: v('--loss-text', '#C9302C'),
    gainText: v('--gain-text', '#0B7F45'),
    warning: v('--warning', '#F5A524'),
    warningSoft: dark ? 'rgba(245,165,36,.22)' : 'rgba(245,165,36,.26)',
    borderStrong: v('--line-strong', dark ? 'rgba(240,240,240,.11)' : 'rgba(20,20,20,.14)'),
    rule: ruleColor(dark),
    cat: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => v(`--cat-${i}`)).map((c, i) => c || ['#5D95C4', '#579D9F', '#619F78', '#AC8947', '#CA7270', '#B97897', '#909498', '#5D95C4'][i]),
    font: v('--font-ui', 'Inter Variable, Inter, system-ui, sans-serif'),
    scale: fontSize / 14,
  };
}

// ───────────────────────────────────────────────────────────── colour adaptation (stored hex → theme)

function hexToHsl(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h, s, l];
}

const hsl = (h: number, s: number, l: number) => `hsl(${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 1000) / 10}%)`;

/** The lines of a table's own borders (headings, totals): the same gray wherever they are drawn. */
const ruleColor = (dark: boolean): string => (dark ? 'rgba(240,240,240,.34)' : 'rgba(20,20,20,.38)');

/** A stored border color as the theme draws it: grays take the theme's rule. */
export const adaptLine = (hex: string | undefined, dark: boolean): string => (!hex || isGray(hex) ? ruleColor(dark) : adaptText(hex, dark));

/** A color without a hue to speak of. */
function isGray(hex: string): boolean {
  const c = hexToHsl(hex);
  return !!c && c[1] * (1 - Math.abs(2 * c[2] - 1)) < 0.08;
}

export type Tone = 'accent' | 'blue' | 'green' | 'amber' | 'coral';
/**
 * The colours the app's own sheets and highlight choices store (Excel needs a hex), by what they stand for. They are
 * drawn in the theme's tones, so a ready-made sheet looks like the rest of the app; the file keeps its hex.
 */
const OWN_FILLS: Record<string, Tone> = { '#E8F0FE': 'accent', '#DDEBF8': 'blue', '#DCFCE7': 'green', '#DCF2E3': 'green', '#FCEFD0': 'amber', '#FDE2E1': 'coral', '#FBE3E4': 'coral' };
const OWN_TEXTS: Record<string, Tone> = { '#1A56DB': 'accent', '#1F6FA8': 'blue', '#166534': 'green', '#0B7F45': 'green', '#A15C00': 'amber', '#B91C1C': 'coral', '#C9302C': 'coral' };
export const ownFill = (hex: string): Tone | undefined => OWN_FILLS[hex.toUpperCase()];
export const ownText = (hex: string): Tone | undefined => OWN_TEXTS[hex.toUpperCase()];
/** Saturation of a tint on the dark sheet: the content tags are about 0.1, a stronger fill a little more. */
const MAX_TINT = 0.22;

const fillCache = new Map<string, string>();
/** A stored fill as the page draws it (CSS). The canvas asks `Theme.tones` for the app's own colours first. */
export function adaptFill(hex: string, dark: boolean): string {
  const own = ownFill(hex);
  if (own) return own === 'accent' ? 'var(--accent-soft)' : `var(--c-${own}-wash)`;
  if (!dark) return hex;
  const k = `f${hex}`;
  const hit = fillCache.get(k);
  if (hit) return hit;
  const c = hexToHsl(hex);
  let out = hex;
  if (c) {
    const [h, s, l] = c;
    // A gray stays a gray (a tint of a few percent turned into a brown or navy band).
    if (s * (1 - Math.abs(2 * l - 1)) < 0.03) {
      const gray = hsl(0, 0, l > 0.6 ? 0.1 + (1 - l) * 0.9 : Math.max(0.22, l * 0.7));
      fillCache.set(k, gray);
      return gray;
    }
    // Pastels become deep tints; saturated mid-tones are muted.
    out = l > 0.6 ? hsl(h, Math.min(MAX_TINT, s * 0.6, 0.1 + (1 - l) * 0.5), 0.14 + (1 - l) * 0.55) : hsl(h, s * 0.75, Math.max(0.22, l * 0.7));
  }
  fillCache.set(k, out);
  return out;
}

/** A stored text color as the page draws it (CSS), see `adaptFill`. */
export function adaptText(hex: string, dark: boolean): string {
  const own = ownText(hex);
  if (own) return own === 'accent' ? 'var(--accent-text)' : `var(--c-${own}-text)`;
  if (!dark) return hex;
  const k = `t${hex}`;
  const hit = fillCache.get(k);
  if (hit) return hit;
  const c = hexToHsl(hex);
  let out = hex;
  if (c) {
    const [h, s, l] = c;
    out = l < 0.55 ? hsl(h, s, Math.min(0.82, 1 - l * 0.7)) : hex;
  }
  fillCache.set(k, out);
  return out;
}

// ───────────────────────────────────────────────────────────── renderer

interface PaneRect {
  x: number;
  y: number;
  w: number;
  h: number;
  r0: number;
  r1: number;
  c0: number;
  c1: number;
  /** Text may overflow to the right past the pane (frozen columns while nothing is scrolled under them). */
  spill?: boolean;
}

const PAD = 6;
/** A row grows no taller than this to show its text; someone can still drag it taller. */
const MAX_AUTO_ROW_H = 400;

/** Display-only: numeric cells paint a true minus (U+2212) instead of the ASCII hyphen the engine emits for export/formula-bar use. */
function shownText(cd: CellData): string {
  return cd.k === 1 ? drawnNumber(cd.d) : cd.d;
}

const drawnNumber = (d: string): string => regionShown(d.charCodeAt(0) === 45 ? '\u2212' + d.slice(1) : d);

/**
 * The CSS cubic-bezier(x1, y1, x2, y2) easing as a function of progress 0..1 (Newton steps, then bisection). The canvas
 * roll uses the app's ease-out (motion tokens `ease.out`), so it never overshoots.
 */
export function bezierEase([x1, y1, x2, y2]: readonly number[]): (p: number) => number {
  const ax = 3 * x1 - 3 * x2 + 1;
  const bx = 3 * x2 - 6 * x1;
  const cx = 3 * x1;
  const ay = 3 * y1 - 3 * y2 + 1;
  const by = 3 * y2 - 6 * y1;
  const cy = 3 * y1;
  const x = (t: number) => ((ax * t + bx) * t + cx) * t;
  const y = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (p: number) => {
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    let t = p;
    for (let i = 0; i < 6; i++) {
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      const next = t - (x(t) - p) / d;
      if (next < 0 || next > 1) break;
      t = next;
    }
    if (Math.abs(x(t) - p) > 1e-4) {
      let lo = 0;
      let hi = 1;
      t = p;
      for (let i = 0; i < 24 && Math.abs(x(t) - p) > 1e-5; i++) {
        if (x(t) < p) lo = t;
        else hi = t;
        t = (lo + hi) / 2;
      }
    }
    return y(t);
  };
}
const easeOut = bezierEase(ease.out);
/** The roll of a committed result: one 200ms ease-out for every changed digit together (REGISTER.numberRoll). */
const ROLL_MS = REGISTER.numberRoll.in;

export interface GridHover {
  zone: 'cell' | 'colhead' | 'rowhead' | 'corner';
  r: number;
  c: number;
  fill: boolean;
}

export class GridCanvas {
  private ctrl: GridController;
  private base: HTMLCanvasElement;
  private over: HTMLCanvasElement;
  private bctx: CanvasRenderingContext2D;
  private octx: CanvasRenderingContext2D;
  private theme: Theme;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private offPaint: () => void;
  private offTheme: () => void;
  private loopRaf = 0;
  private hover: GridHover | null = null;
  private roll: { r: number; c: number; sheetId: string; before: string; t0: number; dir: number } | null = null;
  private measureCache = new Map<string, number>();
  private mq: MediaQueryList | null = null;

  constructor(ctrl: GridController, base: HTMLCanvasElement, over: HTMLCanvasElement) {
    this.ctrl = ctrl;
    this.base = base;
    this.over = over;
    this.bctx = base.getContext('2d', { alpha: false })!;
    this.octx = over.getContext('2d')!;
    this.theme = readTheme();
    this.offPaint = ctrl.onPaint((layer) => this.draw(layer));
    ctrl.onCommitted = (r, c, before, sheetId) => this.startRoll(r, c, before, sheetId);
    ctrl.textHeight = (cd, width) => this.textHeight(cd, width);
    ctrl.refitRows();
    this.offTheme = subscribeRootAttrs(() => {
      this.theme = readTheme();
      fillCache.clear();
      this.measureCache.clear();
      ctrl.refitRows();
      ctrl.paint();
    });
    this.watchDpr();
    if (typeof document !== 'undefined' && document.fonts?.ready) void document.fonts.ready.then(() => {
      this.measureCache.clear();
      ctrl.refitRows();
      ctrl.paint();
    });
  }

  private watchDpr(): void {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    this.mq?.removeEventListener('change', this.onDpr);
    this.mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    this.mq.addEventListener('change', this.onDpr);
  }

  private onDpr = () => {
    this.resize(this.w, this.h);
    this.watchDpr();
  };

  dispose(): void {
    if (this.ctrl.onCommitted) this.ctrl.onCommitted = null;
    this.ctrl.textHeight = null;
    this.offPaint();
    this.offTheme();
    this.mq?.removeEventListener('change', this.onDpr);
    if (this.loopRaf) cancelAnimationFrame(this.loopRaf);
  }

  resize(w: number, h: number): void {
    this.dpr = Math.min(3, window.devicePixelRatio || 1);
    this.w = w;
    this.h = h;
    for (const c of [this.base, this.over]) {
      c.width = Math.max(1, Math.round(w * this.dpr));
      c.height = Math.max(1, Math.round(h * this.dpr));
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
    }
    this.draw('base');
    this.draw('overlay');
  }

  /** Pointer hover (header ghosts, fill-handle dome); repaints the overlay on the next frame when it changes. */
  setHover(h: GridHover | null): void {
    const a = this.hover;
    const same = a === h || (!!a && !!h && a.zone === h.zone && a.r === h.r && a.c === h.c && a.fill === h.fill);
    if (same) return;
    this.hover = h;
    this.loop();
  }

  /** S15: roll the changed digits of a committed numeric result. */
  private startRoll(r: number, c: number, before: string, sheetId: string): void {
    const cd = this.ctrl.cell(r, c);
    if (!cd || cd.k !== 1 || sheetId !== this.ctrl.sheetId || cd.d === before || isReducedMotion()) return;
    if (!/\d/.test(cd.d) || cd.d.length > 24) return;
    const num = (t: string) => parseFloat(t.replace(/[−–]/g, '-').replace(/[^0-9.\-]/g, ''));
    const a = num(before);
    const b = num(cd.d);
    this.roll = { r, c, sheetId, before: /\d/.test(before) ? drawnNumber(before) : '', t0: performance.now(), dir: Number.isFinite(a) && Number.isFinite(b) && b < a ? -1 : 1 };
    this.draw('base');
    this.draw('overlay');
  }

  private rollMatches(r: number, c: number): boolean {
    const ro = this.roll;
    return !!ro && ro.r === r && ro.c === c && ro.sheetId === this.ctrl.sheetId;
  }

  /** x of a 1-device-pixel-crisp line. */
  private crisp(x: number): number {
    const d = this.dpr;
    return (Math.round(x * d) + 0.5) / d;
  }

  private fontFor(st: CellStyle, scale = this.theme.scale): string {
    const size = (st.font?.size ?? 13) * scale;
    return `${st.font?.i ? 'italic ' : ''}${st.font?.b ? 600 : 400} ${size}px ${this.theme.font}`;
  }

  private measure(ctx: CanvasRenderingContext2D, text: string, font: string): number {
    const k = `${font}|${text}`;
    let w = this.measureCache.get(k);
    if (w === undefined) {
      ctx.font = font;
      w = ctx.measureText(text).width;
      if (this.measureCache.size > 20_000) this.measureCache.clear();
      this.measureCache.set(k, w);
    }
    return w;
  }

  /** Text on several lines: wrapped, or typed with line breaks (which show without "Wrap text", as in Excel). */
  private isMultiline(cd: CellData, st: CellStyle): boolean {
    return cd.k === 2 && (!!st.align?.wrap || cd.d.includes('\n'));
  }

  /** The height a cell's text needs in a column `width` px wide; 0 when the default row height does. */
  private textHeight(cd: CellData, width: number): number {
    const st = this.ctrl.style(cd.s);
    const size = (st.font?.size ?? 13) * this.theme.scale;
    const many = this.isMultiline(cd, st);
    const lines = many ? this.wrapLines(this.bctx, cd.d, this.fontFor(st), st.align?.wrap ? width - PAD * 2 : Infinity).length : 1;
    if (lines === 1 && (st.font?.size ?? 13) <= 13) return 0;
    return Math.min(MAX_AUTO_ROW_H, lines * Math.round(size * 1.3) + 8);
  }

  /** The panes (frozen corner, frozen rows, frozen cols, main) with their visible index ranges. */
  private panes(l: Layout): PaneRect[] {
    const ctrl = this.ctrl;
    const v = ctrl.visible();
    const out: PaneRect[] = [];
    const fx = l.headerW + l.frozenW;
    const fy = l.headerH + l.frozenH;
    const main: PaneRect = { x: fx, y: fy, w: Math.max(0, this.w - fx), h: Math.max(0, this.h - fy), r0: v.r0, r1: v.r1, c0: v.c0, c1: v.c1 };
    // With nothing scrolled under the frozen columns, their text may run on into the next columns, so they paint last.
    const spill = this.ctrl.vp.scrollLeft === 0;
    if (l.fr) out.push({ x: fx, y: l.headerH, w: main.w, h: l.frozenH, r0: 0, r1: l.fr - 1, c0: v.c0, c1: v.c1 });
    out.push(main);
    if (l.fr && l.fc) out.push({ x: l.headerW, y: l.headerH, w: l.frozenW, h: l.frozenH, r0: 0, r1: l.fr - 1, c0: 0, c1: l.fc - 1, spill });
    if (l.fc) out.push({ x: l.headerW, y: fy, w: l.frozenW, h: main.h, r0: v.r0, r1: v.r1, c0: 0, c1: l.fc - 1, spill });
    return out;
  }

  draw(layer: PaintLayer): void {
    if (!this.w || !this.h) return;
    if (layer === 'base') this.drawBase();
    else this.drawOverlay();
  }

  // ───────────────────────────────────────────────────────────── base

  private drawBase(): void {
    const ctx = this.bctx;
    const th = this.theme;
    const l = this.ctrl.layout();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = th.bg;
    ctx.fillRect(0, 0, this.w, this.h);
    for (const pane of this.panes(l)) {
      if (pane.w <= 0 || pane.h <= 0) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(pane.x, pane.y, pane.spill ? this.w - pane.x : pane.w, pane.h);
      ctx.clip();
      this.drawPane(ctx, pane, l);
      ctx.restore();
    }
    // Frozen pane dividers: one line, a step stronger than a cell's.
    if (l.fc) {
      const x = l.headerW + l.frozenW;
      ctx.fillStyle = th.borderStrong;
      // Above the frozen rows the divider steps aside for titles that run across it.
      const top = this.ctrl.vp.scrollLeft === 0 ? l.headerH + l.frozenH : l.headerH;
      ctx.fillRect(x - 1, top, 1, this.h - top);
    }
    if (l.fr) {
      const y = l.headerH + l.frozenH;
      ctx.fillStyle = th.borderStrong;
      ctx.fillRect(l.headerW, y - 1, this.w - l.headerW, 1);
    }
  }

  private effStyle(cd: CellData | undefined): CellStyle {
    const ctrl = this.ctrl;
    const base = ctrl.style(cd?.s);
    if (!cd?.cf) return base;
    const o = ctrl.style(cd.cf);
    return { ...base, ...o, font: { ...base.font, ...o.font }, align: { ...base.align, ...o.align }, border: { ...base.border, ...o.border } };
  }

  private drawPane(ctx: CanvasRenderingContext2D, p: PaneRect, l: Layout): void {
    const ctrl = this.ctrl;
    const th = this.theme;
    const rows = ctrl.rows;
    const cols = ctrl.cols;
    const right = p.x + p.w;
    const bottom = p.y + p.h;
    // Column / row screen positions for the pane.
    const xs: number[] = [];
    const ys: number[] = [];
    // Edges from the pane's first index plus sizes (the next pane's scroll offset must not leak in).
    xs.push(ctrl.colX(p.c0, l));
    for (let c = p.c0; c <= p.c1; c++) xs.push(xs[xs.length - 1] + cols.size(c));
    ys.push(ctrl.rowY(p.r0, l));
    for (let r = p.r0; r <= p.r1; r++) ys.push(ys[ys.length - 1] + rows.size(r));
    // Merges intersecting the pane.
    const paneRect = { r0: p.r0, c0: p.c0, r1: p.r1, c1: p.c1 };
    const merges: Rect[] = [];
    const covered = new Set<number>();
    for (const m of ctrl.merges.values()) {
      if (!rectsIntersect(m, paneRect)) continue;
      merges.push(m);
      for (let r = Math.max(m.r0, p.r0); r <= Math.min(m.r1, p.r1); r++) for (let c = Math.max(m.c0, p.c0); c <= Math.min(m.c1, p.c1); c++) covered.add(cellKey(r, c));
    }

    // 1. gridlines
    ctx.beginPath();
    ctx.strokeStyle = th.gridCol;
    ctx.lineWidth = 1 / this.dpr;
    for (let i = 1; i < xs.length; i++) {
      const x = this.crisp(xs[i] - 0.5);
      // One line where columns are hidden, not one for each on top of the other.
      if (x < p.x || x > right || xs[i] === xs[i - 1]) continue;
      ctx.moveTo(x, p.y);
      ctx.lineTo(x, bottom);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.strokeStyle = th.grid;
    for (let i = 1; i < ys.length; i++) {
      const y = this.crisp(ys[i] - 0.5);
      if (y < p.y || y > bottom || ys[i] === ys[i - 1]) continue;
      ctx.moveTo(p.x, y);
      ctx.lineTo(right, y);
    }
    ctx.stroke();

    const head = ctrl.filter?.rect;
    // 2. fills, bars and borders
    const lineW = 1 / this.dpr;
    for (let ri = 0; ri <= p.r1 - p.r0; ri++) {
      const r = p.r0 + ri;
      const y = ys[ri];
      const hgt = ys[ri + 1] - y;
      if (hgt <= 0) continue;
      for (let ci = 0; ci <= p.c1 - p.c0; ci++) {
        const c = p.c0 + ci;
        const key = cellKey(r, c);
        if (covered.has(key)) continue;
        const cd = ctrl.cell(r, c);
        if (!cd) continue;
        const x = xs[ci];
        const w = xs[ci + 1] - x;
        if (w <= 0) continue;
        this.paintCellBack(ctx, cd, x, y, w, hgt, lineW);
      }
    }
    for (const m of merges) {
      const rp = ctrl.rectPx(m, l);
      const cd = ctrl.cell(m.r0, m.c0);
      ctx.fillStyle = th.bg;
      ctx.fillRect(rp.x, rp.y, rp.w - lineW, rp.h - lineW);
      if (cd) this.paintCellBack(ctx, cd, rp.x, rp.y, rp.w, rp.h, lineW);
    }

    // 3. text
    ctx.textBaseline = 'middle';
    for (let ri = 0; ri <= p.r1 - p.r0; ri++) {
      const r = p.r0 + ri;
      const y = ys[ri];
      const hgt = ys[ri + 1] - y;
      if (hgt <= 0) continue;
      // Start a few columns early so overflowing text from the left still shows.
      const startC = Math.max(r < l.fr || p.c0 < l.fc ? p.c0 : l.fc, p.c0 - 3);
      for (let c = startC; c <= p.c1; c++) {
        const key = cellKey(r, c);
        if (covered.has(key)) continue;
        const cd = ctrl.cell(r, c);
        if (!cd || !cd.d) continue;
        const x = c >= p.c0 ? xs[c - p.c0] : ctrl.colX(c, l);
        const w = cols.size(c);
        if (w <= 0) continue;
        // A filtered table's headings stop short of their key: words are cut, never covered.
        const keyRoom = head && r === head.r0 && c >= head.c0 && c <= head.c1 ? Math.min(22, w / 2) : 0;
        this.paintText(ctx, cd, r, c, x, y, w - keyRoom, hgt, p, l);
      }
    }
    for (const m of merges) {
      const cd = ctrl.cell(m.r0, m.c0);
      if (!cd?.d) continue;
      const rp = ctrl.rectPx(m, l);
      this.paintText(ctx, cd, m.r0, m.c0, rp.x, rp.y, rp.w, rp.h, p, l, true);
    }
    void rows;
  }

  private fillOf(hex: string): string {
    const own = ownFill(hex);
    return own ? this.theme.tones[own].fill : adaptFill(hex, this.theme.dark);
  }

  private textOf(hex: string): string {
    const own = ownText(hex);
    return own ? this.theme.tones[own].text : adaptText(hex, this.theme.dark);
  }

  private paintCellBack(ctx: CanvasRenderingContext2D, cd: CellData, x: number, y: number, w: number, h: number, lineW: number): void {
    const th = this.theme;
    const st = this.effStyle(cd);
    let fill = st.fill ? this.fillOf(st.fill) : null;
    if (!fill && st.role === 'input') fill = th.inputBg;
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, w - lineW, h - lineW);
    }
    if (cd.bar !== undefined && cd.bar > 0) {
      const bs = this.ctrl.style(cd.barStyle);
      const color = bs.fill ?? th.accent;
      const bw = Math.max(2, (w - 6) * cd.bar);
      ctx.save();
      ctx.globalAlpha = th.dark ? 0.3 : 0.24;
      ctx.fillStyle = color;
      roundRect(ctx, x + 3, y + 4, bw, h - 9, 3);
      ctx.fill();
      ctx.globalAlpha = th.dark ? 0.75 : 0.7;
      ctx.fillRect(x + 3, y + 4, Math.min(2, bw), h - 9);
      ctx.restore();
    }
    if (st.border) {
      for (const side of ['t', 'r', 'b', 'l'] as const) {
        const b = st.border[side];
        if (!b) continue;
        const wpx = b.style === 'thick' ? 3 : b.style === 'medium' ? 2 : 1;
        ctx.save();
        // A gray or black line is a rule at one strength, whichever gray a file or a template brought.
        ctx.fillStyle = b.color && ownText(b.color) ? this.textOf(b.color) : adaptLine(b.color, th.dark);
        if (b.style === 'dashed') {
          ctx.strokeStyle = ctx.fillStyle;
          ctx.setLineDash([3, 2]);
          ctx.lineWidth = 1;
          ctx.beginPath();
          if (side === 't' || side === 'b') {
            const yy = this.crisp(side === 't' ? y : y + h - 1);
            ctx.moveTo(x, yy);
            ctx.lineTo(x + w, yy);
          } else {
            const xx = this.crisp(side === 'l' ? x : x + w - 1);
            ctx.moveTo(xx, y);
            ctx.lineTo(xx, y + h);
          }
          ctx.stroke();
        } else if (side === 't') ctx.fillRect(x, y - (wpx > 1 ? 1 : 0), w, wpx);
        else if (side === 'b') ctx.fillRect(x, y + h - wpx, w, wpx);
        else if (side === 'l') ctx.fillRect(x - (wpx > 1 ? 1 : 0), y, wpx, h);
        else ctx.fillRect(x + w - wpx, y, wpx, h);
        ctx.restore();
      }
    }
  }

  private paintText(ctx: CanvasRenderingContext2D, cd: CellData, r: number, c: number, x: number, y: number, w: number, h: number, p: PaneRect, l: Layout, merged = false): void {
    if (this.rollMatches(r, c)) return; // the overlay draws the rolling digits
    const th = this.theme;
    const ctrl = this.ctrl;
    const st = this.effStyle(cd);
    const font = this.fontFor(st);
    ctx.font = font;
    let color = th.text;
    if (cd.k === 4) color = th.lossText;
    else if (st.font?.color) color = this.textOf(st.font.color);
    else if (st.role === 'input') color = th.inputText;
    const numFmt = ctrl.style(cd.s).numFmt ?? '';
    if (/\[red\]/i.test(numFmt) && /^[-(−]/.test(cd.d)) color = th.lossText;
    const hAlign = st.align?.h ?? (cd.k === 1 ? 'right' : cd.k === 3 || cd.k === 4 ? 'center' : 'left');
    const vAlign = st.align?.v ?? 'middle';
    const shown = cd.k === 3 ? cellShown(cd, st.role) : shownText(cd);
    let text = shown;
    const tw = this.measure(ctx, text, font);
    let clipX0 = x;
    let clipX1 = x + w;
    const wrap = this.isMultiline(cd, st);
    if (!wrap && !merged && tw > w - PAD * 2) {
      if (cd.k === 1) {
        // A General number that doesn't fit is shortened (fewer decimals, then 1.23E+17) as Excel does; formatted
        // numbers that don't fit show ####.
        const room = w - PAD * 2;
        const short = !numFmt || /^general$/i.test(numFmt) ? fitGeneral(cd.d, (t) => this.measure(ctx, t, font) <= room) : null;
        if (short) text = regionShown(short);
        else {
          const hashW = this.measure(ctx, '#', font);
          text = '#'.repeat(Math.max(1, Math.floor(room / Math.max(1, hashW))));
        }
      } else if (cd.k === 2 && hAlign === 'left') {
        // Overflow into empty cells to the right.
        let cc = c + 1;
        let extra = 0;
        while (tw > w + extra - PAD * 2 && cc < MAX_COLS && cc < c + 40) {
          const n = ctrl.cell(r, cc);
          if ((n && n.k !== 0) || ctrl.mergeAt(r, cc) || (cc === l.fc && c < l.fc && !p.spill)) break;
          extra += ctrl.cols.size(cc);
          cc++;
        }
        if (extra) {
          clipX1 = x + w + extra;
          // Hide the gridlines the text runs across.
          ctx.fillStyle = th.bg;
          const covered = { r0: r, c0: c + 1, r1: r, c1: cc - 1 };
          for (let k = covered.c0; k <= covered.c1; k++) {
            const n = ctrl.cell(r, k);
            const nst = this.effStyle(n);
            if (nst.fill || nst.role === 'input') continue;
            const kx = ctrl.colX(k, l);
            ctx.fillRect(kx - 1, y, ctrl.cols.size(k) + 1, h - 1);
          }
          ctx.fillStyle = color;
        }
      }
    }
    // Clip to the cell (plus any overflow) and the pane.
    ctx.save();
    ctx.beginPath();
    const cx0 = Math.max(clipX0, p.x);
    const cx1 = Math.min(clipX1, p.spill ? this.w : p.x + p.w);
    ctx.rect(cx0, Math.max(y, p.y), Math.max(0, cx1 - cx0), Math.max(0, Math.min(y + h, p.y + p.h) - Math.max(y, p.y)));
    ctx.clip();
    ctx.fillStyle = color;
    const size = (st.font?.size ?? 13) * th.scale;
    if (wrap) {
      const lines = this.wrapLines(ctx, text, font, st.align?.wrap ? w - PAD * 2 : Infinity);
      const lh = Math.round(size * 1.3);
      const total = lines.length * lh;
      // Text taller than its cell starts at the top: its first lines show, not the middle ones.
      let ty = vAlign === 'top' || total > h - 4 ? y + 4 + lh / 2 : vAlign === 'bottom' ? y + h - 4 - total + lh / 2 : y + (h - total) / 2 + lh / 2;
      for (const line of lines) {
        const lw = this.measure(ctx, line, font);
        const tx = hAlign === 'right' ? x + w - PAD - lw : hAlign === 'center' ? x + (w - lw) / 2 : x + PAD;
        ctx.fillText(line, tx, ty);
        ty += lh;
      }
    } else {
      const drawW = text === shown ? tw : this.measure(ctx, text, font);
      const tx = hAlign === 'right' ? x + w - PAD - drawW : hAlign === 'center' ? x + (w - drawW) / 2 : x + PAD;
      const ty = vAlign === 'top' ? y + 4 + size / 2 : vAlign === 'bottom' ? y + h - 4 - size / 2 : y + h / 2 + 0.5;
      ctx.fillText(text, tx, ty);
      if (st.font?.u || st.font?.s) {
        ctx.fillRect(tx, st.font?.u ? ty + size * 0.5 : ty, drawW, Math.max(1, size / 13));
      }
    }
    if (cd.k === 4) {
      // A small loss-coloured corner marks errors.
      ctx.fillStyle = th.loss;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 6, y);
      ctx.lineTo(x, y + 6);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private wrapLines(ctx: CanvasRenderingContext2D, text: string, font: string, maxW: number): string[] {
    const out: string[] = [];
    for (const para of text.split('\n')) {
      const words = para.split(/(\s+)/);
      let line = '';
      for (const word of words) {
        const next = line + word;
        if (line && this.measure(ctx, next, font) > maxW) {
          out.push(line.trimEnd());
          line = word.trimStart();
        } else line = next;
      }
      out.push(line);
      if (out.length > 50) break;
    }
    return out;
  }

  // ───────────────────────────────────────────────────────────── overlay

  private drawOverlay(): void {
    const ctx = this.octx;
    const ctrl = this.ctrl;
    const th = this.theme;
    const l = ctrl.layout();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    const now = performance.now();
    let animating = false;

    // Selection
    const editing = ctrl.edit && ctrl.edit.sheetId === ctrl.sheetId ? ctrl.edit : null;
    ctx.save();
    ctx.beginPath();
    ctx.rect(l.headerW, l.headerH, this.w - l.headerW, this.h - l.headerH);
    ctx.clip();

    // Find matches
    if (ctrl.find.open && ctrl.find.results.length) {
      const v = ctrl.visible();
      const vr = { r0: 0, c0: 0, r1: v.r1, c1: v.c1 };
      ctrl.find.results.forEach((m, i) => {
        if (m.sheetId !== ctrl.sheetId || !rectContains(vr, m.row, m.col)) return;
        const rp = ctrl.rectPx({ r0: m.row, c0: m.col, r1: m.row, c1: m.col }, l);
        ctx.fillStyle = th.warningSoft;
        ctx.fillRect(rp.x, rp.y, rp.w - 1, rp.h - 1);
        if (i === ctrl.find.index) {
          ctx.strokeStyle = th.warning;
          ctx.lineWidth = 2;
          ctx.strokeRect(rp.x + 1, rp.y + 1, rp.w - 3, rp.h - 3);
        }
      });
    }

    // Committed result rolling its digits (base skips this cell's text meanwhile).
    if (this.roll) {
      if (this.drawRoll(ctx, l, now)) animating = true;
      else {
        this.roll = null;
        this.draw('base');
      }
    }

    const ranges = ctrl.sel.ranges;
    const primaryIdx = ranges.length - 1;
    ranges.forEach((range, i) => {
      const rect = this.clampRect(range);
      const rp = ctrl.rectPx(rect, l);
      this.withPaneClip(ctx, rect, l, () => {
        const single = rect.r0 === rect.r1 && rect.c0 === rect.c1;
        const m = ctrl.mergeAt(rect.r0, rect.c0);
        const isOneMerged = !!m && m.r0 === rect.r0 && m.c0 === rect.c0 && m.r1 === rect.r1 && m.c1 === rect.c1;
        if (!single && !isOneMerged) {
          ctx.fillStyle = th.accent;
          ctx.globalAlpha = th.dark ? 0.14 : 0.1;
          ctx.fillRect(rp.x, rp.y, rp.w, rp.h);
          ctx.globalAlpha = 1;
        }
        ctx.strokeStyle = th.accent;
        ctx.lineWidth = i === primaryIdx ? 1.5 : 1;
        const inset = i === primaryIdx ? 0.75 : 0.5;
        ctx.strokeRect(rp.x - 1 + inset, rp.y - 1 + inset, rp.w + 1 - inset * 2 + (i === primaryIdx ? 0 : 0), rp.h + 1 - inset * 2);
      });
    });

    // Active cell: punch the fill out and outline it when inside a larger range.
    {
      const a = ctrl.sel.active;
      const m = ctrl.mergeAt(a.r, a.c);
      const ar = m ?? { r0: a.r, c0: a.c, r1: a.r, c1: a.c };
      const pr = this.clampRect(ctrl.primary);
      const bigger = pr.r1 > ar.r1 || pr.c1 > ar.c1 || pr.r0 < ar.r0 || pr.c0 < ar.c0 || ranges.length > 1;
      if (bigger) {
        const rp = ctrl.rectPx(ar, l);
        this.withPaneClip(ctx, ar, l, () => {
          ctx.clearRect(rp.x, rp.y, rp.w - 1, rp.h - 1);
          ctx.strokeStyle = th.accent;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(rp.x + 0.75, rp.y + 0.75, rp.w - 2.5, rp.h - 2.5);
        });
      }
    }

    // Spill outline for the active dynamic array.
    const spill = this.spillRect();
    if (spill) {
      const rp = ctrl.rectPx(spill, l);
      this.withPaneClip(ctx, spill, l, () => {
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = th.accent;
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(rp.x) + 0.5, Math.round(rp.y) + 0.5, rp.w - 2, rp.h - 2);
        ctx.restore();
      });
    }

    // Fill handle (6×6) at the primary range's bottom-right.
    if (!editing && ranges.length === 1) {
      const pr = this.clampRect(ctrl.primary);
      const full = ctrl.primary.r1 >= MAX_ROWS - 1 || ctrl.primary.c1 >= MAX_COLS - 1;
      if (!full) {
        const rp = ctrl.rectPx(pr, l);
        const cx = rp.x + rp.w - 1;
        const cy = rp.y + rp.h - 1;
        if (cx > l.headerW + 2 && cy > l.headerH + 2) this.drawFillHandle(ctx, cx, cy, !!this.hover?.fill || !!ctrl.fillPreview);
      }
    }

    // Fill drag preview: a ghost range (tint + dashed rim) with a count badge at the far corner.
    if (ctrl.fillPreview) {
      const fp = ctrl.fillPreview;
      const rp = ctrl.rectPx(fp, l);
      const p = ctrl.primary;
      ctx.save();
      ctx.fillStyle = th.accent;
      ctx.globalAlpha = th.dark ? 0.1 : 0.06;
      ctx.fillRect(rp.x, rp.y, rp.w, rp.h);
      ctx.globalAlpha = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = th.accent;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rp.x + 0.75, rp.y + 0.75, rp.w - 1.5, rp.h - 1.5);
      ctx.restore();
      const rows = fp.r1 - fp.r0 - (p.r1 - p.r0);
      const cols = fp.c1 - fp.c0 - (p.c1 - p.c0);
      const n = rows > 0 ? rows : cols;
      if (n > 0) {
        const label = `+${n.toLocaleString()} ${rows > 0 ? (n === 1 ? 'row' : 'rows') : n === 1 ? 'column' : 'columns'}`;
        const down = fp.r1 > p.r1 || fp.c1 > p.c1;
        const ax = down ? rp.x + rp.w : rp.x;
        const ay = down ? rp.y + rp.h : rp.y;
        this.drawBadge(ctx, label, ax, ay, down, l);
      }
    }

    // Copy marquee: static dashes (CRT-01: nothing repaints while it is shown; Escape or the next edit clears it).
    if (ctrl.marquee && ctrl.marquee.sheetId === ctrl.sheetId) {
      const rect = this.clampRect(ctrl.marquee.rect);
      const rp = ctrl.rectPx(rect, l);
      this.withPaneClip(ctx, rect, l, () => {
        ctx.save();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = th.bg;
        ctx.strokeRect(rp.x + 1, rp.y + 1, rp.w - 3, rp.h - 3);
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = th.accent;
        ctx.strokeRect(rp.x + 1, rp.y + 1, rp.w - 3, rp.h - 3);
        ctx.restore();
      });
    }

    // Formula reference highlights while editing.
    if (editing && editing.text.startsWith('=')) this.drawRefHighlights(ctx, editing.text, l);
    ctx.restore();

    this.drawHeaders(ctx, l);

    // Resize guide
    if (ctrl.resizeGuide) {
      const g = ctrl.resizeGuide;
      ctx.fillStyle = th.accent;
      if (g.axis === 'cols') {
        const x = ctrl.colX(g.index, l) + g.size;
        ctx.fillRect(Math.round(x) - 1, 0, 2, this.h);
      } else {
        const y = ctrl.rowY(g.index, l) + g.size;
        ctx.fillRect(0, Math.round(y) - 1, this.w, 2);
      }
    }

    if (animating) this.loop();
  }

  /** The fill handle: a flat accent square with a 1.5px canvas-coloured ring, so it reads on any fill. */
  private drawFillHandle(ctx: CanvasRenderingContext2D, cx: number, cy: number, hot: boolean): void {
    const th = this.theme;
    const s = hot ? 8 : 6;
    const x = cx - s / 2;
    const y = cy - s / 2;
    ctx.save();
    ctx.fillStyle = th.bg;
    ctx.fillRect(x - 1.5, y - 1.5, s + 3, s + 3);
    ctx.fillStyle = th.accent;
    ctx.fillRect(x, y, s, s);
    ctx.restore();
  }

  /** A small ink pill (fill count) anchored at a range corner, kept inside the grid. */
  private drawBadge(ctx: CanvasRenderingContext2D, label: string, ax: number, ay: number, after: boolean, l: Layout): void {
    const th = this.theme;
    const font = `600 ${11 * th.scale}px ${th.font}`;
    const tw = this.measure(ctx, label, font);
    const w = tw + 14;
    const h = 20;
    let x = after ? ax + 6 : ax - w - 6;
    let y = after ? ay + 6 : ay - h - 6;
    x = Math.min(Math.max(l.headerW + 4, x), this.w - w - 4);
    y = Math.min(Math.max(l.headerH + 4, y), this.h - h - 4);
    ctx.save();
    ctx.fillStyle = th.text;
    roundRect(ctx, x, y, w, h, 10);
    ctx.fill();
    ctx.fillStyle = th.bg;
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(label, x + 7, y + h / 2 + 0.5);
    ctx.restore();
  }

  /** Draws the rolling digits of `this.roll`; returns false once settled. */
  private drawRoll(ctx: CanvasRenderingContext2D, l: Layout, now: number): boolean {
    const ro = this.roll;
    const ctrl = this.ctrl;
    if (!ro || ro.sheetId !== ctrl.sheetId) return false;
    const cd = ctrl.cell(ro.r, ro.c);
    if (!cd || cd.k !== 1) return false;
    const elapsed = now - ro.t0;
    const text = shownText(cd);
    if (elapsed >= ROLL_MS) return false;
    // Every changed digit moves together on the ease-out: no stagger, no overshoot.
    const p = easeOut(elapsed / ROLL_MS);
    const th = this.theme;
    const st = this.effStyle(cd);
    const font = this.fontFor(st);
    let color = th.text;
    if (st.font?.color) color = this.textOf(st.font.color);
    else if (st.role === 'input') color = th.inputText;
    const numFmt = ctrl.style(cd.s).numFmt ?? '';
    if (/\[red\]/i.test(numFmt) && /^[-(−]/.test(text)) color = th.lossText;
    const rect = { r0: ro.r, c0: ro.c, r1: ro.r, c1: ro.c };
    const m = ctrl.mergeAt(ro.r, ro.c);
    const rp = ctrl.rectPx(m ?? rect, l);
    const tw = this.measure(ctx, text, font);
    if (tw > rp.w - PAD * 2) return false;
    const hAlign = st.align?.h ?? 'right';
    const size = (st.font?.size ?? 13) * th.scale;
    const vAlign = st.align?.v ?? 'middle';
    const ty = vAlign === 'top' ? rp.y + 4 + size / 2 : vAlign === 'bottom' ? rp.y + rp.h - 4 - size / 2 : rp.y + rp.h / 2 + 0.5;
    const xFor = (w: number) => (hAlign === 'left' ? rp.x + PAD : hAlign === 'center' ? rp.x + (rp.w - w) / 2 : rp.x + rp.w - PAD - w);
    const before = ro.before;
    const bw = before ? this.measure(ctx, before, font) : 0;
    const nx = xFor(tw);
    const bx = xFor(bw);
    const travel = Math.min(rp.h * 0.72, size * 1.25);
    this.withPaneClip(ctx, m ?? rect, l, () => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(rp.x + 1, rp.y + 1, rp.w - 3, rp.h - 3);
      ctx.clip();
      ctx.font = font;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = color;
      const n = Math.max(text.length, before.length);
      for (let j = 0; j < n; j++) {
        const ni = text.length - 1 - j;
        const bi = before.length - 1 - j;
        const nc = ni >= 0 ? text[ni] : '';
        const bc = bi >= 0 ? before[bi] : '';
        const npos = ni >= 0 ? nx + this.measure(ctx, text.slice(0, ni), font) : 0;
        const bpos = bi >= 0 ? bx + this.measure(ctx, before.slice(0, bi), font) : 0;
        if (nc === bc && Math.abs(npos - bpos) < 0.5) {
          ctx.globalAlpha = 1;
          ctx.fillText(nc, npos, ty);
          continue;
        }
        if (bc) {
          ctx.globalAlpha = 1 - p;
          ctx.fillText(bc, bpos, ty - ro.dir * travel * p);
        }
        if (nc) {
          ctx.globalAlpha = p;
          ctx.fillText(nc, npos, ty + ro.dir * travel * (1 - p));
        }
      }
      ctx.restore();
    });
    return true;
  }

  private loop(): void {
    if (this.loopRaf) return;
    this.loopRaf = requestAnimationFrame(() => {
      this.loopRaf = 0;
      this.drawOverlay();
    });
  }

  private clampRect(r: Rect): Rect {
    const ctrl = this.ctrl;
    return { r0: r.r0, c0: r.c0, r1: Math.min(r.r1, ctrl.rows.count - 1), c1: Math.min(r.c1, ctrl.cols.count - 1) };
  }

  /** Clip drawing of a range to the pane(s) it lives in, so it never paints over frozen panes. */
  private withPaneClip(ctx: CanvasRenderingContext2D, rect: Rect, l: Layout, fn: () => void): void {
    const fx = l.headerW + l.frozenW;
    const fy = l.headerH + l.frozenH;
    let x0 = l.headerW;
    let x1 = this.w;
    let y0 = l.headerH;
    let y1 = this.h;
    if (l.fc) {
      if (rect.c0 >= l.fc) x0 = fx;
      else if (rect.c1 < l.fc) x1 = fx;
    }
    if (l.fr) {
      if (rect.r0 >= l.fr) y0 = fy;
      else if (rect.r1 < l.fr) y1 = fy;
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0 - 1, y0 - 1, x1 - x0 + 2, y1 - y0 + 2);
    ctx.clip();
    fn();
    ctx.restore();
  }

  private spillRect(): Rect | null {
    const ctrl = this.ctrl;
    const a = ctrl.sel.active;
    let anchor: { r: number; c: number } | null = null;
    if (ctrl.activeInfo.spillOf) anchor = parseCell(ctrl.activeInfo.spillOf);
    else {
      const cd = ctrl.cell(a.r, a.c);
      if (cd?.f === 1 && (ctrl.cell(a.r + 1, a.c)?.f === 2 || ctrl.cell(a.r, a.c + 1)?.f === 2)) anchor = a;
    }
    if (!anchor) return null;
    let r1 = anchor.r;
    let c1 = anchor.c;
    while (ctrl.cell(r1 + 1, anchor.c)?.f === 2 && r1 - anchor.r < 100_000) r1++;
    while (ctrl.cell(anchor.r, c1 + 1)?.f === 2 && c1 - anchor.c < 16_384) c1++;
    if (r1 === anchor.r && c1 === anchor.c) return null;
    return { r0: anchor.r, c0: anchor.c, r1, c1 };
  }

  private drawRefHighlights(ctx: CanvasRenderingContext2D, text: string, l: Layout): void {
    const ctrl = this.ctrl;
    const th = this.theme;
    const seen = new Map<string, number>();
    const sheetName = ctrl.sheet?.name ?? '';
    const editSheet = ctrl.sheets.find((s) => s.id === ctrl.edit?.sheetId)?.name ?? sheetName;
    for (const tok of tokenize(text)) {
      if (tok.t !== 'ref' || !tok.ref) continue;
      const target = tok.ref.sheet ?? editSheet;
      if (target.toLowerCase() !== sheetName.toLowerCase()) continue;
      const key = tok.v.replace(/\$/g, '').toUpperCase();
      let idx = seen.get(key);
      if (idx === undefined) {
        idx = seen.size;
        seen.set(key, idx);
      }
      const color = th.cat[refColorIndex(idx)];
      const rect = this.clampRect(tok.ref.rect);
      const rp = ctrl.rectPx(rect, l);
      this.withPaneClip(ctx, rect, l, () => {
        ctx.fillStyle = color;
        ctx.globalAlpha = th.dark ? 0.16 : 0.1;
        ctx.fillRect(rp.x, rp.y, rp.w, rp.h);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(rp.x + 0.25, rp.y + 0.25, rp.w - 1.5, rp.h - 1.5);
        for (const [cx, cy] of [[rp.x, rp.y], [rp.x + rp.w - 1, rp.y], [rp.x, rp.y + rp.h - 1], [rp.x + rp.w - 1, rp.y + rp.h - 1]]) {
          ctx.fillStyle = th.bg;
          ctx.fillRect(cx - 3, cy - 3, 6, 6);
          ctx.fillStyle = color;
          ctx.fillRect(cx - 2, cy - 2, 4, 4);
        }
      });
    }
    void splitSheetRef;
  }

  private drawHeaders(ctx: CanvasRenderingContext2D, l: Layout): void {
    const ctrl = this.ctrl;
    const th = this.theme;
    const v = ctrl.visible();
    const fontSize = 12 * th.scale;
    const font = `400 ${fontSize}px ${th.font}`;
    const fontSel = `500 ${fontSize}px ${th.font}`;
    // Selection coverage per header.
    const colState = (c: number): 0 | 1 | 2 => {
      let s: 0 | 1 | 2 = 0;
      for (const r of ctrl.sel.ranges) {
        if (c < r.c0 || c > r.c1) continue;
        if (r.r0 === 0 && r.r1 >= MAX_ROWS - 1) return 2;
        s = 1;
      }
      return s;
    };
    const rowState = (rr: number): 0 | 1 | 2 => {
      let s: 0 | 1 | 2 = 0;
      for (const r of ctrl.sel.ranges) {
        if (rr < r.r0 || rr > r.r1) continue;
        if (r.c0 === 0 && r.c1 >= MAX_COLS - 1) return 2;
        s = 1;
      }
      return s;
    };
    const hv = this.hover;
    // Column header strip: a flat fill with hairlines (brief §4: no lit or machined surfaces).
    ctx.fillStyle = th.headerBg;
    ctx.fillRect(l.headerW, 0, this.w - l.headerW, l.headerH);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    const colsToDraw: number[] = [];
    for (let c = 0; c < l.fc; c++) colsToDraw.push(c);
    for (let c = v.c0; c <= v.c1; c++) colsToDraw.push(c);
    const fx = l.headerW + l.frozenW;
    for (const c of colsToDraw) {
      const x = ctrl.colX(c, l);
      const w = ctrl.cols.size(c);
      if (w <= 0) continue;
      ctx.save();
      ctx.beginPath();
      if (c >= l.fc) ctx.rect(fx, 0, this.w - fx, l.headerH);
      else ctx.rect(l.headerW, 0, l.frozenW, l.headerH);
      ctx.clip();
      const s = colState(c);
      if (s) {
        ctx.fillStyle = s === 2 ? th.headerSelFullBg : th.headerSelBg;
        ctx.fillRect(x, 0, w, l.headerH);
      } else if (hv && hv.c === c && hv.zone !== 'rowhead' && hv.zone !== 'corner') {
        ctx.fillStyle = hv.zone === 'colhead' ? th.ghostStrong : th.ghost;
        ctx.fillRect(x, 0, w, l.headerH);
      }
      ctx.font = s ? fontSel : font;
      ctx.fillStyle = s ? th.headerSelText : th.headerText;
      ctx.fillText(colName(c), x + w / 2, l.headerH / 2 + 0.5);
      ctx.fillStyle = th.headerBorder;
      ctx.fillRect(Math.round(x + w) - 1, 0, 1 / this.dpr, l.headerH);
      if (c > 0 && ctrl.cols.isFolded(c - 1)) {
        // Hidden columns before this one: a small double line where they are.
        ctx.fillStyle = th.text3;
        ctx.fillRect(Math.round(x) - 1, 5, 1, l.headerH - 10);
        ctx.fillRect(Math.round(x) + 1, 5, 1, l.headerH - 10);
      }
      ctx.restore();
    }
    ctx.fillStyle = th.headerBorder;
    ctx.fillRect(0, l.headerH - 1 / this.dpr, this.w, 1 / this.dpr);

    // Row header strip: flat, like the column headers.
    ctx.fillStyle = th.headerBg;
    ctx.fillRect(0, l.headerH, l.headerW, this.h - l.headerH);
    ctx.textAlign = 'right';
    const rowsToDraw: number[] = [];
    for (let r = 0; r < l.fr; r++) rowsToDraw.push(r);
    for (let r = v.r0; r <= v.r1; r++) rowsToDraw.push(r);
    const fy = l.headerH + l.frozenH;
    // Rows a filter leaves showing are numbered in the accent (Excel's cue that rows are hidden around them).
    const filter = ctrl.rows.filteredCount ? ctrl.sheet?.filter : undefined;
    for (const r of rowsToDraw) {
      const y = ctrl.rowY(r, l);
      const h = ctrl.rows.size(r);
      if (h <= 0) continue;
      ctx.save();
      ctx.beginPath();
      if (r >= l.fr) ctx.rect(0, fy, l.headerW, this.h - fy);
      else ctx.rect(0, l.headerH, l.headerW, l.frozenH);
      ctx.clip();
      const s = rowState(r);
      if (s) {
        ctx.fillStyle = s === 2 ? th.headerSelFullBg : th.headerSelBg;
        ctx.fillRect(0, y, l.headerW, h);
      } else if (hv && hv.r === r && hv.zone !== 'colhead' && hv.zone !== 'corner') {
        ctx.fillStyle = hv.zone === 'rowhead' ? th.ghostStrong : th.ghost;
        ctx.fillRect(0, y, l.headerW, h);
      }
      ctx.font = s ? fontSel : font;
      ctx.fillStyle = s ? th.headerSelText : filter && r > filter.rect.r0 && r <= filter.rect.r1 ? th.accent : th.headerText;
      ctx.fillText(String(r + 1), l.headerW - 8, y + h / 2 + 0.5);
      ctx.fillStyle = th.headerBorder;
      ctx.fillRect(0, Math.round(y + h) - 1, l.headerW, 1 / this.dpr);
      if (r > 0 && ctrl.rows.isFolded(r - 1)) {
        ctx.fillStyle = th.text3;
        ctx.fillRect(8, Math.round(y) - 1, l.headerW - 16, 1);
        ctx.fillRect(8, Math.round(y) + 1, l.headerW - 16, 1);
      }
      ctx.restore();
    }
    ctx.fillStyle = th.headerBorder;
    ctx.fillRect(l.headerW - 1 / this.dpr, 0, 1 / this.dpr, this.h);
    // Frozen dividers continue through the headers.
    ctx.fillStyle = th.borderStrong;
    if (l.fc) ctx.fillRect(fx - 1, 0, 1, l.headerH);
    if (l.fr) ctx.fillRect(0, fy - 1, l.headerW, 1);
    // Corner: select-all triangle.
    ctx.fillStyle = hv?.zone === 'corner' ? mixColor(th.text, th.headerBg, th.dark ? 0.08 : 0.05) : th.headerBg;
    ctx.fillRect(0, 0, l.headerW - 1 / this.dpr, l.headerH - 1 / this.dpr);
    const all = ctrl.sel.ranges.some((r) => r.r0 === 0 && r.c0 === 0 && r.r1 >= MAX_ROWS - 1 && r.c1 >= MAX_COLS - 1);
    ctx.fillStyle = all ? th.accent : th.text3;
    ctx.globalAlpha = all ? 1 : 0.3;
    ctx.beginPath();
    ctx.moveTo(l.headerW - 6, l.headerH - 6);
    ctx.lineTo(l.headerW - 6, l.headerH - 15);
    ctx.lineTo(l.headerW - 15, l.headerH - 6);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
  }
}

/** Reference colours cycle through the categorical palette (iris, amber, teal, pink, sky, violet, lime, orange). */
export function refColorIndex(i: number): number {
  return [0, 3, 2, 4, 1, 5, 6, 7][i % 8];
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

/** The longest rounding of a General number display that fits (decimals first, then scientific), or null. */
export function fitGeneral(shown: string, fits: (t: string) => boolean): string | null {
  const n = Number(shown.replace(/\u2212/g, '-').replace(/,/g, ''));
  if (!/^[-\u2212]?[\d,]*\.?\d+(e[+-]?\d+)?$/i.test(shown) || !Number.isFinite(n)) return null;
  const minus = (t: string) => t.replace(/^-/, '\u2212');
  const dot = shown.indexOf('.');
  if (dot >= 0 && Math.abs(n) >= 1e-4 && Math.abs(n) < 1e15) {
    for (let d = shown.length - dot - 2; d >= 0; d--) {
      const t = minus(Number(n.toFixed(d)).toString());
      if (fits(t)) return t;
    }
  }
  for (let d = 5; d >= 0; d--) {
    const t = minus(n.toExponential(d).replace(/\.?0+e/, 'e').replace('e', 'E').replace(/E\+?(-?)(\d)$/, 'E+$10$2').replace('E+-', 'E-'));
    if (fits(t)) return t;
  }
  return null;
}
