//! TipTap → Markdown export (SPEC §17.5 "Export").
//!
//! CommonMark/GFM output: headings, lists and to-dos with nesting, quotes, `> [!note]` callouts, fenced code with
//! its language, `$$` math, GFM tables, images and files through the resolver's asset hrefs, page links as
//! relative links. Inline databases and embedded spreadsheets that are part of the export become links to their
//! files; other EMP-only blocks (`chart`, `kpi`, `watchlist`, `toc`, or a database outside the export) export as a
//! fenced block with the `emp-block` info string carrying the whole block (its `blockContainer`, nested blocks
//! included) as JSON, which is what the Markdown importer turns back into the block: re-import is lossless.

use serde_json::Value;

use super::PageResolver;
use super::walk::inline_text;
use crate::model::{TipTapDoc, TipTapNode};

/// Renders a document as Markdown.
#[must_use]
pub fn to_markdown(doc: &TipTapDoc, resolver: &dyn PageResolver) -> String {
    let mut out = String::new();
    for g in &doc.content {
        render_group(g, resolver, "", false, &mut out);
    }
    while out.ends_with("\n\n") {
        out.pop();
    }
    out
}

fn is_list_item(kind: &str) -> bool {
    matches!(kind, "bulletItem" | "numberedItem" | "todoItem" | "toggle")
}

/// Renders the blocks of a group; returns whether the last line written belongs to a list item. `under_item`: the
/// group is nested under a list item, so it starts right after the item's line.
fn render_group(
    group: &TipTapNode,
    r: &dyn PageResolver,
    indent: &str,
    under_item: bool,
    out: &mut String,
) -> bool {
    let mut n_index = 0u64;
    // A paragraph straight under an item's line would be read as more of the item's text: it needs the blank line too.
    let mut after_list = under_item;
    for c in group.children() {
        if c.kind != "blockContainer" {
            continue;
        }
        let mut parts = c.children().iter();
        let Some(content) = parts.next() else {
            continue;
        };
        if content.kind == "numberedItem" {
            n_index += 1;
        } else {
            n_index = 0;
        }
        let list = is_list_item(&content.kind);
        // Anything but another item straight after a list would be read as part of its last item (CommonMark lazy
        // continuation): a paragraph or a table needs the blank line between them.
        if after_list && !list && !out.is_empty() && !out.ends_with("\n\n") {
            out.push('\n');
        }
        let fenced = render_block(c, content, r, indent, n_index, out);
        after_list = list;
        if fenced {
            // The fence carries the block's nested blocks too.
            continue;
        }
        // Nested blocks start where the item's text does: two spaces under "- ", the marker's width under "1. " or
        // "10. " (fewer would end the numbered item, and its blocks would come back after it).
        let width = if content.kind == "numberedItem" {
            format!("{}. ", n_index.max(1)).len()
        } else {
            2
        };
        let child_indent = format!("{indent}{}", " ".repeat(width));
        for g in parts.filter(|p| p.kind == "blockGroup") {
            after_list |= render_group(g, r, &child_indent, list, out);
        }
    }
    after_list
}

fn push_lines(out: &mut String, indent: &str, prefix: &str, text: &str) {
    let mut first = true;
    for line in text.split('\n') {
        out.push_str(indent);
        if first {
            out.push_str(prefix);
            first = false;
        } else {
            out.push_str(&" ".repeat(prefix.chars().count()));
        }
        out.push_str(line);
        out.push('\n');
    }
}

