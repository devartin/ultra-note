/// <reference types="node" />
/**
 * Motion register lint (1.0 brief §4; MOT-10). Every registered animation sits inside its tier, only the three
 * signature moments are C3, the brief's numbers are the register's numbers, reduced motion is ≤ 80ms everywhere, CSS
 * and TS tokens agree, and — the part that keeps the app honest — every stylesheet and every TS/TSX file in src/ is
 * scanned for animation and transition durations, motion transitions, WAAPI calls, springs, staggers and
 * setTimeout-sequenced animation. A duration over the small tier (240ms) needs a `motion: <registerName>` comment on
 * or just above it, and then must fit that entry. Numbers never roll on arrival, and Kbd chips only answer full chords.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, test } from "vitest";
import { scanCss } from "../../test/guards/css";
import { cssFiles, read, tsFiles } from "../../test/guards/files";
import { chordOf, eventChord, specChord } from "./keycaps";
import { CLASSES, MAX_NON_SIGNATURE_MS, motionSeconds, PRESS_SCALE, REDUCED_FADE_MS, REGISTER, SIGNATURE_MOMENTS, type MotionName } from "./register";
import { RollingNumber } from "./RollingNumber";
import { duration, spring } from "./tokens";

const ms = (v: string) => (v.endsWith("ms") ? parseFloat(v) : parseFloat(v) * 1000);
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

describe("motion register", () => {
  test("every entry is inside its tier", () => {
    const over = Object.entries(REGISTER).filter(([, e]) => e.in > CLASSES[e.cls].maxIn || e.out > CLASSES[e.cls].maxOut);
    expect(over.map(([k]) => k)).toEqual([]);
  });

  test("exactly three signature moments", () => {
    const c3 = Object.entries(REGISTER)
      .filter(([, e]) => e.cls === "C3")
      .map(([k]) => k)
      .sort();
    expect(c3).toEqual([...SIGNATURE_MOMENTS].sort());
  });

  test("the brief's §4 numbers are the register's numbers", () => {
    const want: [MotionName, "in" | "out", number][] = [
      ["hover", "in", 100],
      ["keyPress", "in", 60],
      ["disclosureCaret", "in", 120],
      ["sectionExpand", "in", 160],
      ["sectionExpand", "out", 160],
      ["checkboxTick", "in", 160],
      ["strikeThrough", "in", 160],
      ["rowInsert", "in", 160],
      ["rowRemove", "out", 160],
      ["menuOpen", "in", 120],
      ["tooltip", "in", 120],
      ["tabUnderline", "in", 140],
      ["sidebarToggle", "in", 200],
      ["sidebarToggle", "out", 200],
      ["dialog", "in", 180],
      ["palette", "in", 180],
      ["toast", "in", 200],
      ["routeChange", "in", 120],
      ["skeletonSwap", "in", 120],
      ["pageMorph", "in", 200],
      ["numberRoll", "in", 200],
    ];
    const wrong = want.filter(([n, k, v]) => REGISTER[n][k] !== v).map(([n, k, v]) => `${n}.${k} is ${REGISTER[n][k]}, brief says ${v}`);
    expect(wrong).toEqual([]);
    expect(PRESS_SCALE).toBe(0.98);
    for (const n of ["typing", "rowSelect", "tabSwitch", "keyboardOverlay", "themeSwitch"] as const) expect(REGISTER[n].in, n).toBe(0);
  });

  test("reduced motion: every entry, signatures included, is instant or ≤ 80ms", () => {
    const over = (Object.keys(REGISTER) as MotionName[]).filter((n) => motionSeconds(n, true) * 1000 > REDUCED_FADE_MS);
    expect(over).toEqual([]);
    expect(REDUCED_FADE_MS).toBeLessThanOrEqual(80);
  });

  test("no curve in the JS table overshoots (all ease-out tweens)", () => {
    for (const [name, t] of Object.entries(spring)) {
      expect(t.type, name).toBe("tween");
      expect(t.duration, name).toBeLessThanOrEqual(0.25);
    }
  });

  test("CSS tokens mirror the TS tokens and the register", () => {
    const material = read("src/styles/material.css");
    const tokens = read("src/styles/tokens.css");
    const cssMs = (src: string, name: string) => {
      const m = new RegExp(`--${name}\\s*:\\s*(\\d*\\.?\\d+)(ms|s)\\b`).exec(src);
      return m ? ms(m[1] + m[2]) : NaN;
    };
    const drift: string[] = [];
    for (const name of ["release", "thumb", "pop", "glide", "settle", "morph", "roll"] as const) {
      const c = cssMs(material, `dur-${name}`);
      if (Math.round(spring[name].duration * 1000) !== c) drift.push(`--dur-${name} ${c}ms vs spring.${name} ${spring[name].duration}s`);
    }
    const pairs: [string, number][] = [
      ["dur-hover", REGISTER.hover.in],
      ["dur-hover-out", REGISTER.hover.out],
      ["dur-menu", REGISTER.menuOpen.in],
      ["dur-tab", REGISTER.tabUnderline.in],
      ["dur-caret", REGISTER.disclosureCaret.in],
      ["dur-expand", REGISTER.sectionExpand.in],
      ["dur-tick", REGISTER.checkboxTick.in],
      ["dur-strike", REGISTER.strikeThrough.in],
      ["dur-row", REGISTER.rowInsert.in],
      ["dur-route", REGISTER.routeChange.in],
      ["dur-skeleton", REGISTER.skeletonSwap.in],
      ["dur-dialog", REGISTER.dialog.in],
      ["dur-toast", REGISTER.toast.in],
      ["dur-sidebar", REGISTER.sidebarToggle.in],
      ["dur-reduced", REDUCED_FADE_MS],
      ["dur-press", REGISTER.keyPress.in],
      ["dur-hover", duration.hover * 1000],
    ];
    for (const [name, v] of pairs) if (cssMs(tokens, name) !== v) drift.push(`--${name} ${cssMs(tokens, name)}ms vs ${v}ms`);
    const press = /--press-scale\s*:\s*(\d*\.?\d+)/.exec(tokens);
    if (!press || Number(press[1]) !== PRESS_SCALE) drift.push(`--press-scale ${press?.[1]} vs ${PRESS_SCALE}`);
    expect(drift).toEqual([]);
  });

  test("RollingNumber: the final value is plain DOM text on the first render (no count-up, no overlay)", () => {
    const html = renderToStaticMarkup(createElement(RollingNumber, { value: 1201, format: (n: number) => n.toLocaleString("en-US"), countUp: true }));
    expect(html).toContain('<span class="emp-roll-value">1,201</span>');
    expect(html).not.toContain("emp-roll-overlay");
    expect(html).not.toContain("aria-hidden");
  });
});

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
      if (/\bcalc\([^)]*\*/.test(item) && /delay|animation/.test(d.prop)) bad.push(`${where}: a computed (staggered) delay`);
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

