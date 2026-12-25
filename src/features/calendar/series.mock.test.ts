/** Your own events that repeat: the rule of each choice, one row for the series, changing or deleting one day, later days or all, and the .ics file. */
import { beforeEach, describe, expect, test } from "vitest";
import type { CalendarEvent, Id } from "@/backend/types";
import { mockApi } from "@/test/helpers";
import { parseIcs, writeIcs } from "./engine/ics";
import { EVENT_REPEATS, firstDay, readSkipped, repeatOf, ruleOf, writeSkipped } from "./series";
import { addEvent, deletion, editEvent, ensureEventsDb } from "./store";
import { draftError, draftOf, newDraft, setStart, type Draft } from "./when";

describe("rules", () => {
  test("every choice reads back as itself, with its end", () => {
    for (const day of ["2026-11-26", "2027-01-31", "2028-02-29", "2027-04-30"])
      for (const { value } of EVENT_REPEATS) {
        if (value === "never") continue;
        expect(repeatOf(ruleOf(value, day, "2029-03-01")!, day), `${value} on ${day}`).toEqual({ repeat: value, until: "2029-03-01" });
        expect(repeatOf(ruleOf(value, day, "")!, day).until).toBe("");
      }
    expect(ruleOf("never", "2026-11-26", "")).toBeNull();
  });
  test("a rule this form can't show is kept as it is", () => {
    const rule = "FREQ=MONTHLY;BYDAY=2TU";
    expect(repeatOf(rule, "2026-11-10").repeat).toBe("other");
    expect(ruleOf("other", "2026-11-10", "2027-01-01", `${rule};UNTIL=20261231`)).toBe(`${rule};UNTIL=20270101`);
  });
  test("weekdays start on a weekday; skipped days are a plain list", () => {
    expect([firstDay("weekdays", "2026-11-28"), firstDay("weekdays", "2026-11-27"), firstDay("week", "2026-11-28")]).toEqual(["2026-11-30", "2026-11-27", "2026-11-28"]);
    expect(readSkipped(writeSkipped(["2027-01-01", "2026-12-25", "2027-01-01"]))).toEqual(["2026-12-25", "2027-01-01"]);
  });
  test("it can't stop before it starts", () => {
    expect(draftError({ ...newDraft("2026-11-26", "10:00"), repeat: "week", until: "2026-11-01" })).toBe("Stops repeating before it starts");
    expect(draftError({ ...newDraft("2026-11-26", "10:00"), repeat: "never", until: "2026-11-01" })).toBeNull();
  });
});

