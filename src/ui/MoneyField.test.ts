import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { MoneyField, type MoneyFieldProps } from "./MoneyField";

const shows = (p: Partial<MoneyFieldProps>) => /value="([^"]*)"/.exec(renderToStaticMarkup(createElement(MoneyField, { value: "0", currency: "USD", onChange: () => undefined, ...p })))?.[1];

describe("MoneyField", () => {
  test("shows the currency's own decimals", () => {
    expect([shows({ value: "1234.5" }), shows({ value: "1234.5", currency: "JPY" }), shows({ value: null })]).toEqual(["1,234.50", "1,235", ""]);
  });
  test("a price per share keeps its extra decimals, and no more zeros than money has", () => {
    expect([shows({ value: "0.0345", maxDecimals: 4 }), shows({ value: "12.5", maxDecimals: 4 }), shows({ value: "12", maxDecimals: 4 })]).toEqual(["0.0345", "12.50", "12.00"]);
  });
});
