/** Capture grammar (Flow r2 §2.7 table): prefix-only, reference date Thu 2026-11-26. */
import { describe, expect, test } from "vitest";
import type { TipTapNode } from "@/backend/types";
import { parseNatural } from "@/lib/nlp";
import { matchName, parseAmount, parseCapture, placeInDailyNote, resolveTaskTag, shortDay, takeBackBlock, toRrule } from "./capture";
import { parseTypedDate } from "./dayFirst";

const REF = new Date(2026, 10, 26, 15, 30);
const day = (d: Date | undefined) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : undefined);

describe("parseCapture", () => {
  test("t call mum fri → task due Friday", () => {
    const c = parseCapture("t call mum fri", REF);
    expect(c?.kind).toBe("task");
    if (c?.kind !== "task") return;
    expect(c.title).toBe("call mum");
    expect(day(c.due)).toBe("2026-11-27");
  });
  test("task pay rent eom !high → end of month, high", () => {
    const c = parseCapture("task pay rent eom !high", REF);
    if (c?.kind !== "task") throw new Error(String(c?.kind));
    expect(c.title).toBe("pay rent");
    expect(day(c.due)).toBe("2026-11-30");
    expect(c.priority).toBe("high");
  });
  test("t review deck tomorrow 3pm → timed", () => {
    const c = parseCapture("t review deck tomorrow 3pm", REF);
    if (c?.kind !== "task") throw new Error(String(c?.kind));
    expect(day(c.due)).toBe("2026-11-27");
    expect(c.hasTime).toBe(true);
    expect(c.due?.getHours()).toBe(15);
  });
  test("t buy milk → no date", () => {
    const c = parseCapture("t buy milk", REF);
    if (c?.kind !== "task") throw new Error(String(c?.kind));
    expect(c.title).toBe("buy milk");
    expect(c.due).toBeUndefined();
  });
  test("plain words ask for a task too: add task, remind me to, todo:", () => {
    for (const q of ["add task buy milk", "add a task buy milk", "Remind me to buy milk", "todo: buy milk", "to-do: buy milk"]) {
      const c = parseCapture(q, REF);
      expect(c?.kind === "task" && c.title, q).toBe("buy milk");
    }
    // A page can be called that: without the colon it stays a search.
    expect(parseCapture("todo list", REF)).toBeNull();
    expect(parseCapture("remind me", REF)).toBeNull();
  });
  test("n pottery class idea → note", () => {
    expect(parseCapture("n pottery class idea", REF)).toEqual({ kind: "note", text: "pottery class idea" });
  });
  test("-12.50 coffee → expense today", () => {
    const c = parseCapture("-12.50 coffee", REF);
    if (c?.kind !== "money") throw new Error(String(c?.kind));
    expect(c.amount).toBe("-12.50");
    expect(c.payee).toBe("coffee");
    expect(day(c.date)).toBe("2026-11-26");
  });
  test("−12.50 coffee yesterday (U+2212) → dated", () => {
    const c = parseCapture("−12.50 coffee yesterday", REF);
    if (c?.kind !== "money") throw new Error(String(c?.kind));
    expect(day(c.date)).toBe("2026-11-25");
    expect(c.payee).toBe("coffee");
  });
  test("+250 refund amazon → income", () => {
    const c = parseCapture("+250 refund amazon", REF);
    if (c?.kind !== "money") throw new Error(String(c?.kind));
    expect(c.amount).toBe("250");
    expect(c.payee).toBe("refund amazon");
  });
  test("-1,234.56 rent #housing → category", () => {
    const c = parseCapture("-1,234.56 rent #housing", REF);
    if (c?.kind !== "money") throw new Error(String(c?.kind));
    expect(c.amount).toBe("-1234.56");
    expect(c.category).toBe("housing");
    expect(c.payee).toBe("rent");
  });
  test("spent 12.50 coffee → expense", () => {
    const c = parseCapture("spent 12.50 coffee", REF);
    if (c?.kind !== "money") throw new Error(String(c?.kind));
    expect(c.amount).toBe("-12.50");
  });
  test("spent without a number is not a capture", () => {
    expect(parseCapture("spent last month", REF)).toBeNull();
  });
  test("-abc → failure row", () => {
    expect(parseCapture("-abc", REF)).toMatchObject({ kind: "error", target: "money", message: "Couldn’t read an amount" });
  });
  test("- coffee → failure row", () => {
    expect(parseCapture("- coffee", REF)).toMatchObject({ kind: "error", target: "money" });
  });
  test("task list → a capture (the page is ranked second by the palette)", () => {
    expect(parseCapture("task list", REF)).toMatchObject({ kind: "task", title: "list" });
  });
  test("tasks (no space) → normal search", () => {
    expect(parseCapture("tasks", REF)).toBeNull();
  });
  test("$NOVA → quote mode, no capture", () => {
    expect(parseCapture("$NOVA", REF)).toBeNull();
  });
  test("plain text is never parsed", () => {
    expect(parseCapture("Lisbon in March", REF)).toBeNull();
    expect(parseCapture("note", REF)).toBeNull();
  });
  test("Home's plain mode: text without a prefix is a task, taken as written; prefixes still work", () => {
    expect(parseCapture("buy milk", REF, { plain: true })).toEqual({ kind: "task", title: "buy milk", hasTime: false, tags: [] });
    // No date guessing in plain text ("May" is a name here).
    expect(parseCapture("Call May about the lease", REF, { plain: true })).toEqual({ kind: "task", title: "Call May about the lease", hasTime: false, tags: [] });
    expect(parseCapture("n pottery class idea", REF, { plain: true })).toEqual({ kind: "note", text: "pottery class idea" });
    expect(parseCapture("-12.50 coffee", REF, { plain: true })).toMatchObject({ kind: "money", payee: "coffee" });
    expect(parseCapture("t call mum fri", REF, { plain: true })).toMatchObject({ kind: "task", title: "call mum" });
    expect(parseCapture("   ", REF, { plain: true })).toBeNull();
  });

  // The Tasks field reads a day without any prefix; Home's must not turn the same line into an undated task.
  test.each([
    ["call mum tomorrow at 5pm", "call mum", "2026-11-27", 17],
    ["dentist friday 3pm", "dentist", "2026-11-27", 15],
    ["Finish the report by Friday", "Finish the report", "2026-11-27", null],
    ["water the plants tonight", "water the plants", "2026-11-26", 20],
    ["renew passport next week", "renew passport", "2026-12-03", null],
    ["check the boiler in 3 weeks", "check the boiler", "2026-12-17", null],
    ["team lunch Dec 3", "team lunch", "2026-12-03", null],
    ["stand-up 9:30 tomorrow.", "stand-up", "2026-11-27", 9],
  ])("Home's plain mode reads a clear date at the end: %s", (q, title, due, hour) => {
    const c = parseCapture(q, REF, { plain: true });
    if (c?.kind !== "task") throw new Error(String(c?.kind));
    expect([c.title, day(c.due), c.hasTime ? c.due?.getHours() : null]).toEqual([title, due, hour]);
    expect(c.typed).toBe(q);
    // "Keep as text": the whole sentence, no date.
    expect(parseCapture(q, REF, { plain: true, dates: false })).toEqual({ kind: "task", title: q, hasTime: false, tags: [] });
  });
  test("Home's plain mode reads a repeat at the end", () => {
    const rent = parseCapture("pay rent every month", REF, { plain: true });
    if (rent?.kind !== "task") throw new Error(String(rent?.kind));
    expect([rent.title, day(rent.due), toRrule(rent.recurrence!)]).toEqual(["pay rent", "2026-11-26", "FREQ=MONTHLY"]);
    const gym = parseCapture("Gym every mon and wed at 6pm", REF, { plain: true });
    if (gym?.kind !== "task") throw new Error(String(gym?.kind));
    expect([gym.title, day(gym.due), gym.due?.getHours(), toRrule(gym.recurrence!)]).toEqual(["Gym", "2026-11-30", 18, "FREQ=WEEKLY;BYDAY=MO,WE"]);
  });
  test.each([
    "buy sun cream",
    "Task list for Monday",
    "Plan for tomorrow",
    "Write about Friday",
    "Finish today's report",
    "Watch Friday Night Lights",
    "Reply to April",
    "Pick up the kids at 5",
    "Call mum tomorrow about the party",
    "Read 20 pages #book !high",
    "Take a walk 30 min",
    "tomorrow",
  ])("Home's plain mode keeps anything less clear as typed: %s", (q) => {
    expect(parseCapture(q, REF, { plain: true })).toEqual({ kind: "task", title: q, hasTime: false, tags: [] });
  });
  // power-day#1 and #5: the first field a newcomer meets reads what the Tasks field reads.
  test("Home reads the length, the priority and the tags that stand with the date", () => {
    const c = parseCapture("Submit report friday 3pm 45 min !high #work", REF, { plain: true });
    expect(c).toMatchObject({ kind: "task", title: "Submit report", hasTime: true, minutes: 45, priority: "high", tags: ["work"] });
    expect(c?.kind === "task" && [day(c.due), c.due?.getHours()]).toEqual(["2026-11-27", 15]);
    expect(parseCapture("Call Bob !high tomorrow", REF, { plain: true })).toMatchObject({ title: "Call Bob", priority: "high" });
    // Said earlier in the sentence, it stays in the title.
    expect(parseCapture("Plan a 30 min talk friday", REF, { plain: true })).toMatchObject({ title: "Plan a 30 min talk" });
    expect((parseCapture("Plan a 30 min talk friday", REF, { plain: true }) as { minutes?: number }).minutes).toBeUndefined();
  });
  test("Home and the Tasks field agree on the day, the time and the repeat", () => {
    for (const s of [
      "call bob mon", "call plumber this weekend", "report due end of month", "submit report friday 3pm 45 min !high", "gym every other day at 7am until march",
      "take pills every day for 2 weeks", "review budget last friday of every month", "team lunch first monday of the month", "pay rent every 1st", "bins every 2nd tuesday",
      "clean gutters every 6 months", "water ferns every 3 days after completion", "birthday mum every year on 14 may", "lunch with ana fri 1pm", "renew passport in 3 months",
      "taxes by apr 15", "stand up every mon, wed and fri at 9", "read 20 pages every evening", "submit expenses every quarter", "email sam tomorrow morning", "pay invoice next friday",
    ]) {
      const home = parseCapture(s, REF, { plain: true });
      const tasks = parseNatural(s, REF);
      expect(home, s).toMatchObject({ kind: "task", title: tasks.title, due: tasks.start, hasTime: tasks.hasTime });
      if (home?.kind !== "task") throw new Error(s);
      expect([home.recurrence, home.minutes, home.priority], s).toEqual([tasks.recurrence, tasks.durationMinutes, tasks.priority]);
    }
  });
  test("a time that has passed today is tomorrow's", () => {
    const c = parseCapture("t call the bank at 9am", REF);
    if (c?.kind !== "task") throw new Error(String(c?.kind));
    expect([c.title, day(c.due), c.due?.getHours()]).toEqual(["call the bank", "2026-11-27", 9]);
  });

  test("Home's plain mode leaves ordinary sentences alone: only unmistakable prefixes count", () => {
    const task = (title: string) => ({ kind: "task", title, hasTime: false, tags: [] });
    // A sentence that starts with a prefix word is still a task, titled as typed.
    expect(parseCapture("Note to self buy milk", REF, { plain: true })).toEqual(task("Note to self buy milk"));
    expect(parseCapture("Task list for Monday", REF, { plain: true })).toEqual(task("Task list for Monday"));
    expect(parseCapture("- call the bank", REF, { plain: true })).toEqual(task("- call the bank"));
    // "spent …" is an expense only where Money is installed.
    expect(parseCapture("Spent 12 minutes on the plan", REF, { plain: true })).toEqual(task("Spent 12 minutes on the plan"));
    expect(parseCapture("spent 12.50 lunch", REF, { plain: true, money: true })).toMatchObject({ kind: "money", amount: "-12.50", payee: "lunch" });
    // The word with a colon, and the one-letter prefixes, still work.
    expect(parseCapture("note: pottery class idea", REF, { plain: true })).toEqual({ kind: "note", text: "pottery class idea" });
    expect(parseCapture("Task: call mum fri", REF, { plain: true })).toMatchObject({ kind: "task", title: "call mum" });
    expect(parseCapture("+250 refund", REF, { plain: true })).toMatchObject({ kind: "money", amount: "250", payee: "refund" });
    // ⌘K keeps the word prefixes.
    expect(parseCapture("note to self", REF)).toEqual({ kind: "note", text: "to self" });
  });

  // EE-15: either decimal mark, the region deciding only a lone mark before three digits.
  test("amounts read either decimal mark", () => {
    expect(parseAmount("7,50", ".")).toBe("7.50");
    expect(parseAmount("7.50", ",")).toBe("7.50");
    expect(parseAmount("1234.5", ",")).toBe("1234.5");
    expect(parseAmount("1.234,56", ".")).toBe("1234.56");
    expect(parseAmount("1,234.56", ",")).toBe("1234.56");
    expect(parseAmount("1,234", ".")).toBe("1234");
    expect(parseAmount("1.234", ",")).toBe("1234");
    expect(parseAmount("1,234", ",")).toBe("1.234");
    expect(parseAmount("1,234,567.8", ".")).toBe("1234567.8");
    expect(parseAmount("12", ".")).toBe("12");
    expect(parseAmount("1,2,3", ".")).toBeNull();
    expect(parseAmount("abc", ".")).toBeNull();
    const c = parseCapture("−7,50 tea", REF);
    if (c?.kind !== "money") throw new Error(String(c?.kind));
    expect(c.amount).toBe("-7.50");
    expect(c.payee).toBe("tea");
  });

  // EE-23: repeats, day/month order, dotted dates, parts of the day, bare lengths.
  test("natural-language dates in tasks", () => {
    const every = parseCapture("t water plants every friday", REF);
    if (every?.kind !== "task") throw new Error(String(every?.kind));
    expect(every.title).toBe("water plants");
    expect(every.recurrence).toEqual({ freq: "weekly", interval: 1, byDay: ["FR"] });
    expect(day(every.due)).toBe("2026-11-27");
    expect(toRrule(every.recurrence!)).toBe("FREQ=WEEKLY;BYDAY=FR");
    const tonight = parseCapture("t call home tonight", REF);
    if (tonight?.kind !== "task") throw new Error(String(tonight?.kind));
    expect(day(tonight.due)).toBe("2026-11-26");
    expect(tonight.hasTime).toBe(true);
    expect(tonight.due?.getHours()).toBe(20);
    const dm = parseCapture("t pay invoice 1/12", REF, { dayFirst: true });
    if (dm?.kind !== "task") throw new Error(String(dm?.kind));
    expect(day(dm.due)).toBe("2026-12-01");
    const md = parseCapture("t pay invoice 1/12", REF, { dayFirst: false });
    if (md?.kind !== "task") throw new Error(String(md?.kind));
    expect(day(md.due)).toBe("2027-01-12");
    const dotted = parseCapture("t buy gifts 25.12.", REF);
    if (dotted?.kind !== "task") throw new Error(String(dotted?.kind));
    expect(dotted.title).toBe("buy gifts");
    expect(day(dotted.due)).toBe("2026-12-25");
    const est = parseCapture("t stretch tomorrow 30 min", REF);
    if (est?.kind !== "task") throw new Error(String(est?.kind));
    expect(est.title).toBe("stretch");
    expect(est.minutes).toBe(30);
    expect(day(est.due)).toBe("2026-11-27");
    const pm = parseCapture("t pick up kids at 5", REF);
    if (pm?.kind !== "task") throw new Error(String(pm?.kind));
    expect(pm.due?.getHours()).toBe(17);
    expect(toRrule({ freq: "monthly", interval: 2 })).toBe("FREQ=MONTHLY;INTERVAL=2");
  });

  // Review r2: ordinary words stay words.
  test("lengths and dotted numbers that are not dates or durations", () => {
    const cable = parseCapture("t buy 3 m cable", REF);
    if (cable?.kind !== "task") throw new Error(String(cable?.kind));
    expect(cable.title).toBe("buy 3 m cable");
    expect(cable.minutes).toBeUndefined();
    const read = parseCapture("t read 45m", REF);
    if (read?.kind !== "task") throw new Error(String(read?.kind));
    expect([read.title, read.minutes]).toEqual(["read", 45]);
    const hours = parseCapture("t sleep 2 hours", REF);
    if (hours?.kind !== "task") throw new Error(String(hours?.kind));
    expect(hours.minutes).toBe(120);
    const section = parseCapture("t review section 3.2.", REF);
    if (section?.kind !== "task") throw new Error(String(section?.kind));
    expect([section.title, section.due]).toEqual(["review section 3.2.", undefined]);
    const bad = parseCapture("t pay 31.02.", REF);
    if (bad?.kind !== "task") throw new Error(String(bad?.kind));
    expect(bad.title).toBe("pay 31.02.");
    expect(bad.due).toBeUndefined();
    const real = parseCapture("t visit 3.2.", REF);
    if (real?.kind !== "task") throw new Error(String(real?.kind));
    expect([real.title, day(real.due)]).toEqual(["visit", "2027-02-03"]);
  });

  test("money dates follow the day/month order", () => {
    const dm = parseCapture("−4 bagel 3/12", REF, { dayFirst: true });
    if (dm?.kind !== "money") throw new Error(String(dm?.kind));
    expect([dm.payee, day(dm.date)]).toEqual(["bagel", "2026-12-03"]);
    const cat = parseCapture("spent 4 bagel yesterday #dining", REF, { money: true });
    if (cat?.kind !== "money") throw new Error(String(cat?.kind));
    expect([cat.payee, cat.category, day(cat.date)]).toEqual(["bagel", "dining", "2026-11-25"]);
  });
});

