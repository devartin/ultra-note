/**
 * "Also mentioned in": turning the words into a link where they stand. Pure on documents, so what changes is exactly the
 * first place in one block that says the title in plain text; the words keep their formatting around it.
 */
import type { Id, TipTapDoc, TipTapNode } from "@/backend/types";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The title as whole words, in any case and with any spacing between them. */
export function saysTitle(title: string): RegExp | null {
  const words = title.trim().split(/\s+/).filter(Boolean).map(escape);
  return words.length ? new RegExp(`(?<![\\p{L}\\p{N}])${words.join("\\s+")}(?![\\p{L}\\p{N}])`, "iu") : null;
}

/** The document with that place linked, or null when it is not there any more (edited since, or inside a link or code). */
export function linkInBlock(doc: TipTapDoc, blockId: string, title: string, pageId: Id): TipTapDoc | null {
  const re = saysTitle(title);
  if (!re) return null;
  let done = false;
  const inline = (nodes: TipTapNode[]): TipTapNode[] =>
    nodes.flatMap((n) => {
      const text = n.type === "text" ? (n.text ?? "") : "";
      const hit = done || !text || n.marks?.some((m) => m.type === "link" || m.type === "code") ? null : re.exec(text);
      if (!hit) return [n];
      done = true;
      const rest = (t: string): TipTapNode[] => (t ? [{ ...n, text: t }] : []);
      return [...rest(text.slice(0, hit.index)), { type: "mention", attrs: { kind: "page", pageId } }, ...rest(text.slice(hit.index + hit[0].length))];
    });
  // Only the block's own text: the blocks nested under it have ids of their own.
  const own = (n: TipTapNode): TipTapNode => {
    if (n.type === "codeBlock" || !n.content) return n;
    return n.content.some((c) => c.type === "text") ? { ...n, content: inline(n.content) } : { ...n, content: n.content.map((c) => (done || c.type === "blockGroup" ? c : own(c))) };
  };
  const walk = (n: TipTapNode): TipTapNode => {
    if (done || !n.content) return n;
    if (n.type === "blockContainer" && n.attrs?.id === blockId) return own(n);
    return { ...n, content: n.content.map(walk) };
  };
  const out = walk(doc as unknown as TipTapNode) as unknown as TipTapDoc;
  return done ? out : null;
}
