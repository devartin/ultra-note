/** The whole way after a flight, on the browser backend: the saved zone moves, "today" with it, and open screens are told once. */
import { describe, expect, it, vi } from "vitest";
import { api } from "@/backend";
import { isoDay, zoneStore } from "@/lib/dates";
import { useSettings } from "@/stores/settings";

vi.mock("@/backend", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/backend")>();
  const { mockApi } = await import("@/test/helpers");
  const { api } = await mockApi();
  return { ...real, api, default: api };
});

// Vitest runs these without a browser: the two things the watcher listens to are enough.
vi.stubGlobal("window", new EventTarget());
vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));

const settle = () => new Promise((r) => setTimeout(r, 60));

describe("a computer that lands in another zone", () => {
  it("moves the saved zone, the day and every open screen together", async () => {
    let here = "America/New_York";
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...real.call(this), timeZone: here };
    });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-25T03:30:00Z") }); // 22:30 in New York, 12:30 the next day in Tokyo
    useSettings.setState({ vault: (await api.settings.get()).vault });
    await useSettings.getState().setVault({ timezone: here });
    const { watchTimeZone } = await import("./timezone");
    watchTimeZone();
    await settle();
    expect(isoDay()).toBe("2026-12-24");
    const told: string[] = [];
    zoneStore.subscribe(() => told.push(isoDay()));

    here = "Asia/Tokyo";
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(useSettings.getState().vault?.timezone).toBe("Asia/Tokyo");
    expect((await api.settings.get()).vault?.timezone).toBe("Asia/Tokyo");
    expect(told).toEqual(["2026-12-25"]);

    // Used, not brought to the front: a computer that was open when it landed. At most one look a minute.
    here = "Europe/London";
    window.dispatchEvent(new Event("pointerdown"));
    await settle();
    expect(useSettings.getState().vault?.timezone).toBe("Asia/Tokyo");
    vi.setSystemTime(Date.now() + 61_000);
    window.dispatchEvent(new Event("pointerdown"));
    await settle();
    expect(useSettings.getState().vault?.timezone).toBe("Europe/London");
    expect(told).toEqual(["2026-12-25", "2026-12-25"]);
    vi.useRealTimers();
  });
});
