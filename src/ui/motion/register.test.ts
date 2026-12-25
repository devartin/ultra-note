/// <reference types="node" />
/**
 * Motion register lint (1.0 brief §4; MOT-10). Every registered animation sits inside its tier, only the four
 * signature moments (ALMANAC §8) are C3, the brief's numbers are the register's numbers, reduced motion is ≤ 80ms everywhere, CSS
 * and TS tokens agree, and — the part that keeps the app honest — every stylesheet and every TS/TSX file in src/ is
 * scanned for animation and transition durations, motion transitions, WAAPI calls, springs, staggers and
 * setTimeout-sequenced animation. A duration over the small tier (240ms) needs a `motion: <registerName>` comment on
 * or just above it, and then must fit that entry. Numbers never roll on arrival, and Kbd chips only answer full chords.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { cssFiles, read as readFile, tsFiles } from "../../test/guards/files";
import { chordOf, eventChord, specChord } from "./keycaps";
import { hoverInFindings, literalsInStylesheet, literalsInTs, ms, scanStylesheet, scanTs } from "./__tests__/motionScan";
import { ratchet } from "../../test/guards/ratchet";
import { CELEBRATE_TOTAL_MS, celebrateTimeline } from "./Celebrate";
import { CLASSES, motionSeconds, PRESS_SCALE, REDUCED_FADE_MS, REGISTER, SIGNATURE_MOMENTS, type MotionName } from "./register";
import { RollingNumber } from "./RollingNumber";
import { duration, spring } from "./tokens";

// The scans below go over every src/ file several times: each file is read once (r1-shell-r4#3).
const sources = new Map<string, string>();
const read = (rel: string): string => {
  let text = sources.get(rel);
  if (text === undefined) sources.set(rel, (text = readFile(rel)));
  return text;
};

describe("motion register", () => {
  test("every entry is inside its tier (no longer than its ceiling, no shorter than its floor)", () => {
    const over = Object.entries(REGISTER).filter(([, e]) => e.in > CLASSES[e.cls].maxIn || e.out > CLASSES[e.cls].maxOut);
    expect(over.map(([k]) => k)).toEqual([]);
    const under = Object.entries(REGISTER).filter(([, e]) => e.in > 0 && e.in < CLASSES[e.cls].minIn);
    expect(under.map(([k, e]) => `${k}.in ${e.in}ms < ${e.cls} floor ${CLASSES[e.cls].minIn}ms`)).toEqual([]);
  });

  test("exactly four signature moments: unlock, app build, reconcile and the day catching up (ALMANAC §8)", () => {
    expect([...SIGNATURE_MOMENTS].sort()).toEqual(["dayCatchUp", "lifeAppBuild", "reconcileSuccess", "vaultUnlock"]);
    const c3 = Object.entries(REGISTER)
      .filter(([, e]) => e.cls === "C3")
      .map(([k]) => k)
      .sort();
    expect(c3).toEqual([...SIGNATURE_MOMENTS].sort());
  });

  test("LOOK.md §7 and the brief's §4 numbers are the register's numbers", () => {
    const want: [MotionName, "in" | "out", number][] = [
      // LOOK.md §7: hover appears at once and leaves in 160ms; press 90ms; menus and palette 140ms; the mark 150ms
      ["hover", "in", 0],
      ["hover", "out", 160],
      ["keyPress", "in", 90],
      ["disclosureCaret", "in", 120],
      ["sectionExpand", "in", 160],
      ["sectionExpand", "out", 160],
      ["checkboxTick", "in", 150],
      ["strikeThrough", "in", 160],
      ["rowInsert", "in", 160],
      ["rowRemove", "out", 160],
      ["menuOpen", "in", 140],
      ["tooltip", "in", 140],
      ["sidebarToggle", "in", 200],
      ["sidebarToggle", "out", 200],
      ["dialog", "in", 140],
      ["palette", "in", 140],
      ["toast", "in", 200],
      ["routeChange", "in", 120],
      ["skeletonSwap", "in", 120],
      ["pageMorph", "in", 200],
      ["numberRoll", "in", 200],
      // ALMANAC §8
      ["dayStroke", "in", 160],
      ["tileFill", "in", 240],
      ["dayCatchUp", "in", 600],
    ];
    const wrong = want.filter(([n, k, v]) => REGISTER[n][k] !== v).map(([n, k, v]) => `${n}.${k} is ${REGISTER[n][k]}, brief says ${v}`);
    expect(wrong).toEqual([]);
    expect(PRESS_SCALE).toBe(0.985);
    for (const n of ["typing", "rowSelect", "tabSwitch", "segmented", "hover", "keyboardOverlay", "themeSwitch"] as const) expect(REGISTER[n].in, n).toBe(0);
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
      ["dur-tab", REGISTER.switchThumb.in],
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

  test("hover appears over --dur-hover (0ms): every :hover rule over a --dur-hover-out base sets its own in duration", () => {
    expect(hoverInFindings(cssFiles().map((file) => ({ file, raw: read(file) })))).toEqual([]);
    // Self-check: a hover over an out-duration base is caught, directly and as a descendant reveal; one that sets the in
    // duration (or an instant reveal) is not.
    const sheet = [
      ".a { transition: background var(--dur-hover-out) var(--ease-out); }",
      ".a:hover { background: red; }",
      ".b { opacity: 0; transition: opacity var(--dur-hover-out) var(--ease-out); }",
      ".row:hover .b { opacity: 1; }",
      ".c { transition: color var(--dur-hover-out) var(--ease-out); }",
      ".c:hover { color: red; transition-duration: var(--dur-hover); }",
      ".d { opacity: 0; transition: opacity var(--dur-hover-out) var(--ease-out); }",
      ".row:hover .d { opacity: 1; transition-duration: 0ms; }",
    ].join("\n");
    expect(hoverInFindings([{ file: "x.css", raw: sheet }]).map((x) => x.replace(/^\S+ /, "").replace(/ \(base .*$/, ""))).toEqual([".a:hover", ".row:hover .b"]);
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
    // Scanning every TS / TSX file can pass 5 s on a loaded machine (r1-shell-r4#3).
  }, 30_000);

  test("every literal duration comes from the register (ratchet: new code adds none, the baseline only goes down)", () => {
    // A literal is a number of ms / s in a transition, animation, motion transition, WAAPI call, inline style or a
    // setTimeout that sequences an animation, with no `--dur-*` token, no register helper (motionMs, motionSeconds,
    // REGISTER) and no `motion: <name>` marker. The baseline lists the ones that remain, per file, in other lanes'
    // files mostly; `GUARDS_UPDATE=1 npx vitest run src/ui/motion/register.test.ts` lowers it after a clean-up.
    const counts: Record<string, Record<string, number>> = {};
    const add = (list: string[], metric: string) => {
      for (const x of list) {
        const f = x.slice(0, x.indexOf(":"));
        (counts[f] ??= {})[metric] = (counts[f][metric] ?? 0) + 1;
      }
    };
    add(cssFiles().flatMap((f) => literalsInStylesheet(f, read(f))), "css");
    add(tsFiles().flatMap((f) => literalsInTs(f, read(f))), "ts");
    const r = ratchet(
      "src/ui/motion/__tests__/motion-literal-baseline.json",
      "Literal animation / transition durations and delays that do not come from the motion register (register.test.ts). Lower only.",
      { css: "literal durations or delays in a stylesheet", ts: "literal durations or delays in TS / TSX" },
      counts,
    );
    expect(r.increases, "a literal duration was added: use a --dur-* token, motionMs()/motionSeconds(), or a `motion: <name>` marker").toEqual([]);
    expect(r.decreases.length && !r.wrote ? r.decreases : [], "literals were registered: lower the baseline (GUARDS_UPDATE=1)").toEqual([]);
    // Every stylesheet and TS / TSX file again: the same 30 s allowance (r1-shell-r4#3).
  }, 30_000);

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
        "animate(clock, 9, { duration: Math.min(3.2, 1.6 + months / 40) });",
        'el.animate([{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 0 }], { duration: 200, easing: "ease-out" });',
        "const FADE_MS = 400;\nel.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS });",
      ].join("\n"),
    );
    // 7 as before, + a computed duration, + offsets under an effect easing, + a named literal over budget.
    expect(tsBad.length).toBe(10);
    // Fine: register helpers, parts of a register duration, a marker, offsets on a linear effect.
    const ok = scanTs(
      "y.tsx",
      [
        'el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: motionMs("menuOpen") });',
        'const t = motionSeconds("reconcileSuccess");\nconst x = { transition: { duration: t * 0.6, delay: t * 0.4 } };',
        "// motion: lifeAppBuild\nconst y = { transition: { duration: Math.min(0.52, 0.6) } };",
        'el.animate([{ opacity: 0, easing: "ease-out" }, { opacity: 1, offset: 0.2 }, { opacity: 0 }], { duration: 200, easing: "linear" });',
      ].join("\n"),
    );
    expect(ok).toEqual([]);
    // Literals: plain numbers count, tokens / helpers / markers do not.
    expect(literalsInStylesheet("z.css", ".a { transition: opacity 120ms; }\n.b { transition: opacity var(--dur-hover); }\n/* motion: hover */\n.c { transition: opacity 100ms; }").length).toBe(1);
    expect(literalsInTs("z.tsx", 'const a = { transition: { duration: 0.12 } };\nconst b = { transition: { duration: motionSeconds("menuOpen") } };').length).toBe(1);
  });

  test("Celebrate: each fade takes its register time (no keyframe offsets under an effect easing)", () => {
    for (const reduced of [false, true]) {
      const [fadeIn, fadeOut] = celebrateTimeline(reduced);
      const limit = reduced ? REDUCED_FADE_MS : REGISTER.confirmation.in;
      expect(fadeIn.options.duration).toBeLessThanOrEqual(limit);
      expect(fadeOut.options.duration).toBeLessThanOrEqual(reduced ? REDUCED_FADE_MS : REGISTER.confirmation.out);
      // The fade-out ends when the badge's life does, and neither animation uses keyframe offsets.
      expect(Number(fadeOut.options.delay) + Number(fadeOut.options.duration)).toBe(CELEBRATE_TOTAL_MS);
      for (const a of [fadeIn, fadeOut]) expect(a.frames.some((f) => "offset" in f)).toBe(false);
      if (reduced) for (const a of [fadeIn, fadeOut]) expect(a.frames.some((f) => "transform" in f)).toBe(false);
    }
  });
});