describe("tags and categories", () => {
  const cats = [{ name: "Dining out" }, { name: "Groceries" }, { name: "Home" }, { name: "Home office" }];
  test("a #category names a category by its name or the start of one", () => {
    expect(matchName(cats, "dining")?.name).toBe("Dining out");
    expect(matchName(cats, "Groceries")?.name).toBe("Groceries");
    expect(matchName(cats, "home")?.name).toBe("Home");
    expect(matchName(cats, "out")?.name).toBe("Dining out");
    expect(matchName(cats, "ho")).toBeNull();
    expect(matchName(cats, "travel")).toBeNull();
  });
  test("a task #tag names a context, an area or a list", () => {
    const t = {
      contexts: [{ id: "home", name: "@home" }, { id: "calls", name: "@calls" }],
      areas: [{ id: "a1", name: "Work" }, { id: "a2", name: "Health" }],
      lists: [{ id: "l1", name: "Website relaunch" }],
    };
    expect(resolveTaskTag(t, "home")).toEqual({ kind: "context", id: "home", name: "@home" });
    expect(resolveTaskTag(t, "work")).toEqual({ kind: "area", id: "a1", name: "Work" });
    expect(resolveTaskTag(t, "website")).toEqual({ kind: "list", id: "l1", name: "Website relaunch" });
    expect(resolveTaskTag(t, "zzz")).toBeNull();
  });
  test("the '@' date mode reads the day first where the region does", () => {
    expect(day(parseTypedDate("3/12", REF, { dayFirst: true }) ?? undefined)).toBe("2026-12-03");
    expect(day(parseTypedDate("3/12", REF, { dayFirst: false }) ?? undefined)).toBe("2027-03-12");
  });
});

