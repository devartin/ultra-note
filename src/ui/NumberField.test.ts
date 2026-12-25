import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { NumberField, selectsAllOnRelease, shownText } from "./NumberField";

describe("NumberField under Hide numbers", () => {
  test("a sensitive amount is masked at rest and shown while the field has focus", () => {
    expect(shownText("2,150.00", { sensitive: true, hidden: true, editing: false })).toBe("•••••");
    expect(shownText("2150", { sensitive: true, hidden: true, editing: true })).toBe("2150");
    expect(shownText("2,150.00", { sensitive: true, hidden: false, editing: false })).toBe("2,150.00");
  });

  test("plain numbers (a rate, a count) and empty fields are never masked", () => {
    expect(shownText("12", { hidden: true, editing: false })).toBe("12");
    expect(shownText("", { sensitive: true, hidden: true, editing: false })).toBe("");
  });

  test("with numbers shown the field renders the formatted value", () => {
    const html = renderToStaticMarkup(createElement(NumberField, { value: 2150, sensitive: true, onChange: () => undefined, "aria-label": "Assigned" }));
    expect(html).toContain('value="2,150"');
    expect(html).not.toContain("aria-description");
  });
});

describe("typing into a number replaces it", () => {
  const release = (gaveFocus: boolean, start: number, end: number) => selectsAllOnRelease({ gaveFocus, start, end, length: 5 });
  test("a click that gives the focus ends with the whole amount selected", () => {
    expect(release(true, 2, 2)).toBe(true); // the caret the click placed
    expect(release(true, 0, 5)).toBe(true); // already selected: the release must not undo it
  });
  test("a dragged selection and a later click are left alone", () => {
    expect(release(true, 1, 3)).toBe(false);
    expect(release(false, 2, 2)).toBe(false);
  });
});