describe("Kbd chips answer full chords only", () => {
  const ev = (key: string, code: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) =>
    ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

  test("a bare letter never matches a modified hint", () => {
    expect(eventChord(ev("k", "KeyK"))).toBe("k");
    expect(eventChord(ev("k", "KeyK"))).not.toBe(specChord("mod+k"));
  });

  // `mod` is ⌘ on a Mac and Ctrl elsewhere. Both are checked wherever the tests run.
  test.each([
    { on: "a Mac", isMac: true, mod: "metaKey", other: "ctrlKey", otherSpec: "ctrl+k" },
    { on: "Linux / Windows", isMac: false, mod: "ctrlKey", other: "metaKey", otherSpec: null },
  ] as const)("the full chord matches on $on", async ({ isMac, mod, other, otherSpec }) => {
    vi.resetModules();
    vi.doMock("@/lib/platform", () => ({ isMac }));
    try {
      const keys = await import("./keycaps");
      expect(keys.eventChord(ev("k", "KeyK", { [mod]: true }))).toBe(keys.specChord("mod+k"));
      expect(keys.eventChord(ev("L", "KeyL", { [mod]: true, shiftKey: true }))).toBe(keys.specChord("mod+shift+l"));
      expect(keys.eventChord(ev("k", "KeyK", { [mod]: true, shiftKey: true })), "an extra modifier is another chord").not.toBe(keys.specChord("mod+k"));
      // The other platform's key never answers a `mod` hint.
      const chord = keys.eventChord(ev("k", "KeyK", { [other]: true }));
      expect(chord).not.toBe(keys.specChord("mod+k"));
      if (otherSpec) expect(chord).toBe(keys.specChord(otherSpec));
    } finally {
      vi.doUnmock("@/lib/platform");
      vi.resetModules();
    }
  });

  test("modifier-only presses and symbol shifts", () => {
    expect(eventChord(ev("Shift", "ShiftLeft", { shiftKey: true }))).toBeNull();
    expect(eventChord(ev("?", "Slash", { shiftKey: true }))).toBe(chordOf(["?"]));
    expect(specChord("esc")).toBe("esc");
  });
});

