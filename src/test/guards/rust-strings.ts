/**
 * String literals of a Rust source file with where they sit: the 1-based line and whether they are the message of a
 * log macro (`tracing::warn!(…)`, `error!(…)`…), which only reaches the log, never the screen. Comments, char
 * literals and `#[cfg(test)]` items are skipped exactly as `rustStrings` (emoji-rules.ts) skips them.
 */
import { lexAt, skipItem } from './emoji-rules';

export interface RustString {
  text: string;
  line: number;
  /** The literal is an argument of a log macro (tracing / log). */
  inLog: boolean;
}

/** A log macro call still open at the end of the statement text before a literal. */
const LOG_CALL = /\b(?:tracing::|log::)?(?:error|warn|info|debug|trace)!\s*\(/g;

function openLogCall(statement: string): boolean {
  let last = -1;
  for (const m of statement.matchAll(LOG_CALL)) last = m.index + m[0].length;
  if (last < 0) return false;
  let depth = 1;
  for (const c of statement.slice(last)) {
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return false;
  }
  return true;
}

export function rustStringSpans(src: string): RustString[] {
  const out: RustString[] = [];
  const n = src.length;
  let i = 0;
  let line = 1;
  let lineAt = 0;
  /** Start of the current statement: just after the last `;`, `{` or `}` outside literals and comments. */
  let stmt = 0;
  const lineOf = (pos: number) => {
    for (; lineAt < pos; lineAt++) if (src[lineAt] === '\n') line++;
    return line;
  };
  while (i < n) {
    if (src[i] === '#') {
      if (src.startsWith('#![cfg(test)]', i)) break;
      if (src.startsWith('#[cfg(test)]', i)) {
        i = skipItem(src, i + '#[cfg(test)]'.length);
        stmt = i;
        continue;
      }
    }
    const lx = lexAt(src, i);
    if (lx) {
      // String literals only: char literals ('x') and comments carry no copy.
      if (lx.text !== undefined && src[i] !== "'") {
        out.push({ text: lx.text, line: lineOf(i), inLog: openLogCall(src.slice(stmt, i)) });
      }
      i = lx.end;
      continue;
    }
    if (src[i] === ';' || src[i] === '{' || src[i] === '}') stmt = i + 1;
    i++;
  }
  return out;
}