/// Renders one block's content node; returns true when the whole block (`block`, its container) was written as an
/// `emp-block` fence, nested blocks included.
fn render_block(
    block: &TipTapNode,
    content: &TipTapNode,
    r: &dyn PageResolver,
    indent: &str,
    n_index: u64,
    out: &mut String,
) -> bool {
    // Text lines that would start a block (a list item, a rule, a setext underline) say so with a backslash.
    let inline = || escape_line_starts(&render_inline(content, r));
    match content.kind.as_str() {
        "paragraph" => {
            push_lines(out, indent, "", &inline());
            out.push('\n');
        }
        "heading" => {
            let level = content
                .attr("level")
                .and_then(Value::as_u64)
                .unwrap_or(1)
                .clamp(1, 3);
            push_lines(
                out,
                indent,
                &format!("{} ", "#".repeat(level as usize)),
                &inline(),
            );
            out.push('\n');
        }
        "bulletItem" | "toggle" => push_lines(out, indent, "- ", &inline()),
        "numberedItem" => push_lines(out, indent, &format!("{}. ", n_index.max(1)), &inline()),
        "todoItem" => {
            let checked = content.attr("checked").and_then(Value::as_bool) == Some(true);
            push_lines(
                out,
                indent,
                if checked { "- [x] " } else { "- [ ] " },
                &inline(),
            );
        }
        "quote" => {
            push_lines(out, indent, "> ", &inline().replace('\n', "\n> "));
            out.push('\n');
        }
        "callout" => {
            out.push_str(indent);
            out.push_str("> [!note]\n");
            push_lines(out, indent, "> ", &inline().replace('\n', "\n> "));
            out.push('\n');
        }
        "codeBlock" => {
            let lang = content
                .attr_str("language")
                .filter(|l| *l != "plain")
                .unwrap_or("");
            let code = inline_text(content);
            let fence = fence_for(&code);
            push_lines(out, indent, "", &format!("{fence}{lang}\n{code}\n{fence}"));
            out.push('\n');
        }
        "divider" => {
            push_lines(out, indent, "", "---");
            out.push('\n');
        }
        "mathBlock" => {
            push_lines(
                out,
                indent,
                "",
                &format!("$$\n{}\n$$", content.attr_str("latex").unwrap_or("")),
            );
            out.push('\n');
        }
        "image" => {
            let id = content.attr_str("assetId").unwrap_or("");
            let href = r.asset_href(id).unwrap_or_else(|| format!("assets/{id}"));
            let alt = escape(content.attr_str("caption").unwrap_or(""));
            push_lines(out, indent, "", &format!("![{alt}]({})", url(&href)));
            out.push('\n');
        }
        "file" => {
            let id = content.attr_str("assetId").unwrap_or("");
            let href = r.asset_href(id).unwrap_or_else(|| format!("assets/{id}"));
            let name = href.rsplit('/').next().unwrap_or("file").to_owned();
            push_lines(
                out,
                indent,
                "",
                &format!("[{}]({})", escape(&name), url(&href)),
            );
            out.push('\n');
        }
        "pageRef" | "pageLink" => {
            let id = content.attr_str("pageId").unwrap_or("");
            push_lines(out, indent, "", &page_link(id, r));
            out.push('\n');
        }
        "table" => {
            render_table(content, r, indent, out);
            out.push('\n');
        }
        "columnList" => {
            for col in content.children() {
                for g in col.children() {
                    if render_group(g, r, indent, false, out) {
                        out.push('\n');
                    }
                }
            }
        }
        "databaseView" | "sheetEmbed"
            if {
                let id = content
                    .attr_str("databaseId")
                    .or_else(|| content.attr_str("workbookId"))
                    .unwrap_or("");
                r.title(id).is_some() && r.href(id).is_some()
            } =>
        {
            // An inline database or embedded spreadsheet that is part of the export: a link to its file.
            let id = content
                .attr_str("databaseId")
                .or_else(|| content.attr_str("workbookId"))
                .unwrap_or("");
            let title = r
                .title(id)
                .filter(|t| !t.trim().is_empty())
                .unwrap_or_else(|| {
                    if content.kind == "databaseView" {
                        "Database".into()
                    } else {
                        "Spreadsheet".into()
                    }
                });
            let href = r.href(id).unwrap_or_default();
            push_lines(
                out,
                indent,
                "",
                &format!("[{}]({})", escape(&title), url(&href)),
            );
            out.push('\n');
        }
        "databaseView" | "sheetEmbed"
            if {
                let id = content
                    .attr_str("databaseId")
                    .or_else(|| content.attr_str("workbookId"))
                    .unwrap_or("");
                !id.is_empty() && r.title(id).is_some()
            } =>
        {
            // A database or spreadsheet that is not part of the export: a readable link to it (ED-14), not JSON.
            let id = content
                .attr_str("databaseId")
                .or_else(|| content.attr_str("workbookId"))
                .unwrap_or("");
            push_lines(out, indent, "", &page_link(id, r));
            out.push('\n');
        }
        _ => {
            // EMP-only blocks: the whole block as lossless fenced JSON (the importer reads a `blockContainer`).
            let body = serde_json::to_string(block).unwrap_or_default();
            push_lines(out, indent, "", &format!("```emp-block\n{body}\n```"));
            out.push('\n');
            return true;
        }
    }
    false
}

