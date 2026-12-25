/** Linking a place that only says a title (power-docs-data#13): that place, nothing else. */
import { describe, expect, test } from "vitest";
import type { TipTapDoc, TipTapNode } from "@/backend/types";
import { linkInBlock } from "./linkMention";

const block = (id: string, content: TipTapNode[], inner?: TipTapNode[]): TipTapNode => ({ type: "blockContainer", attrs: { id }, content: [{ type: "paragraph", content }, ...(inner ? [{ type: "blockGroup", content: inner }] : [])] });
const doc = (...content: TipTapNode[]): TipTapDoc => ({ type: "doc", attrs: { schemaVersion: 1 }, content: [{ type: "blockGroup", content }] });
const say = (text: string, marks?: TipTapNode["marks"]): TipTapNode => ({ type: "text", text, ...(marks ? { marks } : {}) });
const mention = { type: "mention", attrs: { kind: "page", pageId: "p" } };

describe("linkInBlock", () => {
  test("the words become a link and the rest keeps its text and style", () => {
    const bold = [{ type: "bold" }];
    const d = doc(block("a", [say("kitchen renovation")]), block("b", [say("Talked about the KITCHEN  renovation with Sam", bold)]));
    expect(linkInBlock(d, "b", "Kitchen renovation", "p")).toEqual(doc(block("a", [say("kitchen renovation")]), block("b", [say("Talked about the ", bold), mention, say(" with Sam", bold)])));
  });
  test("a nested block, and only the first place in it", () => {
    const d = doc(block("a", [say("plans")], [block("b", [say("plans and plans")])]));
    expect(linkInBlock(d, "b", "Plans", "p")).toEqual(doc(block("a", [say("plans")], [block("b", [mention, say(" and plans")])])));
  });
  test("not inside a link, not part of a word, not in a block that changed", () => {
    expect(linkInBlock(doc(block("a", [say("plans", [{ type: "link", attrs: { href: "https://a.b" } }])])), "a", "plans", "p")).toBeNull();
    expect(linkInBlock(doc(block("a", [say("masterplans")])), "a", "plans", "p")).toBeNull();
    expect(linkInBlock(doc(block("a", [say("other")])), "gone", "plans", "p")).toBeNull();
  });
});
