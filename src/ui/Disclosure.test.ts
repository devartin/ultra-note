/**
 * The kit disclosure (MOT-11): an open Collapse renders its body in the 160ms grid-rows container; a closed one
 * renders nothing (it unmounts after its collapse); the caret carries data-open for the 120ms rotation.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { Caret, Collapse } from "./Disclosure";

describe("Collapse and Caret", () => {
  test("open: the body is inside .emp-collapse > .emp-collapse-inner, not closed", () => {
    const html = renderToStaticMarkup(createElement(Collapse, { open: true }, createElement("p", null, "Rows")));
    expect(html).toContain('class="emp-collapse"');
    expect(html).toContain('<div class="emp-collapse-inner"><p>Rows</p></div>');
    expect(html).not.toContain("data-closed");
  });

  test("closed from the start: nothing is mounted (unless keepMounted)", () => {
    expect(renderToStaticMarkup(createElement(Collapse, { open: false }, "Rows"))).toBe("");
    const kept = renderToStaticMarkup(createElement(Collapse, { open: false, keepMounted: true }, "Rows"));
    expect(kept).toContain('data-closed=""');
    expect(kept).toContain("inert");
  });

  test("the caret turns with data-open", () => {
    expect(renderToStaticMarkup(createElement(Caret, { open: true }))).toContain('data-open=""');
    expect(renderToStaticMarkup(createElement(Caret, { open: false }))).not.toContain("data-open");
  });
});
