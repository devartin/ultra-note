/// <reference types="node" />
/**
 * MOT-01 (1.0 brief §4 "No idle loops", §5 "no idle CPU"): the sidebar tree must never poll. Before 1.0 an empty
 * section's PageTree rendered nothing, so its list ref stayed null and a layout effect re-ran itself through
 * requestAnimationFrame every frame (62 calls/s per empty section, ~2% CPU on an idle Home). The desktop check is
 * scripts/e2e/specs/motion-idle.mjs (0 animation frames over 3s on Home); this pins the code shape that makes it true.
 */
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const FILE = "src/features/shell/Sidebar/PageTree.tsx";
const src = readFileSync(FILE, "utf8");
const sf = ts.createSourceFile(FILE, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

/** Every useEffect / useLayoutEffect call in the file, with its callback text and dependency list text. */
function effects(): { hook: string; body: string; deps: string }[] {
  const out: { hook: string; body: string; deps: string }[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && /^use(Layout)?Effect$/.test(n.expression.text)) {
      out.push({ hook: n.expression.text, body: n.arguments[0]?.getText(sf) ?? "", deps: n.arguments[1]?.getText(sf) ?? "" });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("PageTree schedules no frames while idle", () => {
  test("no effect calls requestAnimationFrame (no retry loop, no polling)", () => {
    const polling = effects().filter((e) => /requestAnimationFrame/.test(e.body));
    expect(polling.map((e) => e.body.slice(0, 80))).toEqual([]);
  });

  test("the scroll-margin measurement is a passive effect that re-runs when the list element mounts", () => {
    const measure = effects().find((e) => /setMargin/.test(e.body));
    expect(measure).toBeDefined();
    // Passive: runs after the parent's scroll-container ref is attached (a layout effect here runs before it).
    expect(measure!.hook).toBe("useEffect");
    // Keyed on the list element (callback ref), so a section that gains its first row is measured then.
    expect(measure!.deps).toMatch(/listEl/);
    expect(measure!.body).toMatch(/if \(!list \|\| !sc\) return;/);
  });

  test("the list element arrives through a callback ref", () => {
    expect(src).toMatch(/ref=\{attachList\}/);
    expect(src).toMatch(/const attachList = useCallback\(/);
  });
});
