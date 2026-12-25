import { describe, expect, it } from "vitest";
import { HELD_ORDER_TIMINGS, HeldOrder } from "./heldOrder";

interface Row {
  key: string;
  done?: boolean;
}
const rows = (...keys: string[]): Row[] => keys.map((key) => ({ key }));
const keys = (r: { items: Row[] }) => r.items.map((x) => x.key);
const { holdMs, leaveMs } = HELD_ORDER_TIMINGS;

/** Render once at `now` and record what was shown, as the hook's layout effect does. */
function render(o: HeldOrder<Row>, items: Row[], now: number) {
  const r = o.arrange(items, now);
  o.commit(keys(r));
  return r;
}

describe("HeldOrder (Home's To do: tick, strike, leave, then re-sort)", () => {
  it("holds a ticked row in place until the tick and strike have drawn, then plays its exit, then re-sorts", () => {
    const o = new HeldOrder<Row>((r) => r.key);
    expect(keys(render(o, rows("sam", "bank", "gym"), 0))).toEqual(["sam", "bank", "gym"]);
    o.touch("sam", 1000);
    // The refreshed data arrives 110 ms later with the done row at the end: the display keeps the old order.
    let r = render(o, rows("bank", "gym", "sam"), 1110);
    expect(keys(r)).toEqual(["sam", "bank", "gym"]);
    expect(r.leaving.size).toBe(0);
    expect(r.next).toBe(1000 + holdMs);
    // Hold over: the row fades and lifts where it was.
    r = render(o, rows("bank", "gym", "sam"), 1000 + holdMs);
    expect(keys(r)).toEqual(["sam", "bank", "gym"]);
    expect([...r.leaving]).toEqual(["sam"]);
    expect(r.next).toBe(1000 + holdMs + leaveMs);
    // Exit played: released, the list takes the data's order.
    expect(o.due(1000 + holdMs + leaveMs)).toEqual(["sam"]);
    o.release(["sam"]);
    r = render(o, rows("bank", "gym", "sam"), 1000 + holdMs + leaveMs);
    expect(keys(r)).toEqual(["bank", "gym", "sam"]);
    expect(r.held.size).toBe(0);
    expect(r.next).toBeNull();
  });

  it("starts the exit at once when the new order arrives after the hold", () => {
    const o = new HeldOrder<Row>((r) => r.key);
    render(o, rows("a", "b", "c"), 0);
    o.touch("a", 100);
    expect(keys(render(o, rows("a", "b", "c"), 200))).toEqual(["a", "b", "c"]);
    const r = render(o, rows("b", "c", "a"), 900);
    expect(keys(r)).toEqual(["a", "b", "c"]);
    expect([...r.leaving]).toEqual(["a"]);
    expect(r.next).toBe(900 + leaveMs);
  });

  it("never holds a row whose place did not change (today's note to-dos stay where they are)", () => {
    const o = new HeldOrder<Row>((r) => r.key);
    render(o, rows("a", "note:1", "note:2"), 0);
    o.touch("note:1", 10);
    const r = render(o, rows("a", "note:1", "note:2"), 120);
    expect(r.held.size).toBe(0);
    expect(r.next).toBeNull();
  });

  it("does not hold rows that only moved because another row left or arrived", () => {
    const o = new HeldOrder<Row>((r) => r.key);
    render(o, rows("a", "b", "c"), 0);
    o.touch("c", 10);
    // "a" disappears from the data (done elsewhere): c's place among the rows it shares with the display is the same.
    const r = render(o, rows("b", "c"), 100);
    expect(keys(r)).toEqual(["b", "c"]);
    expect(r.held.size).toBe(0);
  });

  it("keeps a held row that left the data (out of the first rows) until its exit has played", () => {
    const o = new HeldOrder<Row>((r) => r.key);
    render(o, rows("a", "b", "c"), 0);
    o.touch("b", 0);
    const r = render(o, rows("a", "c"), 50);
    expect(keys(r)).toEqual(["a", "b", "c"]);
    o.release(o.due(holdMs + leaveMs));
    expect(keys(render(o, rows("a", "c"), holdMs + leaveMs))).toEqual(["a", "c"]);
  });

  it("forgets touches after the touch window (a refresh much later re-sorts at once)", () => {
    const o = new HeldOrder<Row>((r) => r.key);
    render(o, rows("a", "b"), 0);
    o.touch("a", 0);
    const r = render(o, rows("b", "a"), HELD_ORDER_TIMINGS.touchWindowMs + 1);
    expect(keys(r)).toEqual(["b", "a"]);
    expect(r.held.size).toBe(0);
  });

  it("never touches rows nobody ticked: refreshes and first loads show the data's order", () => {
    const o = new HeldOrder<Row>((r) => r.key);
    expect(keys(render(o, rows("a", "b", "c"), 0))).toEqual(["a", "b", "c"]);
    expect(keys(render(o, rows("c", "a", "b"), 10))).toEqual(["c", "a", "b"]);
  });

  it("matches the register: hold = tick/strike (160) + a frame, exit 160", () => {
    expect(holdMs).toBe(180);
    expect(leaveMs).toBe(160);
  });
});