fn fence_for(code: &str) -> String {
    let mut n = 3;
    while code.contains(&"`".repeat(n)) {
        n += 1;
    }
    "`".repeat(n)
}

fn render_table(t: &TipTapNode, r: &dyn PageResolver, indent: &str, out: &mut String) {
    let rows: Vec<Vec<String>> = t
        .children()
        .iter()
        .map(|row| {
            row.children()
                .iter()
                .map(|cell| {
                    escape_pipes(&render_inline(cell, r))
                        .replace("\\\n", "<br>")
                        .replace('\n', "<br>")
                })
                .collect()
        })
        .collect();
    let cols = rows.iter().map(Vec::len).max().unwrap_or(0);
    if cols == 0 {
        return;
    }
    for (i, row) in rows.iter().enumerate() {
        let mut cells = row.clone();
        cells.resize(cols, String::new());
        push_lines(out, indent, "", &format!("| {} |", cells.join(" | ")));
        if i == 0 {
            push_lines(out, indent, "", &format!("|{}", " --- |".repeat(cols)));
        }
    }
}

/// `|` that `escape` did not already escape (code spans, link targets) inside a table cell.
fn escape_pipes(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut backslashes = 0usize;
    for ch in s.chars() {
        if ch == '|' && backslashes.is_multiple_of(2) {
            out.push('\\');
        }
        backslashes = if ch == '\\' { backslashes + 1 } else { 0 };
        out.push(ch);
    }
    out
}

fn page_link(id: &str, r: &dyn PageResolver) -> String {
    match (r.title(id), r.href(id)) {
        (Some(title), Some(h)) => format!("[{}]({})", escape(&title), url(&h)),
        // A page outside the export whose title is known: its name, linked the way Ultranote resolves on import.
        (Some(title), None) if !id.is_empty() => format!(
            "[{}](emp://page/{id})",
            escape(if title.trim().is_empty() {
                "Untitled"
            } else {
                &title
            })
        ),
        (Some(title), None) => escape(&title),
        // A page outside the export: keep a link Ultranote can resolve when the file is imported again.
        (None, _) if !id.is_empty() => format!("[Linked page](emp://page/{id})"),
        (None, _) => String::new(),
    }
}

fn url(href: &str) -> String {
    href.replace(' ', "%20")
        .replace('(', "%28")
        .replace(')', "%29")
}