/** True when `node` sits in the reduced-motion branch of a `reduced ? a : b` conditional. */
function inReducedBranch(node: ts.Node): boolean {
  for (let n: ts.Node = node; n.parent; n = n.parent) {
    const p = n.parent;
    if (ts.isConditionalExpression(p)) {
      const cond = p.condition.getText().replace(/\s+/g, "");
      const m = /^(!?)\(?[\w.]*reduc/i.exec(cond);
      if (m && !/&&|\|\|/.test(cond)) {
        const negated = m[1] === "!";
        if ((p.whenTrue === n && !negated) || (p.whenFalse === n && negated)) return true;
      }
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
        const dur = numberOf(props.get("duration"));
        const delayExpr = props.get("delay");
        const delay = numberOf(delayExpr);
        if (dur !== null && dur > 0) found.push({ line: lineOf(sf, props.get("duration")!), ms: toMs(dur, ctx), what: "duration", reduced, delay: delay !== null ? toMs(delay, ctx) : 0 });
        if (delayExpr && ts.isBinaryExpression(delayExpr) && delayExpr.getText().includes("*")) found.push({ line: lineOf(sf, delayExpr), ms: 0, what: "computed delay", reduced, stagger: true });
        if (delayExpr && ts.isCallExpression(delayExpr) && /\*/.test(delayExpr.getText())) found.push({ line: lineOf(sf, delayExpr), ms: 0, what: "computed delay", reduced, stagger: true });
        const st = numberOf(props.get("staggerChildren"));
        if (st !== null && st > 0) found.push({ line: lineOf(sf, props.get("staggerChildren")!), ms: 0, what: "staggerChildren", reduced, stagger: true });
        const t = props.get("type");
        if (t && /^["']spring["']$/.test(t.getText())) found.push({ line: lineOf(sf, t), ms: 0, what: 'type: "spring"', reduced, spring: true });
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
      if (n !== null && n > 0 && n <= 1000 && /classList|\.style\.|setAttribute\(|removeAttribute\(|\.animate\(|data-anim|setAnim/.test(body)) found.push({ line: lineOf(sf, node), ms: n, what: "setTimeout sequencing an animation", reduced: false });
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

describe("every duration in src/ is registered and inside its budget", () => {
  test("stylesheets (every src/**/*.css)", () => {
    const bad = cssFiles().flatMap((f) => scanStylesheet(f, read(f)));
    expect(bad).toEqual([]);
  });

  test("TS / TSX: motion transitions, WAAPI, springs, staggers, inline CSS, setTimeout-sequenced animation", () => {
    const bad = tsFiles().flatMap((f) => scanTs(f, read(f)));
    expect(bad).toEqual([]);
  });

  test("the scanners catch what they should (self-check)", () => {
    const css = scanStylesheet(
      "x.css",
      [
        ".a { transition: opacity 300ms ease; }",
        ".b { animation: spin 1s linear infinite; }",
        ".c { animation: x 480ms both; animation-delay: calc(var(--k) * 60ms); }",
        '/* motion: vaultUnlock */\n.d { animation: y 500ms both; }',
        ':root[data-motion="reduced"] .e { transition: opacity 140ms; }',
        ".f { transition: opacity 120ms, transform 200ms; }",
      ].join("\n"),
    );
    expect(css.length).toBe(5);
    const tsBad = scanTs(
      "x.tsx",
      [
        "const a = <m.div animate={{ opacity: 1 }} transition={{ duration: 0.42 }} />;",
        'const b = <m.div transition={{ type: "spring", stiffness: 400 }} />;',
        "el.animate([{ opacity: 0 }], { duration: 900 });",
        "const c = { transition: reduced ? { duration: 0.15 } : { duration: 0.2 } };",
        "const d = { show: { transition: { staggerChildren: 0.05 } } };",
        "// motion: vaultUnlock\nconst e = { exit: { opacity: 0, transition: { duration: 0.3, delay: 0.2 } } };",
        "setTimeout(() => el.classList.remove('x'), 700);",
        "notify.info('x', { duration: 8000 });",
        'const s = <div style={{ transition: "transform 420ms ease" }} />;',
      ].join("\n"),
    );
    expect(tsBad.length).toBe(7);
  });
});

describe("Kbd chips answer full chords only", () => {
  const ev = (key: string, code: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) =>
    ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

  test("a bare letter never matches a modified hint", () => {
    expect(eventChord(ev("k", "KeyK"))).toBe("k");
    expect(eventChord(ev("k", "KeyK"))).not.toBe(specChord("mod+k"));
  });

  test("the full chord matches (Ctrl on Linux / Windows is mod)", () => {
    expect(eventChord(ev("k", "KeyK", { ctrlKey: true }))).toBe(specChord("mod+k"));
    expect(eventChord(ev("L", "KeyL", { ctrlKey: true, shiftKey: true }))).toBe(specChord("mod+shift+l"));
  });

  test("modifier-only presses and symbol shifts", () => {
    expect(eventChord(ev("Shift", "ShiftLeft", { shiftKey: true }))).toBeNull();
    expect(eventChord(ev("?", "Slash", { shiftKey: true }))).toBe(chordOf(["?"]));
    expect(specChord("esc")).toBe("esc");
  });
});