describe("one row, every day", () => {
  let api: Awaited<ReturnType<typeof mockApi>>["api"];
  let db: Id;
  let row: Id;
  const events = async (from = "2026-11-20", to = "2026-12-31") => (await api.calendar.events({ from, to, sources: ["db"] })).filter((e) => e.calendarId === db);
  const day = (e: CalendarEvent) => new Date(e.start).toLocaleDateString("en-CA");
  const days = async () => (await events()).map((e) => `${day(e).slice(5)} ${new Date(e.start).getHours()} ${e.title}`).sort();
  const on = async (d: string) => (await events()).find((e) => day(e) === d)!;
  beforeEach(async () => {
    ({ api } = await mockApi());
    db = await ensureEventsDb(api, (await api.workspace.list({}))[0].id);
    row = await addEvent(api, db, { ...newDraft("2026-11-27", "12:00", "13:30"), title: "Lunch", location: "Lou's", repeat: "week", until: "2026-12-18" });
  });

  test("it is on each of its days with its place, for Home as well", async () => {
    expect(await days()).toEqual(["11-27 12 Lunch", "12-04 12 Lunch", "12-11 12 Lunch", "12-18 12 Lunch"]);
    const all = await events();
    expect(all.every((e) => e.recurring && e.location === "Lou's" && e.link?.t === "row" && e.link.id === row && Date.parse(e.end) - Date.parse(e.start) === 90 * 60_000)).toBe(true);
    expect(all.map((e) => e.id).sort()).toEqual([row, `${row}@2026-12-04`, `${row}@2026-12-11`, `${row}@2026-12-18`].sort());
  });

  test("only this one: it becomes an event of its own, and Undo puts it back", async () => {
    const before = draftOf(await on("2026-12-04"));
    expect([before.scope, before.repeat, before.until, before.day]).toEqual(["one", "week", "2026-12-18", "2026-12-04"]);
    const after: Draft = setStart({ ...before, title: "Late lunch" }, { start: "14:00" });
    const edit = (await editEvent(api, db, row, before, after))!;
    const changed = ["11-27 12 Lunch", "12-04 14 Late lunch", "12-11 12 Lunch", "12-18 12 Lunch"];
    expect(await days()).toEqual(changed);
    expect((await on("2026-12-04")).series).toBeUndefined();
    expect((await on("2026-12-04")).location).toBe("Lou's");
    await edit.undo();
    expect(await days()).toEqual(["11-27 12 Lunch", "12-04 12 Lunch", "12-11 12 Lunch", "12-18 12 Lunch"]);
    await edit.redo();
    expect(await days()).toEqual(changed);
  });

  test("every one: a day and an hour later, from any of its days, with the skipped day moved along", async () => {
    await (await deletion(api, await on("2026-12-11"), "one")).redo();
    const before = draftOf(await on("2026-12-04"));
    const edit = (await editEvent(api, db, row, before, { ...setStart(before, { day: "2026-12-05", start: "13:00" }), scope: "all" }))!;
    expect(await days()).toEqual(["11-28 13 Lunch", "12-05 13 Lunch"]);
    await edit.undo();
    expect(await days()).toEqual(["11-27 12 Lunch", "12-04 12 Lunch", "12-18 12 Lunch"]);
  });

  test("another rhythm, another end, and no repeat at all", async () => {
    const at = async (): Promise<Draft> => ({ ...draftOf(await on("2026-11-27")), scope: "all" });
    let before = await at();
    await editEvent(api, db, row, before, { ...before, repeat: "2weeks", until: "2026-12-31" });
    expect(await days()).toEqual(["11-27 12 Lunch", "12-11 12 Lunch", "12-25 12 Lunch"]);
    before = await at();
    await editEvent(api, db, row, before, { ...before, repeat: "never" });
    expect(await days()).toEqual(["11-27 12 Lunch"]);
    expect((await events())[0].series).toBeUndefined();
    before = draftOf((await events())[0]);
    await editEvent(api, db, row, before, { ...before, repeat: "day", until: "2026-11-29" });
    expect(await days()).toEqual(["11-27 12 Lunch", "11-28 12 Lunch", "11-29 12 Lunch"]);
  });

  test.each([
    ["one", ["11-27 12 Lunch", "12-04 12 Lunch", "12-18 12 Lunch"]],
    ["later", ["11-27 12 Lunch", "12-04 12 Lunch"]],
    ["all", []],
  ] as const)("deleting %s, and Undo", async (scope, left) => {
    const gone = await deletion(api, await on("2026-12-11"), scope);
    await gone.redo();
    expect(await days()).toEqual(left);
    await gone.undo();
    expect((await days()).length).toBe(4);
  });

  test("this and the later ones from the first day on is all of them", async () => {
    await (await deletion(api, await on("2026-11-27"), "later")).redo();
    expect(await days()).toEqual([]);
  });

  test("a trip every month is seen from its second day", async () => {
    await addEvent(api, db, { ...newDraft("2026-11-30"), title: "Away", endDay: "2026-12-02", repeat: "month" });
    expect((await events("2026-12-31", "2026-12-31")).map((e) => [e.title, e.start, e.end])).toEqual([["Away", "2026-12-30", "2027-01-01"]]);
  });
});

test("the file has the rule, the clock time and the days left out, and reads back the same", () => {
  const text = writeIcs([{ uid: "a", kind: "event", title: "Club", start: "2027-03-05T02:00:00.000Z", end: "2027-03-05T03:30:00.000Z", allDay: false, rrule: "FREQ=WEEKLY;BYDAY=TH", tz: "America/New_York", skipped: ["2027-03-25"] }]);
  expect(text).toContain("DTSTART;TZID=America/New_York:20270304T210000");
  expect(text).toContain("RRULE:FREQ=WEEKLY;BYDAY=TH");
  expect(text).toContain("EXDATE;TZID=America/New_York:20270325T210000");
  expect(parseIcs(text).events[0]).toMatchObject({ rrule: "FREQ=WEEKLY;BYDAY=TH", skipped: ["2027-03-25"] });
});
