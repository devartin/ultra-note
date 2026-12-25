/** The day strip and its maths (docs/design/LOOK.md §6): Home on the desktop, Today on the iPhone. */
import type { ComponentProps } from "react";
import { createElement } from "react";
import { DayStrip } from "./DayStrip";

export { DayStrip, type DayStripProps } from "./DayStrip";
export { minuteOf, type DaySpan, type DoneThing } from "./band";

/** @deprecated Older name and props of `DayStrip`: `done`, `place` and `ready` no longer change anything. */
export function DayBand({ done: _done, place: _place, ready: _ready, ...props }: ComponentProps<typeof DayStrip> & { done?: unknown; place?: unknown; ready?: boolean }) {
  return createElement(DayStrip, props);
}
/** @deprecated The strip no longer draws the sun; kept until Home stops asking. */
export const placeFor = (_zone?: string | null): null => null;
