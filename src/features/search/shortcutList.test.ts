/** No key is promised twice where both could be meant, and none that macOS or Windows keeps for itself. */
import { describe, expect, test } from "vitest";
import { keysOf, parseCombo, type ShortcutScope } from "@/app/shortcuts";
import { ALL_SHORTCUTS, SHORTCUT_SCOPES } from "./shortcutList";

const norm = (spec: string, mac: boolean) => {
  const c = parseCombo(spec);
  // Off a Mac, mod is Ctrl.
  const ctrl = c.ctrl || (!mac && c.mod);
  return [mac && c.mod && "cmd", ctrl && "ctrl", c.alt && "alt", c.shift && "shift", c.code].filter(Boolean).join("+");
};

/** Screens where several groups are live together. */
const TOGETHER: ShortcutScope[][] = [["home"], ["lists"], ["formatting", "blocks"], ["database"], ["sheets"], ["calendar"], ["tasks"], ["money"], ["invest"]];

/** Meant to stand in front of the general key, each only in its own situation. */
const ON_PURPOSE = new Set([
  "fmt.link", // text is selected
  "block.menu", // a block is selected
  "editor.undo", // the document has its own history
  "db.nextRow", // a row is open at the side; else Alt+Down is the column's menu
]);

const RESERVED = {
  mac: ["mod+h", "mod+m", "mod+q", "mod+w", "mod+tab", "mod+space", "mod+`", "mod+alt+d", "mod+alt+esc", "mod+shift+3", "mod+shift+4", "mod+shift+5", "mod+shift+q", "ctrl+mod+q", "ctrl+mod+f", "ctrl+mod+d", "ctrl+mod+space", "ctrl+arrowup", "ctrl+arrowdown", "ctrl+arrowleft", "ctrl+arrowright", "f11"],
  other: ["alt+f4", "alt+tab", "alt+space", "alt+esc", "mod+esc", "mod+shift+esc", "mod+alt+delete"],
};

describe.each([
  ["macOS", true],
  ["Windows and Linux", false],
] as const)("%s", (_name, mac) => {
  test.each(TOGETHER.map((scopes) => [scopes.join(" and "), scopes] as const))("%s: no key means two things", (_label, scopes) => {
    const taken = new Map<string, string>();
    const clashes: string[] = [];
    for (const d of ALL_SHORTCUTS.filter((x) => x.scope === "app" || scopes.includes(x.scope))) {
      if (ON_PURPOSE.has(d.id)) continue;
      for (const k of keysOf(d, mac)) {
        const key = norm(k, mac);
        const other = taken.get(key);
        if (other && other !== d.id) clashes.push(`${k}: ${other} and ${d.id}`);
        taken.set(key, d.id);
      }
    }
    expect(clashes).toEqual([]);
  });

  test("none that the system keeps", () => {
    const kept = new Set(RESERVED[mac ? "mac" : "other"].map((k) => norm(k, mac)));
    expect(ALL_SHORTCUTS.flatMap((d) => keysOf(d, mac).filter((k) => kept.has(norm(k, mac))).map((k) => `${d.id} ${k}`))).toEqual([]);
  });
});

test("every shortcut has a group, every group a shortcut, and no id stands twice", () => {
  const scopes = new Set(SHORTCUT_SCOPES.map((s) => s.id));
  expect(ALL_SHORTCUTS.filter((d) => !scopes.has(d.scope))).toEqual([]);
  expect(SHORTCUT_SCOPES.filter((s) => !ALL_SHORTCUTS.some((d) => d.scope === s.id))).toEqual([]);
  expect(new Set(ALL_SHORTCUTS.map((d) => d.id)).size).toBe(ALL_SHORTCUTS.length);
});