/// Escapes what would start a block at the start of each line of rendered text: a bullet (`- `, `+ `, a lone `-`),
/// an ordered item (`1. `, `2) `), a thematic break (`---`, `- - -`) or a setext underline (`===`, `---`), so a
/// paragraph such as "Steps:⏎1. first" or "Rule⏎---" reads back as the same text (fix round 2B). `escape` covers
/// the other block starts (`#`, `>`, fences, tables, HTML) wherever they are. Spaces or a tab leading a line would be
/// dropped on import (or start a code block): the first of them is written as a character reference (`&#32;`,
/// `&#9;`), which keeps them all and is no block start (fix round 2B r2).
fn escape_line_starts(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 4);
    for (i, line) in text.split('\n').enumerate() {
        if i > 0 {
            out.push('\n');
        }
        let rest = line.trim_start_matches([' ', '\t']);
        let (lead, rest) = line.split_at(line.len() - rest.len());
        if let Some(first) = lead.chars().next() {
            out.push_str(if first == '\t' { "&#9;" } else { "&#32;" });
            out.push_str(&lead[1..]);
            out.push_str(rest);
            continue;
        }
        let b = rest.as_bytes();
        let ends_marker = |at: usize| b.get(at).is_none_or(|c| matches!(c, b' ' | b'\t'));
        let digits = b.iter().take_while(|c| c.is_ascii_digit()).count();
        let at = match b.first() {
            Some(b'-' | b'+') if ends_marker(1) => Some(0),
            Some(b'-') if rest.bytes().all(|c| matches!(c, b'-' | b' ' | b'\t')) => Some(0),
            Some(b'=') if rest.trim_end().bytes().all(|c| c == b'=') => Some(0),
            Some(b'0'..=b'9')
                if matches!(b.get(digits), Some(b'.' | b')')) && ends_marker(digits + 1) =>
            {
                Some(digits)
            }
            _ => None,
        };
        match at {
            Some(k) => {
                out.push_str(&rest[..k]);
                out.push('\\');
                out.push_str(&rest[k..]);
            }
            None => out.push_str(rest),
        }
    }
    out
}

/// Whether `rest` (the text after a `&`) starts like a character reference (`amp;`, `#32;`, `#x2192;`), which
/// Markdown would read as the character it names.
fn starts_reference(rest: &str) -> bool {
    let b = rest.as_bytes();
    let run = |from: usize, ok: fn(&u8) -> bool| {
        b[from.min(b.len())..].iter().take_while(|c| ok(c)).count()
    };
    let (start, len) = match b.first() {
        Some(b'#') if matches!(b.get(1), Some(b'x' | b'X')) => (2, run(2, u8::is_ascii_hexdigit)),
        Some(b'#') => (1, run(1, u8::is_ascii_digit)),
        Some(c) if c.is_ascii_alphabetic() => (0, run(0, u8::is_ascii_alphanumeric)),
        _ => return false,
    };
    len > 0 && len <= 32 && b.get(start + len) == Some(&b';')
}

