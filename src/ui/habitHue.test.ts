import { describe, expect, test } from "vitest";
import { habitHue, projectHue, steadyHue } from "./habitHue";

describe("one colour per thing", () => {
  test("a colour chosen with the icon wins, by the name it was stored under", () => {
    expect(habitHue({ id: "a", icon: { t: "lucide", v: "droplet", color: "purple" } })).toBe("teal");
    expect(projectHue({ id: "a", icon: { t: "lucide", v: "rocket", color: "red" } })).toBe("coral");
  });
  test("a habit without one has its icon's usual colour, then a steady one of its own", () => {
    expect(habitHue({ id: "a", icon: { t: "lucide", v: "droplet" } })).toBe("blue");
    expect(habitHue({ id: "a", icon: { t: "lucide", v: "no-such-glyph" } })).toBe(steadyHue("a"));
  });
  test("ids spread over the colours, and an id keeps its own", () => {
    const seen = Array.from({ length: 60 }, (_, i) => steadyHue(`01a0f6b1-268e-70d2-9d14-713a5b41${(4096 + i * 7).toString(16)}`));
    expect(new Set(seen).size).toBe(6);
    expect(steadyHue("01a0f6b1-268e")).toBe(steadyHue("01a0f6b1-268e"));
  });
});