describe("fv-ee#5: a day and month without a year", () => {
  const DEC2 = new Date(2026, 11, 2, 10, 0);
  test("one that just passed stays in this year (overdue), not a year away", () => {
    const dm = parseCapture("t i 1/12", DEC2, { dayFirst: true });
    if (dm?.kind !== "task") throw new Error(String(dm?.kind));
    expect(day(dm.due)).toBe("2026-12-01");
    const words = parseCapture("t pay rent Nov 10", DEC2);
    if (words?.kind !== "task") throw new Error(String(words?.kind));
    expect(day(words.due)).toBe("2026-11-10");
    const dotted = parseCapture("t call 1.12.", DEC2);
    if (dotted?.kind !== "task") throw new Error(String(dotted?.kind));
    expect(day(dotted.due)).toBe("2026-12-01");
    expect(day(parseTypedDate("1/12", DEC2, { dayFirst: true }) ?? undefined)).toBe("2026-12-01");
  });
  test("one that passed more than a month ago is next year's, and its label says the year", () => {
    const old = parseCapture("t renew passport 15/10", DEC2, { dayFirst: true });
    if (old?.kind !== "task") throw new Error(String(old?.kind));
    expect(day(old.due)).toBe("2027-10-15");
    expect(shortDay(old.due!, DEC2)).toMatch(/2027/);
    expect(shortDay(new Date(2026, 11, 1, 12), DEC2)).not.toMatch(/2026/);
  });
});

