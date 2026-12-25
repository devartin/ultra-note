/** Exactly one place shows an app's set-up: never none (a dead button), never two on top of each other. */
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { pageHostsWizard } from "./wizardHost";

const apps = [{ id: "m", appId: "money-hq" }, { id: "t", appId: "life-os" }];

describe("who shows an app's set-up", () => {
  test("the gallery and the apps' own pages do; projects, documents and Money leave it to the shell", () => {
    expect(pageHostsWizard({ t: "lifeapps" }, undefined, apps)).toBe(true);
    expect(pageHostsWizard({ t: "app", instanceId: "t" }, undefined, apps)).toBe(true);
    expect(pageHostsWizard({ t: "page", id: "hub" }, { kind: "dashboard", appInstanceId: "t" }, apps)).toBe(true);
    expect(pageHostsWizard({ t: "app", instanceId: "m" }, undefined, apps)).toBe(false);
    expect(pageHostsWizard({ t: "page", id: "proj" }, { kind: "doc" }, apps)).toBe(false);
    expect(pageHostsWizard({ t: "home" }, undefined, apps)).toBe(false);
  });

  test("agrees with the routes: the same three apps have screens of their own", () => {
    const routes = readFileSync(join(__dirname, "../../app/routes.tsx"), "utf8");
    const hubs = /const APP_HUBS[^=]*= \{([^}]*)\}/.exec(routes)?.[1] ?? "";
    expect([...hubs.matchAll(/^\s*"?([a-z-]+)"?:/gm)].map((x) => x[1]).sort()).toEqual(["money-hq", "portfolio", "tax-organizer"]);
  });
});
