/// <reference types="node" />
/**
 * The motion scanners behind register.test.ts (MOT-10): every stylesheet and every TS/TSX file in src/ is checked for
 * animation / transition durations, motion transitions, WAAPI calls, springs, staggers, inline CSS timings and
 * setTimeout-sequenced animation.
 *
 * Errors (`scanStylesheet`, `scanTs`; must be empty):
 *   - a duration over its budget: a `motion: <registerName>` comment on its line or up to two lines above names the
 *     entry (C3: delays included); without one the budget is the small tier (240ms);
 *   - under reduced motion (selectors with [data-motion="reduced"], `reduced ? … : …` branches) anything over 80ms;
 *   - springs, staggers, infinite animations that are not loading indicators, unknown register names;
 *   - a duration or delay computed from literal numbers (`Math.min(3.2, 1.6 + n / 40)`) without a marker: the scanner
 *     cannot see its value, so it must name its register entry;
 *   - WAAPI keyframes with `offset`s and a non-linear effect `easing` (the easing applies to the whole iteration and
 *     moves the offsets: Celebrate's 180ms fade-out took about 500ms).
 *
 * Unregistered literals (`literalsInStylesheet`, `literalsInTs`; a ratchet in register.test.ts): every literal
 * duration or delay that does not come from the register — a `--dur-*` token, `motionMs()` / `REGISTER` in TS, or a
 * `motion: <name>` marker. New code may not add any; the baseline only goes down.
 */
import ts from "typescript";
import { scanCss } from "../../../test/guards/css";
import { CLASSES, MAX_NON_SIGNATURE_MS, PLAYBACKS, REDUCED_FADE_MS, REGISTER, type MotionName } from "../register";

export const ms = (v: string) => (v.endsWith("ms") ? parseFloat(v) : parseFloat(v) * 1000);
const TIME = /(?<![\w.-])(-?\d*\.?\d+)(ms|s)\b/g;
const isName = (n: string): n is MotionName => n in REGISTER || n in PLAYBACKS;

/** The register entry named by a `motion: <name>` marker on `line` or up to two lines above it. */
function markerAt(lines: string[], line: number): { name: string; known: boolean } | null {
  for (let l = line; l >= Math.max(1, line - 2); l--) {
    const m = /motion:\s*([A-Za-z][\w-]*)/.exec(lines[l - 1] ?? "");
    if (m) return { name: m[1], known: isName(m[1]) };
  }
  return null;
}

/** Longest duration the entry allows (C3: entrance or exit, delays included; a playback: its longest run). */
const budgetOf = (name: string) => (name in PLAYBACKS ? PLAYBACKS[name as keyof typeof PLAYBACKS].maxMs : Math.max(REGISTER[name as MotionName].in, REGISTER[name as MotionName].out));
/** Whether delays count against the budget: the signatures and the playbacks. */
const withDelays = (name: string | null) => !!name && (name in PLAYBACKS || REGISTER[name as MotionName]?.cls === "C3");

// ─────────────────────────────────────────────────────────────────────────────────────────── CSS scan

/** Selectors whose infinite animation reports work in progress (spinners, shimmers, indeterminate bars). */
const LOADING = /spin|shimmer|skeleton|indeterminate|kdf|progress|loading/i;
const TIMING_PROPS = /^(animation|transition)(-duration|-delay)?$/;

