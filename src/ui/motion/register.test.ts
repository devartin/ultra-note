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
import { describe, expect, test } from "vitest";
import { cssFiles, read, tsFiles } from "../../test/guards/files";
import { chordOf, eventChord, specChord } from "./keycaps";
import { ms, scanStylesheet, scanTs } from "./__tests__/motionScan";
import { CLASSES, motionSeconds, PRESS_SCALE, REDUCED_FADE_MS, REGISTER, SIGNATURE_MOMENTS, type MotionName } from "./register";
import { RollingNumber } from "./RollingNumber";
import { duration, spring } from "./tokens";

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

describe("every duration in src/ is registered and inside its budget", () => {
  test("stylesheets (every src/**/*.css)", () => {
    const bad = cssFiles().flatMap((f) => scanStylesheet(f, read(f)));
    expect(bad).toEqual([]);
  });

  test("TS / TSX: motion transitions, WAAPI, springs, staggers, inline CSS, setTimeout-sequenced animation", () => {
    const bad = tsFiles().flatMap((f) => scanTs(f, read(f)));
    // Known findings in another lane's file, tracked as a cross-lane request. A ratchet: an entry that no longer occurs
    // must be removed from this list, and nothing new may join it. (Wave 3c CRT-02 fixed the spreadsheet canvas: no
    // selection glide, a 200ms ease-out roll with no stagger; the list is empty.)
    const PENDING: string[] = [];
    const key = (b: string) => {
      const m = /^(\S+):\d+ ([^:]+):/.exec(b);
      return m ? `${m[1]}: ${m[2]}` : b;
    };
    const pendingNow = [...new Set(bad.map(key).filter((k) => PENDING.includes(k)))].sort();
    expect(bad.filter((b) => !PENDING.includes(key(b)))).toEqual([]);
    expect(pendingNow, "a pending entry was fixed: remove it from PENDING").toEqual([...PENDING].sort());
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