/// Escapes Markdown punctuation in plain text, and a `&` that would start a character reference (fix round 2B r2).
#[must_use]
pub fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for (i, ch) in text.char_indices() {
        if matches!(
            ch,
            '\\' | '`' | '*' | '_' | '[' | ']' | '<' | '>' | '#' | '|' | '~' | '$'
        ) || (ch == '&' && starts_reference(&text[i + 1..]))
        {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

/// Runs of text with the same marks as one text: the run is escaped and marked once (`**Total: \$6**`, not each
/// piece in its own `**…**`), as an import splits text where the source escaped a character (fix round 2B r2).
fn merged_text(nodes: &[TipTapNode]) -> Vec<TipTapNode> {
    let marks = |n: &TipTapNode| n.marks.clone().unwrap_or_default();
    let mut out: Vec<TipTapNode> = Vec::with_capacity(nodes.len());
    for n in nodes {
        if n.kind == "text"
            && let Some(prev) = out.last_mut()
            && prev.kind == "text"
            && marks(prev) == marks(n)
        {
            let mut t = prev.text.take().unwrap_or_default();
            t.push_str(n.text.as_deref().unwrap_or(""));
            prev.text = Some(t);
            continue;
        }
        out.push(n.clone());
    }
    out
}

/// Renders a block's inline content. A hard break is a backslash at the end of its line, so one right after another
/// (or before a line of spaces) keeps the paragraph whole; breaks with nothing before or after them are left out, as
/// Markdown has no way to write them (fix round 2B r2).
fn render_inline(node: &TipTapNode, r: &dyn PageResolver) -> String {
    let mut s = String::new();
    let mut breaks = 0usize;
    for c in &merged_text(node.children()) {
        let piece = match c.kind.as_str() {
            "text" => {
                let raw = c.text.as_deref().unwrap_or("");
                let mut t = if c
                    .marks
                    .as_ref()
                    .is_some_and(|m| m.iter().any(|m| m.kind == "code"))
                {
                    let fence = if raw.contains('`') { "``" } else { "`" };
                    format!("{fence}{raw}{fence}")
                } else {
                    escape(raw)
                };
                if let Some(marks) = &c.marks {
                    for m in marks {
                        t = match m.kind.as_str() {
                            "bold" => format!("**{t}**"),
                            "italic" => format!("*{t}*"),
                            "strike" => format!("~~{t}~~"),
                            "underline" => format!("<u>{t}</u>"),
                            "link" => {
                                let href = m
                                    .attrs
                                    .as_ref()
                                    .and_then(|a| a.get("href"))
                                    .and_then(Value::as_str)
                                    .unwrap_or("");
                                let href = match super::parse_internal_href(href) {
                                    Some((id, _)) => r.href(&id).unwrap_or_else(|| href.to_owned()),
                                    None => href.to_owned(),
                                };
                                format!("[{t}]({})", url(&href))
                            }
                            _ => t,
                        };
                    }
                }
                t
            }
            "hardBreak" => {
                breaks += 1;
                continue;
            }
            "mention" => match c.attr_str("kind") {
                Some("date") => {
                    let d = c
                        .attr("date")
                        .and_then(|d| d.get("start"))
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    format!("@{d}")
                }
                _ => page_link(c.attr_str("pageId").unwrap_or(""), r),
            },
            "emoji" => c.attr_str("native").unwrap_or("").to_owned(),
            "mathInline" => format!("${}$", c.attr_str("latex").unwrap_or("")),
            _ => String::new(),
        };
        if piece.is_empty() {
            continue;
        }
        let before = std::mem::take(&mut breaks);
        if !s.is_empty() {
            for _ in 0..before {
                s.push_str("\\\n");
            }
        }
        s.push_str(&piece);
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::NoResolver;
    use crate::doc::schema::container;
    use crate::model::TipTapMark;
    use serde_json::json;

    fn t(s: &str) -> TipTapNode {
        TipTapNode::text(s)
    }

    #[test]
    fn renders_common_blocks() {
        let mut bold = t("bold");
        bold.marks = Some(vec![TipTapMark {
            kind: "bold".into(),
            attrs: None,
        }]);
        let blocks = vec![
            container(
                TipTapNode::new("heading")
                    .with_attr("level", json!(2))
                    .with_content(vec![t("Title")]),
                None,
            )
            .unwrap(),
            container(
                TipTapNode::new("paragraph").with_content(vec![t("Some "), bold, t(" text *x*")]),
                None,
            )
            .unwrap(),
            container(
                TipTapNode::new("bulletItem").with_content(vec![t("one")]),
                Some(vec![
                    container(
                        TipTapNode::new("bulletItem").with_content(vec![t("nested")]),
                        None,
                    )
                    .unwrap(),
                ]),
            )
            .unwrap(),
            container(
                TipTapNode::new("todoItem")
                    .with_attr("checked", json!(true))
                    .with_content(vec![t("done")]),
                None,
            )
            .unwrap(),
            container(
                TipTapNode::new("numberedItem").with_content(vec![t("a")]),
                None,
            )
            .unwrap(),
            container(
                TipTapNode::new("numberedItem").with_content(vec![t("b")]),
                None,
            )
            .unwrap(),
            container(
                TipTapNode::new("codeBlock")
                    .with_attr("language", json!("rust"))
                    .with_content(vec![t("fn main() {}")]),
                None,
            )
            .unwrap(),
            container(TipTapNode::new("divider"), None).unwrap(),
            container(
                TipTapNode::new("kpi").with_attr("label", json!("Net")),
                None,
            )
            .unwrap(),
        ];
        let md = to_markdown(&TipTapDoc::from_blocks(blocks), &NoResolver);
        assert!(md.starts_with("## Title\n"));
        assert!(md.contains("Some **bold** text \\*x\\*"));
        assert!(md.contains("- one\n  - nested\n"));
        assert!(md.contains("- [x] done"));
        assert!(md.contains("1. a\n2. b\n"));
        assert!(md.contains("```rust\nfn main() {}\n```"));
        assert!(md.contains("---"));
        // The fence carries the whole block (its container), which is what the importer reads back.
        assert!(
            md.contains("```emp-block\n{\"type\":\"blockContainer\"")
                && md.contains(
                    "\"content\":[{\"type\":\"kpi\",\"attrs\":{\"label\":\"Net\"}}]}\n```"
                ),
            "{md}"
        );
    }

    #[test]
    fn a_list_ends_before_the_next_paragraph() {
        let item = |kind: &str, text: &str, children: Option<Vec<TipTapNode>>| {
            container(TipTapNode::new(kind).with_content(vec![t(text)]), children).unwrap()
        };
        let blocks = vec![
            item("numberedItem", "first", None),
            item("numberedItem", "second", None),
            item("paragraph", "After the list", None),
            item(
                "paragraph",
                "Parent",
                Some(vec![item("bulletItem", "nested", None)]),
            ),
            item("paragraph", "Next", None),
            item("todoItem", "order seeds", None),
            item("bulletItem", "same list", None),
        ];
        let md = to_markdown(&TipTapDoc::from_blocks(blocks), &NoResolver);
        assert!(
            md.contains("1. first\n2. second\n\nAfter the list\n"),
            "{md}"
        );
        assert!(md.contains("  - nested\n\nNext\n"), "{md}");
        assert!(md.ends_with("- [ ] order seeds\n- same list\n"), "{md}");
        assert!(!md.contains("\n\n\n"), "{md}");
    }

    /// What is nested under a numbered item (a sub-list, a chart) comes back under it after export and re-import.
    #[test]
    fn blocks_under_a_numbered_item_stay_under_it() {
        use crate::import::markdown::{MdOptions, NoResolve, convert};
        let item = |kind: &str, text: &str, children: Option<Vec<TipTapNode>>| {
            container(TipTapNode::new(kind).with_content(vec![t(text)]), children).unwrap()
        };
        let chart = container(TipTapNode::new("toc"), None).unwrap();
        let blocks = vec![
            item(
                "numberedItem",
                "first",
                Some(vec![item("bulletItem", "inner", None), chart]),
            ),
            item("numberedItem", "second", None),
        ];
        let md = to_markdown(&TipTapDoc::from_blocks(blocks), &NoResolver);
        let back = convert(&md, MdOptions::default(), &mut NoResolve).unwrap();
        let top = back.doc.content[0].children();
        let kinds: Vec<&str> = top
            .iter()
            .filter_map(|c| c.children().first().map(|n| n.kind.as_str()))
            .collect();
        assert_eq!(kinds, vec!["numberedItem", "numberedItem"], "{md}");
        let under: Vec<&str> = top[0]
            .children()
            .get(1)
            .map(TipTapNode::children)
            .unwrap_or_default()
            .iter()
            .filter_map(|c| c.children().first().map(|n| n.kind.as_str()))
            .collect();
        assert_eq!(under, vec!["bulletItem", "toc"], "{md}");
    }

    /// A paragraph of its own under a list item comes back under the item, not merged into the item's text: it is
    /// written after a blank line, as a block nested under an item that follows another block (a sub-list after a
    /// chart) stays under the item.
    #[test]
    fn a_paragraph_under_an_item_stays_a_block_under_it() {
        use crate::import::markdown::{MdOptions, NoResolve, convert};
        let item = |kind: &str, text: &str, children: Option<Vec<TipTapNode>>| {
            container(TipTapNode::new(kind).with_content(vec![t(text)]), children).unwrap()
        };
        let blocks = vec![
            item(
                "numberedItem",
                "Step 9",
                Some(vec![item("paragraph", "Note under nine", None)]),
            ),
            item(
                "numberedItem",
                "Step 10",
                Some(vec![
                    container(TipTapNode::new("toc"), None).unwrap(),
                    item("bulletItem", "Sub after the block", None),
                ]),
            ),
            item("paragraph", "After", None),
        ];
        let md = to_markdown(&TipTapDoc::from_blocks(blocks), &NoResolver);
        assert!(md.contains("1. Step 9\n\n   Note under nine\n"), "{md}");
        assert!(!md.contains("\n\n\n"), "{md}");
        let back = convert(&md, MdOptions::default(), &mut NoResolve).unwrap();
        let top = back.doc.content[0].children();
        let kinds = |c: &TipTapNode| -> Vec<String> {
            c.children()
                .get(1)
                .map(TipTapNode::children)
                .unwrap_or_default()
                .iter()
                .filter_map(|k| k.children().first().map(|n| n.kind.clone()))
                .collect()
        };
        assert_eq!(top.len(), 3, "{md}");
        assert_eq!(
            crate::doc::walk::inline_text(&top[0].children()[0]),
            "Step 9",
            "{md}"
        );
        assert_eq!(kinds(&top[0]), vec!["paragraph"], "{md}");
        assert_eq!(kinds(&top[1]), vec!["toc", "bulletItem"], "{md}");
    }

    /// Chart, key number, watchlist and contents blocks come back as themselves after export and re-import, not as
    /// a code block of JSON (review r3): the fence carries the whole block, which the importer reads. Nested in a
    /// list it comes back in the list; a block written under it comes back once (inside the fence, not again).
    #[test]
    fn emp_blocks_round_trip_through_markdown_import() {
        use crate::import::markdown::{MdOptions, NoResolve, convert};
        let chart = TipTapNode::new("chart")
            .with_attr(
                "source",
                json!({"kind": "sheet", "workbookId": "01a2361a-7df0-72a5-a447-726f028c014f", "range": "Data!A1:B3"}),
            )
            .with_attr("spec", json!({"type": "bar", "x": {"prop": "$created"}, "y": [{"agg": "sum"}]}));
        let para = |text: &str| {
            container(
                TipTapNode::new("paragraph").with_content(vec![t(text)]),
                None,
            )
            .unwrap()
        };
        let blocks = vec![
            para("Before"),
            container(chart.clone(), Some(vec![para("under the chart")])).unwrap(),
            container(
                TipTapNode::new("kpi").with_attr("label", json!("Net")),
                None,
            )
            .unwrap(),
            container(
                TipTapNode::new("watchlist").with_attr("watchlistId", json!("w1")),
                None,
            )
            .unwrap(),
            container(TipTapNode::new("toc"), None).unwrap(),
            container(
                TipTapNode::new("bulletItem").with_content(vec![t("Item")]),
                Some(vec![container(chart.clone(), None).unwrap()]),
            )
            .unwrap(),
            para("After"),
        ];
        let md = to_markdown(&TipTapDoc::from_blocks(blocks), &NoResolver);
        assert!(
            md.contains("```emp-block\n{\"type\":\"blockContainer\""),
            "{md}"
        );
        assert!(
            !md.contains("under the chart\n"),
            "nested blocks travel inside the fence: {md}"
        );
        let back = convert(&md, MdOptions::default(), &mut NoResolve).unwrap();
        let top = back.doc.content[0].children();
        let kinds: Vec<&str> = top
            .iter()
            .filter_map(|c| c.children().first().map(|n| n.kind.as_str()))
            .collect();
        // The chart keeps no children (the schema lifts them out), so the block under it follows it, once.
        assert_eq!(
            kinds,
            vec![
                "paragraph",
                "chart",
                "paragraph",
                "kpi",
                "watchlist",
                "toc",
                "bulletItem",
                "paragraph"
            ]
        );
        assert_eq!(top[1].children()[0].attrs, chart.attrs);
        assert_eq!(
            crate::doc::walk::inline_text(&top[2].children()[0]),
            "under the chart"
        );
        assert_eq!(top[4].children()[0].attr_str("watchlistId"), Some("w1"));
        let in_list = top[6]
            .children()
            .get(1)
            .map(TipTapNode::children)
            .unwrap_or_default();
        assert_eq!(in_list.len(), 1, "the chart in the list comes back in it");
        assert_eq!(in_list[0].children()[0].kind, "chart");
        assert_eq!(in_list[0].children()[0].attrs, chart.attrs);
    }

    #[test]
    fn line_starts_that_would_start_a_block_are_escaped_and_round_trip() {
        // docs-2a2-r3#1: a hard break followed by "- milk", "1. first", "---" or "===", or a paragraph that starts with a
        // marker, reads back as the same text, not as a list, a rule or a setext heading.
        let br = TipTapNode::new("hardBreak");
        let para = |nodes: Vec<TipTapNode>| {
            container(TipTapNode::new("paragraph").with_content(nodes), None).unwrap()
        };
        let texts = [
            vec![t("Shopping:"), br.clone(), t("- milk")],
            vec![t("Steps:"), br.clone(), t("1. first")],
            vec![t("Rule"), br.clone(), t("---")],
            vec![t("1. literal start")],
            vec![t("- literal dash start")],
            vec![t("Underline"), br.clone(), t("===")],
            vec![
                t("+ plus"),
                br.clone(),
                t("2) paren"),
                br.clone(),
                t("- - -"),
            ],
            vec![t("Revenue grew in"), br.clone(), t("2024. Next year")],
            // docs-2a2-r3#1 (2B r2): two breaks in a row, spaces or a tab leading a line, a `&` that reads as a
            // character, a break before a line of spaces only.
            vec![t("Double"), br.clone(), br.clone(), t("break")],
            vec![t("    four spaces lead")],
            vec![t("\tTab lead")],
            vec![t("text"), br.clone(), t("    indented after break")],
            vec![
                t("<pre>"),
                br.clone(),
                t("pre text"),
                br.clone(),
                br.clone(),
                t("still pre"),
                br.clone(),
                t("</pre>"),
            ],
            vec![t("AT&T &copy; &#169; &#x2192; & co;")],
            vec![
                t("  - two spaces and a dash"),
                br.clone(),
                t("\t1. tab and a number"),
            ],
        ];
        let doc = TipTapDoc::from_blocks(texts.iter().cloned().map(para).collect());
        let md = to_markdown(&doc, &NoResolver);
        assert!(md.contains("Shopping:\\\n\\- milk"), "{md}");
        assert!(md.contains("Steps:\\\n1\\. first"), "{md}");
        assert!(md.contains("Rule\\\n\\---"), "{md}");
        assert!(md.contains("Underline\\\n\\==="), "{md}");
        assert!(md.contains("Double\\\n\\\nbreak"), "{md}");
        assert!(md.contains("&#32;   four spaces lead"), "{md}");
        assert!(md.contains("&#9;Tab lead"), "{md}");
        assert!(
            md.contains("AT&T \\&copy; \\&\\#169; \\&\\#x2192; & co;"),
            "{md}"
        );
        let opts = crate::import::markdown::MdOptions::default();
        let back =
            crate::import::markdown::convert(&md, opts, &mut crate::import::markdown::NoResolve)
                .unwrap();
        let top = back.doc.content[0].children();
        assert_eq!(top.len(), texts.len(), "{md}");
        for (c, want) in top.iter().zip(&texts) {
            let want_text: String = want
                .iter()
                .map(|n| n.text.clone().unwrap_or_else(|| "\n".into()))
                .collect();
            assert_eq!(c.children()[0].kind, "paragraph", "{md}");
            assert_eq!(
                super::super::walk::inline_text(&c.children()[0]),
                want_text,
                "{md}"
            );
        }
        assert_eq!(to_markdown(&back.doc, &NoResolver), md);
    }
}
