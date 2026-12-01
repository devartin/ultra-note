/// <reference types="node" />
/**
 * The motion scanners behind register.test.ts (MOT-10): every stylesheet and every TS/TSX file in src/ is checked for
 * animation / transition durations, motion transitions, WAAPI calls, springs, staggers, inline CSS timings and
 * setTimeout-sequenced animation. A duration over the small tier (240ms) needs a `motion: <registerName>` comment on its
 * line or up to two lines above, and must then fit that entry (C3: delays included). Under reduced motion (selectors
 * with [data-motion="reduced"], `reduced ? … : …` branches) the limit is 80ms.
 */
import ts from "typescript";
import { scanCss } from "../../../test/guards/css";
import { CLASSES, MAX_NON_SIGNATURE_MS, REDUCED_FADE_MS, REGISTER, type MotionName } from "../register";

export const ms = (v: string) => (v.endsWith("ms") ? parseFloat(v) : parseFloat(v) * 1000);
const TIME = /(?<![\w.-])(-?\d*\.?\d+)(ms|s)\b/g;
const isName = (n: string): n is MotionName => n in REGISTER;

/** The register entry named by a `motion: <name>` marker on `line` or up to two lines above it. */
function markerAt(lines: string[], line: number): { name: string; known: boolean } | null {
  for (let l = line; l >= Math.max(1, line - 2); l--) {
    const m = /motion:\s*([A-Za-z][\w-]*)/.exec(lines[l - 1] ?? "");
    if (m) return { name: m[1], known: isName(m[1]) };
  }
  return null;
}

/** Longest duration the entry allows (C3: entrance or exit, delays included). */
const budgetOf = (name: MotionName) => Math.max(REGISTER[name].in, REGISTER[name].out);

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
      const total = entry && REGISTER[entry].cls === "C3" ? dur + delay : dur;
      if (total > budget) bad.push(`${where}: ${total}ms > ${budget}ms${entry ? ` (${entry})` : " (unregistered: add a `motion: <name>` comment)"}`);
      if (!entry && delay > 400) bad.push(`${where}: a ${delay}ms delay`);
    }
  }
  return bad;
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

export function scanTs(file: string, src: string): string[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = src.split("\n");
  const found: Finding[] = [];
  const toMs = (v: number, unit: "s" | "ms" | null) => (unit === "ms" || (unit === null && v > 10) || v > 10 ? v : v * 1000);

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
        // `duration: reduced ? 140 : 520` — both branches, the reduced one against the reduced limit.
        const branches: [ts.Expression, boolean][] =
          durExpr && ts.isConditionalExpression(durExpr) && reducedCondition(durExpr) !== null
            ? [
                [durExpr.whenTrue, reducedCondition(durExpr) === "true"],
                [durExpr.whenFalse, reducedCondition(durExpr) === "false"],
              ]
            : durExpr
              ? [[durExpr, false]]
              : [];
        for (const [e, isReduced] of branches) {
          const dur = numberOf(e);
          if (dur !== null && dur > 0) found.push({ line: lineOf(sf, e), ms: toMs(dur, ctx), what: "duration", reduced: reduced || isReduced, delay: delay !== null ? toMs(delay, ctx) : 0 });
        }
        if (delayExpr && ts.isBinaryExpression(delayExpr) && delayExpr.getText().includes("*")) found.push({ line: lineOf(sf, delayExpr), ms: 0, what: "computed delay", reduced, stagger: true });
        if (delayExpr && ts.isCallExpression(delayExpr) && /\*/.test(delayExpr.getText())) found.push({ line: lineOf(sf, delayExpr), ms: 0, what: "computed delay", reduced, stagger: true });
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
        if (msv !== null) found.push({ line: lineOf(sf, props.get("ms")!), ms: msv, what: "spring duration (ms)", reduced: false });
        const st = numberOf(props.get("stagger"));
        if (st !== null && st > 0) found.push({ line: lineOf(sf, props.get("stagger")!), ms: 0, what: "stagger", reduced: false, stagger: true });
      }
      // Inline CSS strings: style={{ transition: "transform 300ms …" }}.
      for (const [k, v] of props) {
        if (!STRING_TIMING_KEYS.has(k)) continue;
        if (!(ts.isStringLiteral(v) || ts.isNoSubstitutionTemplateLiteral(v))) continue;
        for (const item of v.text.split(/,(?![^(]*\))/)) {
          const times = [...item.matchAll(TIME)].map((m) => ms(m[0]));
          if (times.length && times[0] > 0) found.push({ line: lineOf(sf, v), ms: times[0], what: `${k}: "${v.text}"`, reduced: inReducedBranch(v), delay: times[1] ?? 0 });
        }
      }
    }
    // setTimeout that sequences an animation: setTimeout(() => el.classList / style / setAttribute …, n).
    if (ts.isCallExpression(node) && /(^|\.)setTimeout$/.test(node.expression.getText()) && node.arguments.length >= 2) {
      const n = numberOf(node.arguments[1]);
      const body = node.arguments[0].getText();
      if (n !== null && n > 0 && n <= 1000 && /classList|\.style\.|setAttribute\(|removeAttribute\(|\.animate\(|data-anim|\bsetAnim\(/.test(body)) found.push({ line: lineOf(sf, node), ms: n, what: "setTimeout sequencing an animation", reduced: false });
    }
    // Helper tweens in the motion folder: t(0.12, ease.out), tw(0.2).
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && (node.expression.text === "t" || node.expression.text === "tw") && /src\/ui\/motion\//.test(file)) {
      const n = numberOf(node.arguments[0]);
      if (n !== null && n > 0) found.push({ line: lineOf(sf, node), ms: n * 1000, what: `${node.expression.text}(${n})`, reduced: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  const bad: string[] = [];
  for (const f of found) {
    const mk = markerAt(lines, f.line);
    const where = `${file}:${f.line} ${f.what}`;
    if (mk && !mk.known) {
      bad.push(`${where}: unknown register entry "${mk.name}"`);
      continue;
    }
    const entry = mk?.known ? (mk.name as MotionName) : null;
    const c3 = !!entry && REGISTER[entry].cls === "C3";
    if (f.spring && !c3) bad.push(`${where}: springs overshoot (use a tween)`);
    if (f.stagger && !c3) bad.push(`${where}: staggered arrival`);
    if (f.spring || f.stagger) continue;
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