describe("fv-ee#2: captures land in today's note where a person expects them", () => {
  const h3 = (t: string): TipTapNode => ({ type: "blockContainer", attrs: { id: t }, content: [{ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: t }] }] });
  const todo = (id: string, t = ""): TipTapNode => ({ type: "blockContainer", attrs: { id }, content: [{ type: "todoItem", attrs: { checked: false }, ...(t ? { content: [{ type: "text", text: t }] } : {}) }] });
  const para = (id: string, t = ""): TipTapNode => ({ type: "blockContainer", attrs: { id }, content: [{ type: "paragraph", ...(t ? { content: [{ type: "text", text: t }] } : {}) }] });
  const toggle: TipTapNode = { type: "blockContainer", attrs: { id: "eod-q" }, content: [{ type: "toggle", content: [{ type: "text", text: "What went well?" }] }, { type: "blockGroup", content: [para("inner")] }] };
  const template = () => [h3("Focus"), todo("f1"), todo("f2"), todo("f3"), h3("Notes"), para("n1"), h3("End of day"), toggle];
  const text = (n: TipTapNode): string => (n.text ?? "") + (n.content ?? []).map(text).join("");
  const shape = (list: TipTapNode[]) => list.map((b) => `${b.content?.[0]?.type}:${text(b.content![0])}`);

  test("to-dos fill the blank Focus to-dos, then go after the last one; notes go under Notes", () => {
    const list = template();
    placeInDailyNote(list, todo("a", "buy milk"));
    placeInDailyNote(list, para("b", "remember the umbrella"));
    placeInDailyNote(list, todo("c", "call the plumber"));
    placeInDailyNote(list, todo("d", "post the letter"));
    placeInDailyNote(list, todo("e", "book the vet"));
    placeInDailyNote(list, para("f", "the blue door"));
    expect(shape(list)).toEqual([
      "heading:Focus",
      "todoItem:buy milk",
      "todoItem:call the plumber",
      "todoItem:post the letter",
      "todoItem:book the vet",
      "heading:Notes",
      "paragraph:remember the umbrella",
      "paragraph:the blue door",
      "heading:End of day",
      "toggle:What went well?",
    ]);
  });
  test("Undo of a capture puts back the blank it filled, so capture + Undo leaves the note as it was", () => {
    const doc = { type: "doc" as const, attrs: { schemaVersion: 1 }, content: [{ type: "blockGroup", content: template() }] };
    const before = JSON.stringify(doc);
    const list = doc.content[0].content;
    const t = todo("a", "buy milk");
    const blankTodo = placeInDailyNote(list, t);
    expect(blankTodo?.attrs?.id).toBe("f1");
    const n = para("b", "remember the umbrella");
    const blankLine = placeInDailyNote(list, n);
    expect(blankLine?.attrs?.id).toBe("n1");
    takeBackBlock(doc, "b", blankLine);
    takeBackBlock(doc, "a", blankTodo);
    expect(JSON.stringify(doc)).toBe(before);
    // A capture that was inserted (no blank left) is simply removed.
    const full = [h3("Focus"), todo("x", "one"), h3("Notes")];
    const d2 = { type: "doc" as const, attrs: { schemaVersion: 1 }, content: [{ type: "blockGroup", content: full }] };
    expect(placeInDailyNote(full, todo("c", "two"))).toBeNull();
    takeBackBlock(d2, "c", null);
    expect(shape(d2.content[0].content)).toEqual(["heading:Focus", "todoItem:one", "heading:Notes"]);
  });
  test("a note without its headings takes an empty last line, else goes at the end", () => {
    const list = [para("x", "my own text"), para("y")];
    placeInDailyNote(list, todo("a", "buy milk"));
    expect(shape(list)).toEqual(["paragraph:my own text", "todoItem:buy milk"]);
    placeInDailyNote(list, para("b", "later"));
    expect(shape(list)).toEqual(["paragraph:my own text", "todoItem:buy milk", "paragraph:later"]);
  });
});
