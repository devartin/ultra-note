/** Dates in the region's own words and order (new-busy 4: "Umsatzsteuer vorbereiten 10.01.2027" was a task without a day). */
import { afterEach, describe, expect, test } from "vitest";
import { parseCapture } from "@/features/search/capture";
import { getFormatLocale, setFormatLocale } from "./format";
import { inEnglish } from "./localWords";
import { describeRecurrence, parseNatural } from "./nlp";

const REF = new Date(2026, 11, 24, 9, 0); // a Thursday
const was = getFormatLocale();
afterEach(() => setFormatLocale(was));
const iso = (d?: Date) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : null);
const read = (t: string, locale = "de-DE") => {
  const r = parseNatural(t, REF, { dayFirst: true, locale });
  return [r.title, iso(r.start), ...(r.hasTime ? [r.start!.getHours()] : []), ...(r.recurrence ? [describeRecurrence(r.recurrence)] : [])];
};
/** Home's field: a plain sentence. */
const home = (t: string, locale = "de-DE") => {
  setFormatLocale(locale);
  const c = parseCapture(t, REF, { plain: true, dayFirst: true });
  return c?.kind === "task" ? [c.title, iso(c.due)] : c;
};

describe("numbers", () => {
  test("on Home, a day in numbers at the end is the day of the task", () => {
    for (const t of ["10.01.2027", "10.01.", "10.1.27", "10/01/2027", "10/1"]) expect(home(`Umsatzsteuer vorbereiten ${t}`), t).toEqual(["Umsatzsteuer vorbereiten", "2027-01-10"]);
    expect(home("Geschenke 24.12.")).toEqual(["Geschenke", "2026-12-24"]);
    expect(home("Geschenke am 26.12.")).toEqual(["Geschenke", "2026-12-26"]);
  });
  test("the region's order", () => {
    setFormatLocale("en-US");
    expect(parseCapture("Taxes 10/01/2027", REF, { plain: true, dayFirst: false })).toMatchObject({ title: "Taxes", due: new Date(2027, 9, 1, 12) });
  });
  test("what is not a day stays in the title", () => {
    for (const t of ["Read section 3.2.", "Release 2.4.1", "Buy 1/2 pound of butter", "Fix ratio 40/60", "Call 24.12.55.10"]) expect(home(t), t).toEqual([t, null]);
  });
});

describe("words", () => {
  test("German", () => {
    expect(read("Rechnung an Nordlicht schicken morgen")).toEqual(["Rechnung an Nordlicht schicken", "2026-12-25"]);
    expect(read("Müll rausbringen jeden Montag")).toEqual(["Müll rausbringen", "2026-12-28", "Every Monday"]);
    expect(read("Zahnarzt am 5. Januar um 15 Uhr")).toEqual(["Zahnarzt", "2027-01-05", 15]);
    expect(read("Angebot bis Freitag")).toEqual(["Angebot", "2026-12-25"]);
    expect(read("Steuer übermorgen")).toEqual(["Steuer", "2026-12-26"]);
    expect(read("Anruf 10. März 2027")).toEqual(["Anruf", "2027-03-10"]);
    expect(home("Rechnung an Nordlicht schicken morgen")).toEqual(["Rechnung an Nordlicht schicken", "2026-12-25"]);
    expect(home("Müll jeden Montag")).toEqual(["Müll", "2026-12-28"]);
    expect(home("Miete heute")).toEqual(["Miete", "2026-12-24"]);
  });
  test("English still works there, and short words are only words", () => {
    expect(home("call the bank tomorrow")).toEqual(["call the bank", "2026-12-25"]);
    expect(read("friday 15:00 call")).toEqual(["call", "2026-12-25", 15]);
    for (const t of ["So machen wir das", "Do the dishes", "Mai Tai kaufen", "Guten Morgen sagen"]) expect(read(t), t).toEqual([t, null]);
  });
  test("other regions", () => {
    expect(read("Dentiste mardi", "fr-FR")).toEqual(["Dentiste", "2026-12-29"]);
    expect(read("Dentiste le 5 janvier", "fr-FR")).toEqual(["Dentiste", "2027-01-05"]);
    expect(read("Dentista 5 de enero", "es-ES")).toEqual(["Dentista", "2027-01-05"]);
    expect(read("Basura cada lunes", "es-MX")).toEqual(["Basura", "2026-12-28", "Every Monday"]);
    expect(read("Dentista domani", "it-IT")).toEqual(["Dentista", "2026-12-25"]);
    expect(read("Tandarts 5 maart", "nl-NL")).toEqual(["Tandarts", "2027-03-05"]);
    expect(read("Dentysta 10 stycznia", "pl-PL")).toEqual(["Dentysta", "2027-01-10"]);
    expect(read("Tandläkare varje måndag", "sv-SE")).toEqual(["Tandläkare", "2026-12-28", "Every Monday"]);
  });
  test("the marked words are the ones that were typed", () => {
    const t = "Rechnung übermorgen schicken #kunden";
    const r = parseNatural(t, REF, { locale: "de-DE" });
    expect(r.spans.map((s) => t.slice(s.index, s.index + s.length).trim())).toEqual(["übermorgen", "#kunden"]);
    expect(r.title).toBe("Rechnung schicken");
    expect(inEnglish("call the bank tomorrow", "en-US")).toBeNull();
    expect(inEnglish("morgen", "en-GB")).toBeNull();
  });
});