export function scanStylesheet(file: string, raw: string): string[] {
  const bad: string[] = [];
  const lines = raw.split("\n");
  const { decls } = scanCss(raw);
  for (const d of decls) {
    if (d.atRules.some((a) => /^@keyframes/i.test(a))) continue;
    if (/^--dur-/.test(d.prop)) {
      for (const m of d.value.matchAll(TIME)) if (ms(m[0]) > CLASSES.C3.maxIn) bad.push(`${file}:${d.line} ${d.prop}: ${d.value} (> 600ms)`);
      continue;
    }
    if (!TIMING_PROPS.test(d.prop)) continue;
    const where = `${file}:${d.line} ${d.selector} { ${d.prop}: ${d.value} }`;
    const reduced = /data-motion="?reduced/.test(d.selector) || d.atRules.some((a) => /prefers-reduced-motion/.test(a));
    const infinite = /\binfinite\b/.test(d.value);
    if (infinite) {
      if (!LOADING.test(d.selector) && markerAt(lines, d.line)?.name !== "loading") bad.push(`${where}: an infinite animation that is not a loading indicator`);
      continue;
    }
    // Split into items: durations and delays per comma-separated transition / animation.
    const items = d.value.split(/,(?![^(]*\))/);
    for (const item of items) {
      if (/\bcalc\(.*\*/.test(item) && /delay|animation/.test(d.prop)) bad.push(`${where}: a computed (staggered) delay`);
      const times = [...item.matchAll(TIME)].map((m) => ms(m[0]));
      if (!times.length) continue;
      const isDelayProp = /-delay$/.test(d.prop);
      const dur = isDelayProp ? 0 : times[0];
      const delay = isDelayProp ? times[0] : (times[1] ?? 0);
      if (reduced) {
        if (dur > REDUCED_FADE_MS) bad.push(`${where}: ${dur}ms under reduced motion (> ${REDUCED_FADE_MS}ms)`);
        continue;
      }
      const mk = markerAt(lines, d.line);
      if (mk && !mk.known && mk.name !== "loading") bad.push(`${where}: unknown register entry "${mk.name}"`);
      const entry = mk?.known ? (mk.name as MotionName) : null;
      const budget = entry ? budgetOf(entry) : MAX_NON_SIGNATURE_MS;
      const total = withDelays(entry) ? dur + delay : dur;
      if (total > budget) bad.push(`${where}: ${total}ms > ${budget}ms${entry ? ` (${entry})` : " (unregistered: add a `motion: <name>` comment)"}`);
      if (!entry && delay > 400) bad.push(`${where}: a ${delay}ms delay`);
    }
  }
  return bad;
}

/** The register's CSS mirror: `--dur-*` definitions here are the register's own numbers (checked against it). */
const TOKEN_FILES = new Set(["src/styles/tokens.css", "src/styles/material.css"]);

/** Literal, non-zero durations and delays that do not come from the register (no `--dur-*` token, no marker). */
export function literalsInStylesheet(file: string, raw: string): string[] {
  const out: string[] = [];
  const lines = raw.split("\n");
  const { decls } = scanCss(raw);
  for (const d of decls) {
    if (d.atRules.some((a) => /^@keyframes/i.test(a))) continue;
    const token = /^--dur-/.test(d.prop);
    if (token && TOKEN_FILES.has(file)) continue;
    if (!token && !TIMING_PROPS.test(d.prop)) continue;
    if (/data-motion="?reduced/.test(d.selector) || d.atRules.some((a) => /prefers-reduced-motion/.test(a))) continue;
    if (/\binfinite\b/.test(d.value)) continue;
    if (markerAt(lines, d.line)) continue;
    for (const item of d.value.split(/,(?![^(]*\))/)) {
      const times = [...item.matchAll(TIME)].map((m) => ms(m[0])).filter((v) => v > 0);
      for (const t of times) out.push(`${file}:${d.line} ${d.selector} { ${d.prop}: ${d.value} }: ${t}ms`);
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────────────────── TS scan

const MOTION_KEYS = new Set(["ease", "easing", "fill", "iterations", "repeat", "times"]);
const MOTION_PROPS = new Set(["transition", "animate", "exit", "initial", "whileHover", "whileTap", "whileInView", "variants", "layoutTransition", "dragTransition"]);
const STRING_TIMING_KEYS = new Set(["transition", "animation", "transitionDuration", "animationDuration"]);

interface Finding {
  line: number;
  ms: number;
  what: string;
  reduced: boolean;
  delay?: number;
  stagger?: boolean;
  spring?: boolean;
  /** Written as a number in the source (not from the register). */
  literal?: boolean;
  /** For a literal delay (its `ms` is 0 so that it never counts against a duration budget). */
  literalMs?: number;
  /** Computed from literal numbers: the value is unknown to the scanner. */
  computed?: boolean;
  /** An error that needs no budget check (WAAPI offsets with an effect easing). */
  error?: string;
}

function lineOf(sf: ts.SourceFile, n: ts.Node) {
  return sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
}

function propName(p: ts.ObjectLiteralElementLike): string | null {
  if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) return null;
  const n = p.name;
  return ts.isIdentifier(n) || ts.isStringLiteral(n) ? n.text : null;
}

function numberOf(e: ts.Expression | undefined): number | null {
  if (!e) return null;
  if (ts.isNumericLiteral(e)) return Number(e.text.replace(/_/g, ""));
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(e.operand)) return -Number(e.operand.text);
  return null;
}

/** Register helpers whose arguments are names, not numbers. */
const REGISTER_CALLS = /^(motionMs|motionSeconds|motionOutMs|motionFor|reducedMs)$/;

/**
 * Numbers in a duration expression that do not come from the register: everything but fractions up to 1 (a part of a
 * register duration: `t * 0.4`), 2 (a factor) and 1000 (unit conversion), outside register helper calls.
 * `REGISTER.x.in / 1000`, `motionMs("x") / 2` and `t * 0.6` have none; `Math.min(3.2, 1.6 + n / 40)` has three.
 */
function looseNumbers(e: ts.Expression): number[] {
  const out: number[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && REGISTER_CALLS.test(n.expression.getText())) return;
    if (ts.isNumericLiteral(n)) {
      const v = Number(n.text.replace(/_/g, ""));
      if (!(v >= 0 && v <= 1) && v !== 2 && v !== 1000) out.push(v);
    }
    ts.forEachChild(n, visit);
  };
  visit(e);
  return out;
}

/** For `reduced ? a : b` (or `!reduced ? a : b`): which branch is the reduced-motion one; null for other conditions. */
function reducedCondition(p: ts.ConditionalExpression): "true" | "false" | null {
  const cond = p.condition.getText().replace(/\s+/g, "");
  const m = /^(!?)\(?[\w.]*reduc[\w]*(\(\))?\)?$/i.exec(cond);
  if (!m) return null;
  return m[1] === "!" ? "false" : "true";
}

/** True when `node` sits in the reduced-motion branch of a `reduced ? a : b` conditional. */
function inReducedBranch(node: ts.Node): boolean {
  for (let n: ts.Node = node; n.parent; n = n.parent) {
    const p = n.parent;
    if (ts.isConditionalExpression(p)) {
      const which = reducedCondition(p);
      if ((which === "true" && p.whenTrue === n) || (which === "false" && p.whenFalse === n)) return true;
    }
  }
  return false;
}

/** Inside a motion prop (transition={…}, animate={…}) or a motion / WAAPI animate() call; returns the unit. */
function motionContext(node: ts.Node): "s" | "ms" | null {
  for (let n: ts.Node = node; n.parent; n = n.parent) {
    const p = n.parent;
    if (ts.isJsxAttribute(p) && MOTION_PROPS.has(p.name.getText())) return "s";
    if (ts.isPropertyAssignment(p) && MOTION_PROPS.has(propName(p) ?? "")) return "s";
    if (ts.isCallExpression(p) && p.arguments.includes(n as ts.Expression)) {
      const c = p.expression;
      if (ts.isPropertyAccessExpression(c) && c.name.text === "animate") return "ms";
      if (ts.isIdentifier(c) && c.text === "animate") return "s";
      if (ts.isIdentifier(c) && c.text === "useSortable") return "ms";
    }
  }
  return null;
}

function analyzeTs(file: string, src: string): { found: Finding[]; lines: string[] } {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = src.split("\n");
  const found: Finding[] = [];
  const toMs = (v: number, unit: "s" | "ms" | null) => (unit === "ms" || (unit === null && v > 10) || v > 10 ? v : v * 1000);
  // `const EXIT_MS = 160` (any scope) — a literal duration behind a name, resolved when a duration uses the name.
  const numericConsts = new Map<string, { value: number; node: ts.Node }>();
  const collect = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const v = numberOf(n.initializer);
      if (v !== null) numericConsts.set(n.name.text, { value: v, node: n });
    }
    ts.forEachChild(n, collect);
  };
  collect(sf);
  /** The leaves of a duration / delay expression, through conditionals, with whether each is a reduced branch. */
  const leaves = (e: ts.Expression | undefined, reducedSide = false): [ts.Expression, boolean][] => {
    if (!e) return [];
    let x: ts.Expression = e;
    while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x)) x = x.expression;
    if (ts.isConditionalExpression(x)) {
      const which = reducedCondition(x);
      return [...leaves(x.whenTrue, reducedSide || which === "true"), ...leaves(x.whenFalse, reducedSide || which === "false")];
    }
    return [[x, reducedSide]];
  };
  /** A non-literal duration / delay: literal numbers inside it, or names of literal constants in this file. */
  const derived = (e: ts.Expression, unit: "s" | "ms" | null, what: string, isReduced: boolean): Finding[] => {
    const out: Finding[] = [];
    if (looseNumbers(e).length) {
      out.push({ line: lineOf(sf, e), ms: 0, what: `${what} ${e.getText().replace(/\s+/g, " ").slice(0, 60)}`, reduced: isReduced, computed: true });
      return out;
    }
    const seen = new Set<string>();
    const walk = (n: ts.Node) => {
      if (ts.isIdentifier(n) && numericConsts.has(n.text) && !seen.has(n.text)) {
        seen.add(n.text);
        const c = numericConsts.get(n.text)!;
        const scaled = /\/\s*1000\b/.test(e.getText()) ? c.value : toMs(c.value, unit);
        if (c.value > 0) out.push({ line: lineOf(sf, c.node), ms: what === "delay" ? 0 : scaled, literalMs: scaled, what: `${what} ${n.text} = ${c.value}`, reduced: isReduced, literal: true });
      }
      ts.forEachChild(n, walk);
    };
    walk(e);
    return out;
  };

  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const props = new Map<string, ts.Expression>();
      for (const p of node.properties) {
        const name = propName(p);
        if (name && ts.isPropertyAssignment(p)) props.set(name, p.initializer);
      }
      const ctx = motionContext(node);
      const isMotion = ctx !== null || [...props.keys()].some((k) => MOTION_KEYS.has(k)) || props.get("type")?.getText() === '"tween"';
      if (isMotion) {
        const reduced = inReducedBranch(node);
        const durExpr = props.get("duration");
        const delayExpr = props.get("delay");
        const delay = numberOf(delayExpr) ?? numberOf(delayExpr && ts.isConditionalExpression(delayExpr) ? delayExpr.whenFalse : undefined);
        // A stagger multiplies a position (`i * 0.05`, `index * 40`); `t * 0.4` is a part of one duration.
        const staggered = !!delayExpr && (ts.isBinaryExpression(delayExpr) || ts.isCallExpression(delayExpr)) && /\*/.test(delayExpr.getText()) && /\b(i|j|k|n|idx|index|order|row|col|pos|position|count|rank)\b/.test(delayExpr.getText());
        // `duration: reduced ? 140 : 520` — both branches, the reduced one against the reduced limit; other
        // conditionals (`instant ? 0 : 120`) check both branches too.
        for (const [e, isReduced] of leaves(durExpr)) {
          const dur = numberOf(e);
          if (dur !== null) {
            if (dur > 0) found.push({ line: lineOf(sf, e), ms: toMs(dur, ctx), what: "duration", reduced: reduced || isReduced, delay: delay !== null ? toMs(delay, ctx) : 0, literal: true });
          } else found.push(...derived(e, ctx, "duration", reduced || isReduced));
        }
        if (!staggered)
          for (const [e, isReduced] of leaves(delayExpr)) {
            const d = numberOf(e);
            if (d !== null) {
              if (d > 0) found.push({ line: lineOf(sf, e), ms: 0, literalMs: toMs(d, ctx), what: "delay", reduced: reduced || isReduced, literal: true });
            } else found.push(...derived(e, ctx, "delay", reduced || isReduced));
          }
        if (staggered && delayExpr) found.push({ line: lineOf(sf, delayExpr), ms: 0, what: "computed delay", reduced, stagger: true });
        const st = numberOf(props.get("staggerChildren"));
        if (st !== null && st > 0) found.push({ line: lineOf(sf, props.get("staggerChildren")!), ms: 0, what: "staggerChildren", reduced, stagger: true });
        const t = props.get("type");
        if (t && /^["']spring["']$/.test(t.getText())) found.push({ line: lineOf(sf, t), ms: 0, what: 'type: "spring"', reduced, spring: true });
      }
      // Hand-rolled spring constants (canvas animations): { k: 420, c: 34, ms: 460 } or { stiffness, damping }.
      const springLike = (numberOf(props.get("k")) !== null && numberOf(props.get("c")) !== null) || (props.has("stiffness") && props.has("damping"));
      if (springLike && !isMotion) {
        found.push({ line: lineOf(sf, node), ms: 0, what: "spring constants", reduced: false, spring: true });
        const msv = numberOf(props.get("ms"));
        if (msv !== null) found.push({ line: lineOf(sf, props.get("ms")!), ms: msv, what: "spring duration (ms)", reduced: false, literal: true });
        const st = numberOf(props.get("stagger"));
        if (st !== null && st > 0) found.push({ line: lineOf(sf, props.get("stagger")!), ms: 0, what: "stagger", reduced: false, stagger: true });
      }
      // Inline CSS strings: style={{ transition: "transform 300ms …" }}.
      for (const [k, v] of props) {
        if (!STRING_TIMING_KEYS.has(k)) continue;
        if (!(ts.isStringLiteral(v) || ts.isNoSubstitutionTemplateLiteral(v))) continue;
        for (const item of v.text.split(/,(?![^(]*\))/)) {
          const times = [...item.matchAll(TIME)].map((m) => ms(m[0]));
          if (times.length && times[0] > 0) found.push({ line: lineOf(sf, v), ms: times[0], what: `${k}: "${v.text}"`, reduced: inReducedBranch(v), delay: times[1] ?? 0, literal: true });
        }
      }
    }
    // setTimeout that sequences an animation: setTimeout(() => el.classList / style / setAttribute …, n).
    if (ts.isCallExpression(node) && /(^|\.)setTimeout$/.test(node.expression.getText()) && node.arguments.length >= 2) {
      const n = numberOf(node.arguments[1]);
      const body = node.arguments[0].getText();
      if (n !== null && n > 0 && n <= 1000 && /classList|\.style\.|setAttribute\(|removeAttribute\(|\.animate\(|data-anim|\bsetAnim\(/.test(body)) found.push({ line: lineOf(sf, node), ms: n, what: "setTimeout sequencing an animation", reduced: false, literal: true });
    }
    // WAAPI: keyframes with offsets and an effect-level easing. The effect easing applies to the whole iteration, so the
    // offsets land in eased-progress space (Celebrate's 180ms fade-out took ~500ms). Use easing "linear" on the effect
    // and an `easing` per keyframe.
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "animate" && node.arguments.length >= 2) {
      const [frames, opts] = node.arguments;
      const hasOffset = ts.isArrayLiteralExpression(frames) && frames.elements.some((el) => ts.isObjectLiteralExpression(el) && el.properties.some((p) => propName(p) === "offset"));
      if (hasOffset && ts.isObjectLiteralExpression(opts)) {
        const easing = opts.properties.find((p) => propName(p) === "easing");
        const value = easing && ts.isPropertyAssignment(easing) ? easing.initializer.getText() : null;
        if (value && !/^["'`]linear["'`]$/.test(value)) found.push({ line: lineOf(sf, node), ms: 0, what: "WAAPI keyframe offsets", reduced: false, error: `effect easing ${value} moves the keyframe offsets: use easing "linear" and per-keyframe easing` });
      }
    }
    // Helper tweens in the motion folder: t(0.12, ease.out), tw(0.2).
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && (node.expression.text === "t" || node.expression.text === "tw") && /src\/ui\/motion\//.test(file)) {
      const n = numberOf(node.arguments[0]);
      if (n !== null && n > 0) found.push({ line: lineOf(sf, node), ms: n * 1000, what: `${node.expression.text}(${n})`, reduced: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  return { found, lines };
}

/** Errors in a TS / TSX file (see the header). */
export function scanTs(file: string, src: string): string[] {
  const { found, lines } = analyzeTs(file, src);
  const bad: string[] = [];
  for (const f of found) {
    const mk = markerAt(lines, f.line);
    const where = `${file}:${f.line} ${f.what}`;
    if (f.error) {
      bad.push(`${where}: ${f.error}`);
      continue;
    }
    if (mk && !mk.known) {
      bad.push(`${where}: unknown register entry "${mk.name}"`);
      continue;
    }
    const entry = mk?.known ? (mk.name as MotionName) : null;
    const c3 = withDelays(entry);
    if (f.spring && !c3) bad.push(`${where}: springs overshoot (use a tween)`);
    if (f.stagger && !c3) bad.push(`${where}: staggered arrival`);
    if (f.spring || f.stagger) continue;
    if (f.computed) {
      if (!entry) bad.push(`${where}: computed from literal numbers (unknown to the scanner): name its register entry with a \`motion: <name>\` comment`);
      continue;
    }
    if (f.reduced) {
      if (f.ms > REDUCED_FADE_MS) bad.push(`${where}: ${f.ms}ms under reduced motion (> ${REDUCED_FADE_MS}ms)`);
      continue;
    }
    const budget = entry ? budgetOf(entry) : MAX_NON_SIGNATURE_MS;
    const total = c3 ? f.ms + (f.delay ?? 0) : f.ms;
    if (total > budget) bad.push(`${where}: ${Math.round(total)}ms > ${budget}ms${entry ? ` (${entry})` : " (unregistered: add a `motion: <name>` comment)"}`);
  }
  return bad;
}

/** Literal durations and delays in a TS / TSX file that do not come from the register (no marker, no register API). */
export function literalsInTs(file: string, src: string): string[] {
  const { found, lines } = analyzeTs(file, src);
  return found
    .filter((f) => f.literal && !f.reduced && !markerAt(lines, f.line))
    .map((f) => `${file}:${f.line} ${f.what}: ${Math.round(f.literalMs ?? f.ms)}ms`);
}

/**
 * Hover fades in over --dur-hover (100ms) and out over --dur-hover-out (120ms) (brief §4; CRT-06). The base rule names
 * the out duration, so every `:hover` rule that changes an element whose base rule transitions with --dur-hover-out
 * must set the in duration itself (`transition-duration: var(--dur-hover)`), or name another one on purpose (a reveal
 * that is instant, `0ms`). Matches `.x:hover` over `.x`, and `.parent:hover .x` over `.x`, across all stylesheets.
 * Returns "file:line selector (base file:line)" for each rule that would fade in over the out duration.
 */
export function hoverInFindings(sheets: { file: string; raw: string }[]): string[] {
  interface Rule {
    file: string;
    line: number;
    sels: string[];
    body: string;
  }
  const rules: Rule[] = [];
  for (const { file, raw } of sheets) {
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
    const re = /([^{}]*)\{([^{}]*)\}/g;
    for (let m = re.exec(src); m; m = re.exec(src)) {
      const sel = m[1].trim();
      if (!sel || sel.startsWith("@")) continue;
      const line = src.slice(0, m.index + m[0].indexOf(sel)).split("\n").length;
      rules.push({ file, line, sels: sel.split(/,(?![^(]*\))/).map((s) => s.replace(/\s+/g, " ").trim()), body: m[2] });
    }
  }
  const base = new Map<string, Rule>();
  for (const r of rules) if (/transition[^;]*var\(--dur-hover-out\)/.test(r.body)) for (const s of r.sels) base.set(s, r);
  const setsOwn = (s: string) => rules.some((r) => r.sels.includes(s) && /transition(-duration)?\s*:/.test(r.body));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of rules)
    for (const s of r.sels) {
      if (!s.includes(":hover") || seen.has(s)) continue;
      seen.add(s);
      const whole = s.replace(/:hover/g, "").trim();
      const last = s.split(/\s*[ >+~]\s*(?![^(]*\))/).pop() ?? s;
      const b = base.get(whole) ?? (!last.includes(":hover") ? base.get(last) : undefined);
      if (b && !setsOwn(s)) out.push(`${r.file}:${r.line} ${s} (base ${b.file}:${b.line})`);
    }
  return out;
}
