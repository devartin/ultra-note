import { afterEach, describe, expect, test } from "vitest";
import { getFormatLocale, setFormatLocale } from "./format";
import { editableNumber, parseTypedNumber } from "./numberInput";
import { parseMoneyInput } from "./money";

const home = getFormatLocale();
afterEach(() => setFormatLocale(home));

describe("typed numbers", () => {
  test("a comma decimal typed in the US is a decimal, never dropped", () => {
    setFormatLocale("en-US");
    expect(["12,50", "12,5", "0,500", "1234,5"].map(parseTypedNumber)).toEqual([12.5, 12.5, 0.5, 1234.5]);
    expect(["1,234", "1,234.50", "1,234,567", "12,34,567.8", "1.234,50"].map(parseTypedNumber)).toEqual([1234, 1234.5, 1234567, 1234567.8, 1234.5]);
  });

  test("a region with a decimal comma reads its own numbers and a typed point", () => {
    setFormatLocale("de-DE");
    expect(["1.234,50", "1.234", "1234,5", "12.5", "1234.5", "1.234.567"].map(parseTypedNumber)).toEqual([1234.5, 1234, 1234.5, 12.5, 1234.5, 1234567]);
    setFormatLocale("fr-FR");
    expect(["1 234,50", "1 234,5", "1 234 567"].map(parseTypedNumber)).toEqual([1234.5, 1234.5, 1234567]);
    setFormatLocale("de-CH");
    expect(["1’234.50", "1'234.5"].map(parseTypedNumber)).toEqual([1234.5, 1234.5]);
  });

  test("signs, parentheses and currency marks", () => {
    setFormatLocale("en-US");
    expect(["$12", "-$12.5", "$-12.5", "(40)", "12−", "USD 1,200", "1.200,50 €", "Rs.500", ".5", "12.", "+3", "20%"].map(parseTypedNumber)).toEqual([12, -12.5, -12.5, -40, -12, 1200, 1200.5, 500, 0.5, 12, 3, 20]);
  });

  test("what is not one number is refused", () => {
    setFormatLocale("en-US");
    expect(["", "abc", "-", "3/4", "5-7", "1 2", "12abc3", "1,2,3", "1.2.3", "1,234,5"].map(parseTypedNumber)).toEqual(Array(10).fill(null));
  });

  test("thousands and millions in an amount of money", () => {
    setFormatLocale("en-US");
    expect(["90k", "$1.5M", "90 k", "12 USD", "12 kr", "0.1", "(40)"].map(parseMoneyInput)).toEqual(["90000", "1500000", "90000", "12", "12", "0.1", "-40"]);
    expect(parseMoneyInput("3/4")).toBeNull();
  });
});

describe("the text a number is edited as", () => {
  const values = [0, 5e-7, 0.1, 1234.5, -1234.56, 90000, 123456789.12345678, 1e15];
  test.each(["en-US", "de-DE", "fr-FR", "de-CH", "en-IN", "sv-SE", "pt-BR", "ar-EG", "fa-IR", "hi-IN"])("reads back as the same number (%s)", (locale) => {
    setFormatLocale(locale);
    expect(values.map((v) => parseTypedNumber(editableNumber(v)))).toEqual(values);
    expect(editableNumber(5e-7)).not.toMatch(/e/i);
  });
});
