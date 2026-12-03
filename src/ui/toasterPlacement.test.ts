import { describe, expect, test } from "vitest";
import { toasterSpot, TOASTER_BOTTOM, type Box } from "./toasterPlacement";

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });

describe("toasterSpot (sh-mo#3: toasts never cover a sheet's or dialog's footer)", () => {
  test("home (bottom centre) when nothing is in the way", () => {
    expect(toasterSpot(1280, 820, 64, [])).toBeNull();
    // A footer elsewhere (a dialog's, high up) does not move it.
    expect(toasterSpot(1280, 820, 64, [{ footer: box(400, 300, 900, 360), panel: box(400, 100, 900, 360) }])).toBeNull();
    // A closed (empty) footer is ignored.
    expect(toasterSpot(1280, 820, 64, [{ footer: box(0, 0, 0, 0), panel: box(0, 0, 0, 0) }])).toBeNull();
  });

  test("a wizard sheet at 1280 px: centred in the page beside the sheet, same height", () => {
    // The audit's case: the sheet from x 552, its footer's "Test on uncategorised" at x 576-751, y 766-798.
    const sheet = { footer: box(552, 752, 1272, 812), panel: box(552, 8, 1272, 812) };
    const spot = toasterSpot(1280, 820, 100, [sheet]);
    expect(spot).toEqual({ x: 276, bottom: TOASTER_BOTTOM });
    // Its box (x 86-466) clears the sheet.
    expect(spot!.x + 190).toBeLessThanOrEqual(552);
  });

  test("a wizard sheet at 900 px (no room beside it): just above the footer", () => {
    const sheet = { footer: box(172, 752, 892, 812), panel: box(172, 8, 892, 812) };
    const spot = toasterSpot(900, 820, 64, [sheet]);
    expect(spot).toEqual({ x: 450, bottom: 820 - 752 + 8 });
    // The toaster's bottom edge sits above the footer's top edge.
    expect(820 - spot!.bottom).toBeLessThanOrEqual(752);
  });

  test("a centred dialog reaching the bottom: beside it when there is room, else above its footer", () => {
    const dialog = { footer: box(440, 740, 840, 800), panel: box(440, 200, 840, 800) };
    expect(toasterSpot(1280, 820, 64, [dialog])).toEqual({ x: 220, bottom: TOASTER_BOTTOM });
    const narrow = { footer: box(200, 740, 760, 800), panel: box(200, 200, 760, 800) };
    expect(toasterSpot(960, 820, 64, [narrow])).toEqual({ x: 480, bottom: 820 - 740 + 8 });
  });

  test("never off the top of a short window", () => {
    const tall = { footer: box(0, 40, 600, 100), panel: box(0, 0, 600, 100) };
    const spot = toasterSpot(600, 140, 64, [tall]);
    expect(spot!.bottom).toBeLessThanOrEqual(140 - 64 - 16);
  });
});
