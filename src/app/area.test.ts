import { describe, expect, test } from "vitest";
import { areaOfPage, areaOfRoute } from "./area";

const apps = [
  { id: "m", appId: "money-hq", detached: false },
  { id: "t", appId: "life-os", detached: false },
  { id: "s", appId: "spreadsheet-studio", detached: false },
  { id: "old", appId: "habits", detached: true },
];

describe("the area of a route (ALMANAC §1)", () => {
  test("apps, Markets and Calendar have their own ink", () => {
    expect(areaOfRoute({ t: "app", instanceId: "m" }, apps)).toBe("money");
    expect(areaOfRoute({ t: "app", instanceId: "t" }, apps)).toBe("doing");
    expect(areaOfRoute({ t: "app", instanceId: "s" }, apps)).toBe("writing");
    expect(areaOfRoute({ t: "markets" }, apps)).toBe("money");
    expect(areaOfRoute({ t: "calendar" }, apps)).toBe("doing");
  });

  test("documents, databases and spreadsheets are writing, unless a live app made them", () => {
    expect(areaOfRoute({ t: "page", id: "p" }, apps)).toBe("writing");
    expect(areaOfRoute({ t: "db", id: "p" }, apps, { appInstanceId: "m" })).toBe("money");
    expect(areaOfPage({ appInstanceId: "old" }, apps)).toBe("writing");
  });

  test("Home, settings, Trash and the gallery have none", () => {
    for (const t of ["home", "trash", "lifeapps"] as const) expect(areaOfRoute({ t }, apps)).toBeUndefined();
    expect(areaOfRoute({ t: "settings", section: "general" }, apps)).toBeUndefined();
  });
});
