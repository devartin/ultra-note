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
        render_group(g, resolver, "", Lead::Free, &mut out);
    }
    while out.ends_with("\n\n") {
        out.pop();
    }
    out
}

fn is_list_item(kind: &str) -> bool {
    matches!(kind, "bulletItem" | "numberedItem" | "todoItem" | "toggle")
}

/// A blank line at `indent`: empty in a list item (spaces only), a bare `>` inside a quote, so the quote goes on.
fn blank(out: &mut String, indent: &str) {
    out.push_str(indent.trim_end());
    out.push('\n');
}

/// The last line written is a blank line at `indent` (or nothing was written yet).
fn ends_blank(out: &str, indent: &str) -> bool {
    out.is_empty() || out.ends_with(&format!("\n{}\n", indent.trim_end()))
}

/// The number a numbered list starts at: the first item's `start` (as an import keeps it), else 1. CommonMark reads
/// up to nine digits (fix round 3).
fn list_start(content: &TipTapNode) -> u64 {
    content
        .attr("start")
        .and_then(Value::as_u64)
        .filter(|n| *n <= 999_999_999)
        .unwrap_or(1)
}

/// What the line before a group is, which decides whether its first block may need a blank line first.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Lead {
    /// A blank line, the end of another block, or nothing.
    Free,
    /// A list item's line with text: a block that cannot interrupt that text needs a blank line before it.
    Text,
    /// A list item's marker with nothing after it: a blank line there would end the item, so none is written before
    /// the first block (fix round 3 r3).
    Marker,
}

/// Renders the blocks of a group; returns whether the last line written belongs to a list item. `lead`: the line the
/// group starts right after.
fn render_group(
    group: &TipTapNode,
    r: &dyn PageResolver,
    indent: &str,
    lead: Lead,
    out: &mut String,
) -> bool {
    let mut n_index = 0u64;
    let mut number = 0u64;
    // Nothing written yet: the next block starts right after the group's lead line.
    let start = out.len();
    // A paragraph straight under an item's line would be read as more of the item's text: it needs the blank line too.
    let mut after_list = lead == Lead::Text;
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
            number = if n_index == 1 {
                list_start(content)
            } else {
                number + 1
            };
        } else {
            n_index = 0;
        }
        let list = is_list_item(&content.kind);
        let bare = list && bare_marker(content, r);
        let first = out.len() == start;
        // Anything but another item straight after a list would be read as part of its last item (CommonMark lazy
        // continuation): a paragraph or a table needs the blank line between them. So does a numbered list that does
        // not start at 1, which cannot interrupt the text before it (fix round 3), and an item with nothing after its
        // marker right under an item's text (`- ` would underline the text as a heading, `1. ` would join it) (fix
        // round 3 r3). Right after a marker with nothing after it, a blank line would end that item: none is written.
        let late_start = n_index == 1 && number != 1;
        let empty_start = bare && content.kind != "todoItem" && first && lead == Lead::Text;
        if ((after_list && !list) || late_start || empty_start)
            && !ends_blank(out, indent)
            && !(first && lead == Lead::Marker)
        {
            blank(out, indent);
        }
        let lead_here = if first { lead } else { Lead::Free };
        let fenced = render_block(c, content, r, indent, number, lead_here, out);
        after_list = list;
        if fenced {
            // The fence carries the block's nested blocks too.
            continue;
        }
        let groups: Vec<&TipTapNode> = parts.filter(|p| p.kind == "blockGroup").collect();
        if matches!(content.kind.as_str(), "quote" | "callout") {
            // Blocks nested under a quote or a callout are written inside it, each line under `> `, so they come back
            // under it (fix round 3).
            let inner = format!("{indent}> ");
            if groups.iter().any(|g| !g.children().is_empty()) {
                blank(out, &inner);
                // A quote or callout with no text of its own: its first nested block is read like an item's under a
                // bare marker (a paragraph there would come back as its text) (fix round 5).
                let mut lead = if bare_marker(content, r) {
                    Lead::Marker
                } else {
                    Lead::Free
                };
                for g in &groups {
                    let before = out.len();
                    render_group(g, r, &inner, lead, out);
                    if out.len() > before {
                        lead = Lead::Free;
                    }
                }
                let tail = format!("\n{}\n", inner.trim_end());
                if out.ends_with(&tail) {
                    out.truncate(out.len() - tail.len() + 1);
                }
            }
            blank(out, indent);
            after_list = false;
            continue;
        }
        // Nested blocks start where the item's text does: two spaces under "- ", the marker's width under "1. " or
        // "10. " (fewer would end the numbered item, and its blocks would come back after it).
        let width = if content.kind == "numberedItem" {
            format!("{number}. ").len()
        } else {
            2
        };
        let child_indent = format!("{indent}{}", " ".repeat(width));
        // An item with nothing after its marker: its first nested block follows the marker line straight away. A blank
        // line there would end the item (it may start with at most one blank line), and its blocks would come back after
        // it (fix round 3 r2; an item with only a line break counts too, fix round 3 r3).
        let mut lead = match (list, bare) {
            (true, true) => Lead::Marker,
            (true, false) => Lead::Text,
            _ => Lead::Free,
        };
        for g in groups {
            after_list |= render_group(g, r, &child_indent, lead, out);
            lead = if list { Lead::Text } else { Lead::Free };
        }
    }
    after_list
}

/// A list item whose marker line has nothing after the marker: no text, or only what cannot be written there (a line
/// break with nothing around it) (fix round 3 r3).
fn bare_marker(content: &TipTapNode, r: &dyn PageResolver) -> bool {
    render_inline(content, r).is_empty()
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

/// Every line of `text` under `> ` (a bare `>` for no text at all).
fn push_quoted(out: &mut String, indent: &str, text: &str) {
    for line in text.split('\n') {
        out.push_str(indent);
        if line.is_empty() {
            out.push('>');
        } else {
            out.push_str("> ");
            out.push_str(line);
        }
        out.push('\n');
    }
}

/// GitHub alert kinds, with the icon and colour each imports as (the importer's `alert_icon`).
const ALERTS: [(&str, &str, &str); 5] = [
    ("NOTE", "info", "blue"),
    ("TIP", "lightbulb", "green"),
    ("IMPORTANT", "circle-alert", "purple"),
    ("WARNING", "triangle-alert", "yellow"),
    ("CAUTION", "octagon-x", "red"),
];

/// The colours a callout may have (`BlockColor`).
pub(crate) const CALLOUT_COLORS: [&str; 9] = [
    "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red",
];

/// A callout's icon as the `emp-callout` comment carries it: a Lucide name or an emoji, `None` for anything else.
pub(crate) fn callout_icon(icon: Option<&Value>) -> Option<(String, String)> {
    let icon = icon?;
    let t = icon.get("t").and_then(Value::as_str)?;
    let v = icon.get("v").and_then(Value::as_str)?;
    let ok = match t {
        "lucide" => {
            !v.is_empty()
                && v.len() <= 64
                && v.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                && !v.contains("--")
        }
        "emoji" => {
            !v.is_empty()
                && v.chars().count() <= 16
                && !v.chars().any(|c| c.is_control() || c.is_whitespace())
                && !v.contains("--")
                && !v.contains('>')
        }
        _ => false,
    };
    ok.then(|| (t.to_owned(), v.to_owned()))
}

/// The alert line and, for a callout whose icon or colour is not that alert's own, the `<!-- emp-callout … -->`
/// comment that carries them, which the importer reads back (fix round 3: every callout kept its kind as `[!note]`).
/// A callout of another look is written as the alert nearest its colour, so other Markdown readers show it sensibly.
fn callout_head(content: &TipTapNode) -> (String, Option<String>) {
    let color = content
        .attr_str("color")
        .filter(|c| CALLOUT_COLORS.contains(c))
        .unwrap_or("gray");
    let icon = callout_icon(content.attr("icon"));
    if let Some((_, v)) = icon.as_ref().filter(|(t, _)| t == "lucide")
        && let Some((kind, _, _)) = ALERTS.iter().find(|(_, i, c)| i == v && *c == color)
    {
        return ((*kind).to_owned(), None);
    }
    let kind = match color {
        "green" => "TIP",
        "purple" | "pink" => "IMPORTANT",
        "yellow" | "orange" | "brown" => "WARNING",
        "red" => "CAUTION",
        _ => "NOTE",
    };
    let mut meta = serde_json::Map::new();
    meta.insert("color".into(), Value::from(color));
    if let Some((t, v)) = icon {
        meta.insert("icon".into(), serde_json::json!({ "t": t, "v": v }));
    }
    let json = Value::Object(meta).to_string();
    (
        kind.to_owned(),
        Some(format!("<!-- emp-callout {json} -->")),
    )
}

/// Renders one block's content node; returns true when the whole block (`block`, its container) was written as an
/// `emp-block` fence, nested blocks included. `number`: a numbered item's number; `lead`: the line the block starts
/// right after (columns pass it on to their first block). A quote or a callout writes no blank line after itself (its
/// nested blocks follow it inside the quote).
fn render_block(
    block: &TipTapNode,
    content: &TipTapNode,
    r: &dyn PageResolver,
    indent: &str,
    number: u64,
    lead: Lead,
    out: &mut String,
) -> bool {
    // Text lines that would start a block (a list item, a rule, a setext underline) say so with a backslash.
    let inline = || escape_line_starts(&render_inline(content, r));
    match content.kind.as_str() {
        "paragraph" => {
            let text = inline();
            if lead == Lead::Marker {
                // The first block under an item (quote, callout) with nothing on its own line: a paragraph there would
                // come back as the item's text, and an empty one would end the item, taking the blocks after it out
                // of it. `<br>` stands for the item's empty text and for an empty paragraph, which the importer reads
                // back as an empty line (fix round 5).
                push_lines(out, indent, "", "<br>");
                blank(out, indent);
                push_lines(
                    out,
                    indent,
                    "",
                    if text.is_empty() { "<br>" } else { &text },
                );
            } else {
                push_lines(out, indent, "", &text);
            }
            blank(out, indent);
        }
        "heading" => {
            let level = content
                .attr("level")
                .and_then(Value::as_u64)
                .unwrap_or(1)
                .clamp(1, 3);
            // A heading is one line: a line break in it is written as `<br>`, which the importer reads back as one (a
            // backslash break would end the heading and start a code block) (fix round 3 r3).
            push_lines(
                out,
                indent,
                &format!("{} ", "#".repeat(level as usize)),
                &inline().replace("\\\n", "<br>"),
            );
            blank(out, indent);
        }
        "bulletItem" | "toggle" => push_lines(out, indent, "- ", &inline()),
        "numberedItem" => push_lines(out, indent, &format!("{number}. "), &inline()),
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
            let text = inline();
            push_quoted(out, indent, &text);
        }
        "callout" => {
            let (kind, comment) = callout_head(content);
            push_quoted(out, indent, &format!("[!{kind}]"));
            if let Some(c) = comment {
                push_quoted(out, indent, &c);
            }
            let text = inline();
            if !text.is_empty() {
                push_quoted(out, indent, &text);
            }
        }
        "codeBlock" => {
            let lang = content
                .attr_str("language")
                .filter(|l| *l != "plain")
                .unwrap_or("");
            let code = inline_text(content);
            let fence = fence_for(&code);
            push_lines(out, indent, "", &format!("{fence}{lang}\n{code}\n{fence}"));
            blank(out, indent);
        }
        "divider" => {
            push_lines(out, indent, "", "---");
            blank(out, indent);
        }
        "mathBlock" => {
            push_lines(
                out,
                indent,
                "",
                &format!("$$\n{}\n$$", content.attr_str("latex").unwrap_or("")),
            );
            blank(out, indent);
        }
        "image" => {
            // A stored image links its file; one that was never fetched links where it lives (as the import keeps
            // it); an image with neither is left out rather than written as a link to nothing (fix round 3).
            let id = content.attr_str("assetId").unwrap_or("");
            let href = if id.is_empty() {
                content
                    .attr_str("pendingUrl")
                    .filter(|u| allowed_image_url(u))
                    .map(str::to_owned)
            } else {
                Some(r.asset_href(id).unwrap_or_else(|| format!("assets/{id}")))
            };
            if let Some(href) = href {
                let alt = escape(content.attr_str("caption").unwrap_or(""));
                push_lines(out, indent, "", &format!("![{alt}]({})", url(&href)));
                blank(out, indent);
            }
        }
        "file" => {
            let id = content.attr_str("assetId").unwrap_or("");
            if !id.is_empty() {
                let href = r.asset_href(id).unwrap_or_else(|| format!("assets/{id}"));
                let name = href.rsplit('/').next().unwrap_or("file").to_owned();
                push_lines(
                    out,
                    indent,
                    "",
                    &format!("[{}]({})", escape(&name), url(&href)),
                );
                blank(out, indent);
            }
        }
        "pageRef" | "pageLink" => {
            let id = content.attr_str("pageId").unwrap_or("");
            push_lines(out, indent, "", &page_link(id, r));
            blank(out, indent);
        }
        "table" => {
            render_table(content, r, indent, out);
            blank(out, indent);
        }
        "columnList" => {
            let start = out.len();
            for col in content.children() {
                for g in col.children() {
                    let lead = if out.len() == start { lead } else { Lead::Free };
                    if render_group(g, r, indent, lead, out) {
                        blank(out, indent);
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
            blank(out, indent);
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
            blank(out, indent);
        }
        _ => {
            // EMP-only blocks: the whole block as lossless fenced JSON (the importer reads a `blockContainer`).
            let body = serde_json::to_string(block).unwrap_or_default();
            push_lines(out, indent, "", &format!("```emp-block\n{body}\n```"));
            blank(out, indent);
            return true;
        }
    }
    false
}

/// An image address the importer keeps as a remote image (`http`/`https`).
fn allowed_image_url(u: &str) -> bool {
    let l = u.to_ascii_lowercase();
    (l.starts_with("http://") || l.starts_with("https://"))
        && !u
            .chars()
            .any(|c| (c.is_whitespace() && c != ' ') || c.is_control())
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
            // `==word==` is a highlight: only two that could open one are written with a backslash.
            || (ch == '='
                && !text[..i].ends_with('=')
                && text[i + 1..].starts_with('=')
                && text[i + 2..]
                    .chars()
                    .next()
                    .is_some_and(|c| c != '=' && !c.is_whitespace()))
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

/// A mark written as delimiters around its text, outermost first (`[` … `](url)`, `**`, `*`, `~~`, `==`, `<u>`).
#[derive(Clone, Debug, PartialEq, Eq)]
enum Wrap {
    Link(String),
    Bold,
    Italic,
    Strike,
    Highlight,
    Underline,
}

impl Wrap {
    fn rank(&self) -> u8 {
        match self {
            Wrap::Link(_) => 0,
            Wrap::Bold => 1,
            Wrap::Italic => 2,
            Wrap::Strike => 3,
            Wrap::Highlight => 4,
            Wrap::Underline => 5,
        }
    }
}

/// A piece of inline content: text (with its marks), something else that is written as is (a mention, an emoji, a
/// formula), or line breaks between them.
enum Seg {
    Text {
        raw: String,
        wraps: Vec<Wrap>,
        code: bool,
    },
    Atom(String),
    Breaks(usize),
}

/// A piece of output. `Delim`: an emphasis or strike delimiter (`*`, `**`, `~~`) that opens or closes; `Text` may be
/// re-encoded where the delimiter rules need it; `Syntax` (code spans, link brackets, breaks) is written as is.
enum Tok {
    Text(String),
    Delim { s: &'static str, open: bool },
    Syntax(String),
}

impl Tok {
    fn as_str(&self) -> &str {
        match self {
            Tok::Text(s) | Tok::Syntax(s) => s,
            Tok::Delim { s, .. } => s,
        }
    }
}

fn wrap_of(m: &crate::model::TipTapMark, r: &dyn PageResolver) -> Option<Wrap> {
    Some(match m.kind.as_str() {
        "bold" => Wrap::Bold,
        "italic" => Wrap::Italic,
        "strike" => Wrap::Strike,
        "highlight" => Wrap::Highlight,
        "underline" => Wrap::Underline,
        "link" => {
            let href = m
                .attrs
                .as_ref()
                .and_then(|a| a.get("href"))
                .and_then(Value::as_str)
                .unwrap_or("");
            Wrap::Link(match super::parse_internal_href(href) {
                Some((id, _)) => r.href(&id).unwrap_or_else(|| href.to_owned()),
                None => href.to_owned(),
            })
        }
        _ => return None,
    })
}

/// The delimiter of a mark: `**`/`*` for bold/italic, or `__`/`_` (`under`) where a run of `*` would otherwise run
/// into the one before it; `~~` for strike; `None` for marks written as brackets or tags.
fn delim(w: &Wrap, under: bool) -> Option<&'static str> {
    match (w, under) {
        (Wrap::Bold, false) => Some("**"),
        (Wrap::Bold, true) => Some("__"),
        (Wrap::Italic, false) => Some("*"),
        (Wrap::Italic, true) => Some("_"),
        (Wrap::Strike, _) => Some("~~"),
        (Wrap::Highlight, _) => Some("=="),
        _ => None,
    }
}

fn opener(w: &Wrap, under: bool) -> Tok {
    match (w, delim(w, under)) {
        (_, Some(s)) => Tok::Delim { s, open: true },
        (Wrap::Underline, _) => Tok::Syntax("<u>".into()),
        _ => Tok::Syntax("[".into()),
    }
}

fn closer(w: &Wrap, under: bool) -> Tok {
    match (w, delim(w, under)) {
        (_, Some(s)) => Tok::Delim { s, open: false },
        (Wrap::Underline, _) => Tok::Syntax("</u>".into()),
        (Wrap::Link(href), _) => Tok::Syntax(format!("]({})", url(href))),
        _ => Tok::Syntax(String::new()),
    }
}

/// A code span: a fence longer than any run of backticks in the code, and a space inside each fence when the code
/// starts or ends with a backtick, or starts and ends with a space (CommonMark strips one there) (fix round 3).
fn code_span(raw: &str) -> String {
    let longest = raw.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    let fence = "`".repeat(longest + 1);
    let pad = raw.starts_with('`')
        || raw.ends_with('`')
        || (raw.starts_with(' ') && raw.ends_with(' ') && raw.bytes().any(|b| b != b' '));
    if pad {
        format!("{fence} {raw} {fence}")
    } else {
        format!("{fence}{raw}{fence}")
    }
}

/// The pieces of a block's inline content. A hard break is kept only between two pieces: Markdown has no way to write
/// one at the start or the end (fix round 2B r2).
fn segments(node: &TipTapNode, r: &dyn PageResolver) -> Vec<Seg> {
    let mut segs = Vec::new();
    let mut breaks = 0usize;
    for c in &merged_text(node.children()) {
        let seg = match c.kind.as_str() {
            "text" => {
                let raw = c.text.as_deref().unwrap_or("");
                let marks = c.marks.as_deref().unwrap_or_default();
                let mut wraps: Vec<Wrap> = marks.iter().filter_map(|m| wrap_of(m, r)).collect();
                wraps.sort_by_key(Wrap::rank);
                wraps.dedup();
                Seg::Text {
                    raw: raw.to_owned(),
                    wraps,
                    code: marks.iter().any(|m| m.kind == "code"),
                }
            }
            "hardBreak" => {
                breaks += 1;
                continue;
            }
            "mention" => Seg::Atom(match c.attr_str("kind") {
                Some("date") => {
                    let d = c
                        .attr("date")
                        .and_then(|d| d.get("start"))
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    format!("@{d}")
                }
                _ => match super::row_mention(c) {
                    Some((id, title)) => format!("[{}](emp://row/{id})", escape(title)),
                    None => {
                        let mut s = page_link(c.attr_str("pageId").unwrap_or(""), r);
                        if let Some(h) = c.attr_str("heading").filter(|h| !h.is_empty()) {
                            s.push_str(": ");
                            s.push_str(&escape(h));
                        }
                        s
                    }
                },
            }),
            "emoji" => Seg::Atom(c.attr_str("native").unwrap_or("").to_owned()),
            "mathInline" => Seg::Atom(format!("${}$", c.attr_str("latex").unwrap_or(""))),
            _ => continue,
        };
        let empty = match &seg {
            Seg::Text { raw, .. } => raw.is_empty(),
            Seg::Atom(p) => p.is_empty(),
            Seg::Breaks(_) => false,
        };
        if empty {
            continue;
        }
        let before = std::mem::take(&mut breaks);
        if before > 0 && !segs.is_empty() {
            segs.push(Seg::Breaks(before));
        }
        segs.push(seg);
    }
    segs
}

/// Punctuation as CommonMark's delimiter rules read it, or a character that may be (anything but a letter, a digit or
/// white space outside ASCII): deciding "may be" keeps the output right without a Unicode table.
fn maybe_punct(c: char) -> bool {
    c.is_ascii_punctuation() || (!c.is_ascii() && !c.is_alphanumeric() && !c.is_whitespace())
}

fn reference(c: char) -> String {
    format!("&#x{:X};", u32::from(c))
}

fn first_char(toks: &[Tok]) -> Option<char> {
    toks.iter().find_map(|t| t.as_str().chars().next())
}

fn last_char(toks: &[Tok]) -> Option<char> {
    toks.iter()
        .rev()
        .find_map(|t| t.as_str().chars().next_back())
}

/// Writes the first character of the text after a delimiter run as a character reference (`&#x74;`); false when
/// what follows is not text.
fn encode_first(toks: &mut [Tok]) -> bool {
    if let Some(Tok::Text(s)) = toks.iter_mut().find(|t| !t.as_str().is_empty())
        && let Some(c) = s.chars().next()
    {
        *s = format!("{}{}", reference(c), &s[c.len_utf8()..]);
        return true;
    }
    false
}

/// Writes the last character of the text before a delimiter run as a character reference.
fn encode_last(toks: &mut [Tok]) -> bool {
    if let Some(Tok::Text(s)) = toks.iter_mut().rev().find(|t| !t.as_str().is_empty())
        && let Some(c) = s.chars().next_back()
    {
        let keep = s.len() - c.len_utf8();
        *s = format!("{}{}", &s[..keep], reference(c));
        return true;
    }
    false
}

/// A closing `*`/`~~` run right after punctuation closes only before white space or punctuation, and an opening `*` run
/// right before punctuation opens only after white space or punctuation (CommonMark's flanking rules): `**"quoted"**text`
/// would not be bold. Where a run would not do its job, the letter next to it is written as a character reference,
/// which is punctuation to the rules and the same letter to a reader (fix round 3).
fn fix_flanking(toks: &mut [Tok]) {
    // Encoding a letter can change what the next or the previous run sees: go again until nothing changes (each
    // letter is encoded at most once, so this ends).
    let mut changed = true;
    while changed {
        changed = false;
        // `*` delimiters opened and not closed yet, before the run being looked at.
        let mut open_stars = 0usize;
        let mut i = 0;
        while i < toks.len() {
            let Tok::Delim { s, .. } = &toks[i] else {
                i += 1;
                continue;
            };
            let ch = s.as_bytes()[0];
            let (mut opens, mut closes) = (false, false);
            let mut j = i;
            let mut opened = 0usize;
            while let Some(Tok::Delim { s, open }) = toks.get(j) {
                if s.as_bytes()[0] != ch {
                    break;
                }
                if *open {
                    opens = true;
                    opened += 1;
                } else {
                    closes = true;
                    if ch == b'*' {
                        open_stars = open_stars.saturating_sub(1);
                    }
                }
                j += 1;
            }
            // Inside a word, an opening `*` can also close: with a `*` still open before it, it would close that one.
            // Punctuation before it (the letter as a reference) leaves it opening only.
            let nested = ch == b'*' && open_stars > 0;
            if ch == b'*' {
                open_stars += opened;
            }
            // `_` neither opens nor closes inside a word; `*` and `~~` do, unless punctuation is on their inner side.
            let under = ch == b'_';
            let plain = |c: char| !c.is_whitespace() && !c.is_ascii_punctuation();
            let (p, n) = (last_char(&toks[..i]), first_char(&toks[j..]));
            if closes && (under || p.is_some_and(maybe_punct)) && n.is_some_and(plain) {
                changed |= encode_first(&mut toks[j..]);
            }
            let (p, n) = (last_char(&toks[..i]), first_char(&toks[j..]));
            if opens
                && ch != b'~'
                && (under || nested || n.is_some_and(maybe_punct))
                && p.is_some_and(plain)
            {
                changed |= encode_last(&mut toks[..i]);
            }
            i = j;
        }
    }
}

/// Renders a block's inline content. A hard break is a backslash at the end of its line, so one right after another
/// (or before a line of spaces) keeps the paragraph whole (fix round 2B r2). Marks open and close where they change,
/// with white space at a mark's edges written outside its delimiters (`**Hello world** text`, not
/// `**Hello world **text`, which is not bold) (fix round 3).
fn render_inline(node: &TipTapNode, r: &dyn PageResolver) -> String {
    fn close_from(active: &mut Vec<(Wrap, bool)>, keep: usize, toks: &mut Vec<Tok>) {
        while active.len() > keep {
            if let Some((w, under)) = active.pop() {
                toks.push(closer(&w, under));
            }
        }
    }
    fn push_text(toks: &mut Vec<Tok>, s: &mut String) {
        if !s.is_empty() {
            toks.push(Tok::Text(std::mem::take(s)));
        }
    }
    let segs = segments(node, r);
    let mut toks: Vec<Tok> = Vec::new();
    let mut active: Vec<(Wrap, bool)> = Vec::new();
    // White space after a mark's text, written once the marks that end there are closed.
    let mut trail = String::new();
    for (i, seg) in segs.iter().enumerate() {
        match seg {
            Seg::Breaks(n) => {
                close_from(&mut active, 0, &mut toks);
                push_text(&mut toks, &mut trail);
                toks.push(Tok::Syntax("\\\n".repeat(*n)));
            }
            Seg::Atom(p) => {
                close_from(&mut active, 0, &mut toks);
                push_text(&mut toks, &mut trail);
                toks.push(Tok::Text(p.clone()));
            }
            Seg::Text { raw, wraps, code } => {
                let (lead, core, tail) = if *code {
                    ("", code_span(raw), "")
                } else {
                    let from = raw.len() - raw.trim_start().len();
                    let to = raw.trim_end().len();
                    if to <= from {
                        trail.push_str(raw);
                        continue;
                    }
                    (&raw[..from], escape(&raw[from..to]), &raw[to..])
                };
                let keep = active.iter().take_while(|(w, _)| wraps.contains(w)).count();
                close_from(&mut active, keep, &mut toks);
                trail.push_str(lead);
                push_text(&mut toks, &mut trail);
                // Marks the next piece keeps open first (outside), so they need not close and open again.
                let next: &[Wrap] = match segs.get(i + 1) {
                    Some(Seg::Text { wraps, .. }) => wraps,
                    _ => &[],
                };
                let mut open: Vec<Wrap> = wraps
                    .iter()
                    .filter(|w| !active.iter().any(|(a, _)| a == *w))
                    .cloned()
                    .collect();
                open.sort_by_key(|w| (!next.contains(w), w.rank()));
                // A bold or italic opener is written with `_` where a `*` could pair with the wrong delimiter: straight
                // after a closing `*` run (one run would both close and open), or inside a `*` span right before
                // punctuation (it could close that span).
                let first = if *code {
                    Some('`')
                } else {
                    core.chars().next()
                };
                for (k, w) in open.iter().enumerate() {
                    let after_closer = matches!(
                        toks.last(),
                        Some(Tok::Delim { s, open: false }) if s.starts_with('*')
                    );
                    let in_star = active
                        .iter()
                        .any(|(a, u)| !u && matches!(a, Wrap::Bold | Wrap::Italic));
                    let next = match open.get(k + 1) {
                        Some(_) => Some('*'),
                        None => first,
                    };
                    let under = after_closer || (in_star && next.is_some_and(maybe_punct));
                    toks.push(opener(w, under));
                    active.push((w.clone(), under));
                }
                toks.push(if *code {
                    Tok::Syntax(core)
                } else {
                    Tok::Text(core)
                });
                trail.push_str(tail);
            }
        }
    }
    close_from(&mut active, 0, &mut toks);
    push_text(&mut toks, &mut trail);
    fix_flanking(&mut toks);
    let mut out = String::new();
    for t in &toks {
        let s = t.as_str();
        // A `!` right before a link's `[` (or a page link's) would turn the link into an image: it is written as `\!`
        // (fix round 3 r3).
        if s.starts_with('[') && out.ends_with('!') {
            let before = &out[..out.len() - 1];
            let backslashes = before.len() - before.trim_end_matches('\\').len();
            if backslashes.is_multiple_of(2) {
                out.insert(out.len() - 1, '\\');
            }
        }
        out.push_str(s);
    }
    out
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

    // ── Fix round 3: marks, callouts, quotes, list starts, images ─────────────────────────────────────────────────

    fn marked(text: &str, marks: &[&str]) -> TipTapNode {
        let mut n = t(text);
        if !marks.is_empty() {
            n.marks = Some(
                marks
                    .iter()
                    .map(|m| match m.strip_prefix("link:") {
                        Some(href) => TipTapMark {
                            kind: "link".into(),
                            attrs: Some(serde_json::Map::from_iter([(
                                "href".to_owned(),
                                json!(href),
                            )])),
                        },
                        None => TipTapMark {
                            kind: (*m).into(),
                            attrs: None,
                        },
                    })
                    .collect(),
            );
        }
        n
    }

    /// Each character of a paragraph's text with its marks (sorted); white space without its marks, as the export
    /// writes white space at a mark's edges outside the delimiters.
    fn char_marks(nodes: &[TipTapNode]) -> Vec<(char, Vec<String>)> {
        let mut out = Vec::new();
        for n in nodes {
            match n.kind.as_str() {
                "text" => {
                    let mut m: Vec<String> = n
                        .marks
                        .iter()
                        .flatten()
                        .map(|m| match m.kind.as_str() {
                            "link" => format!(
                                "link:{}",
                                m.attrs
                                    .as_ref()
                                    .and_then(|a| a.get("href"))
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                            ),
                            k => k.to_owned(),
                        })
                        .collect();
                    m.sort();
                    for c in n.text.as_deref().unwrap_or("").chars() {
                        out.push((
                            c,
                            if c.is_whitespace() {
                                Vec::new()
                            } else {
                                m.clone()
                            },
                        ));
                    }
                }
                "hardBreak" => out.push(('\n', Vec::new())),
                _ => out.push(('\u{fffc}', Vec::new())),
            }
        }
        out
    }

    fn round_trip_paragraph(nodes: Vec<TipTapNode>) -> (String, Vec<TipTapNode>) {
        let doc = TipTapDoc::from_blocks(vec![
            container(TipTapNode::new("paragraph").with_content(nodes), None).unwrap(),
        ]);
        let md = to_markdown(&doc, &NoResolver);
        let back = crate::import::markdown::convert(
            &md,
            crate::import::markdown::MdOptions::default(),
            &mut crate::import::markdown::NoResolve,
        )
        .unwrap();
        let top = back.doc.content[0].children();
        assert_eq!(top.len(), 1, "{md:?}");
        assert_eq!(top[0].children()[0].kind, "paragraph", "{md:?}");
        (md, top[0].children()[0].children().to_vec())
    }

    /// Every pair of pieces with every mark comes back with the same text and the same marks: white space at a mark's
    /// edges goes outside the delimiters, and a delimiter next to punctuation still opens and closes (fix round 3).
    #[test]
    fn marks_round_trip_through_markdown() {
        let pieces = [
            "Hello",
            "world ",
            " lead",
            "\"quoted\"",
            "(paren)",
            "end.",
            "x",
            "日本",
            "🎉",
            "a*b",
            "it's",
            "--",
            "9",
            "~tilde~",
        ];
        let marks: [&[&str]; 10] = [
            &[],
            &["bold"],
            &["italic"],
            &["strike"],
            &["bold", "italic"],
            &["code"],
            &["link:https://x.io/a"],
            &["underline"],
            &["bold", "link:https://x.io/a"],
            &["italic", "strike"],
        ];
        let mut failures = Vec::new();
        for a in pieces {
            for ma in marks {
                for b in pieces {
                    for mb in marks {
                        let nodes = vec![t("A "), marked(a, ma), marked(b, mb), t(" Z")];
                        let want = char_marks(&nodes);
                        let (md, back) = round_trip_paragraph(nodes);
                        let got = char_marks(&back);
                        if got != want {
                            failures.push(format!("{a:?}{ma:?} + {b:?}{mb:?} → {md:?}"));
                        }
                    }
                }
            }
        }
        assert!(
            failures.is_empty(),
            "{} of {} pairs changed: {:#?}",
            failures.len(),
            pieces.len().pow(2) * marks.len().pow(2),
            &failures[..failures.len().min(20)]
        );
        // Three pieces in a row: marks that go on, end and start again.
        let pieces = ["x", "\"q\"", " s ", "日本"];
        for a in pieces {
            for ma in marks {
                for b in pieces {
                    for mb in marks {
                        for c in pieces {
                            for mc in marks {
                                let nodes =
                                    vec![marked(a, ma), marked(b, mb), marked(c, mc), t(" Z")];
                                let want = char_marks(&nodes);
                                let (md, back) = round_trip_paragraph(nodes);
                                // A paragraph's leading spaces are written as a reference and come back as text.
                                if char_marks(&back) != want {
                                    failures.push(format!(
                                        "{a:?}{ma:?} + {b:?}{mb:?} + {c:?}{mc:?} → {md:?}"
                                    ));
                                }
                            }
                        }
                    }
                }
            }
        }
        assert!(
            failures.is_empty(),
            "{} triples changed: {:#?}",
            failures.len(),
            &failures[..failures.len().min(20)]
        );
    }

    #[test]
    fn white_space_goes_outside_delimiters_and_code_spans_fit_their_code() {
        let (md, _) = round_trip_paragraph(vec![marked("Hello world ", &["bold"]), t("text")]);
        assert_eq!(md, "**Hello world** text\n");
        let (md, _) = round_trip_paragraph(vec![t("a"), marked(" b", &["italic"])]);
        assert_eq!(md, "a *b*\n");
        let (md, _) = round_trip_paragraph(vec![marked("\"quoted\"", &["bold"]), t("text")]);
        assert_eq!(md, "**\"quoted\"**&#x74;ext\n");
        let (md, back) = round_trip_paragraph(vec![t("x "), marked("code `x`", &["code"])]);
        assert_eq!(md, "x `` code `x` ``\n");
        assert_eq!(back[1].text.as_deref(), Some("code `x`"));
        let (md, back) = round_trip_paragraph(vec![t("x "), marked(" a ", &["code"])]);
        assert_eq!(md, "x `  a  `\n");
        assert_eq!(back[1].text.as_deref(), Some(" a "));
        let (md, back) = round_trip_paragraph(vec![t("x "), marked("a``b", &["code"])]);
        assert_eq!(md, "x ```a``b```\n");
        assert_eq!(back[1].text.as_deref(), Some("a``b"));
        let (md, back) = round_trip_paragraph(vec![
            marked("bold ", &["bold"]),
            marked("both", &["bold", "italic"]),
            t(" plain"),
        ]);
        assert_eq!(md, "**bold *both*** plain\n");
        assert_eq!(char_marks(&back)[5].1, vec!["bold", "italic"]);
    }

    fn callout(
        icon: Value,
        color: &str,
        text: &str,
        children: Option<Vec<TipTapNode>>,
    ) -> TipTapNode {
        container(
            TipTapNode::new("callout")
                .with_attr("icon", icon)
                .with_attr("color", json!(color))
                .with_content(vec![t(text)]),
            children,
        )
        .unwrap()
    }

    /// Every callout keeps its kind (its icon and colour), and blocks nested under a quote or a callout stay under it,
    /// through export and import (fix round 3).
    #[test]
    fn callouts_and_quotes_keep_their_look_and_children() {
        use crate::icons::lucide_attr;
        use crate::import::markdown::{MdOptions, NoResolve, convert};
        let para = |s: &str| {
            container(TipTapNode::new("paragraph").with_content(vec![t(s)]), None).unwrap()
        };
        let looks = [
            (lucide_attr("info"), "blue"),
            (lucide_attr("lightbulb"), "green"),
            (lucide_attr("circle-alert"), "purple"),
            (lucide_attr("triangle-alert"), "yellow"),
            (lucide_attr("octagon-x"), "red"),
            (lucide_attr("lightbulb"), "gray"),
            (lucide_attr("clipboard-list"), "gray"),
            (json!({"t": "emoji", "v": "🔥"}), "orange"),
            (lucide_attr("info"), "pink"),
        ];
        let mut blocks: Vec<TipTapNode> = looks
            .iter()
            .enumerate()
            .map(|(i, (icon, color))| callout(icon.clone(), color, &format!("Callout {i}"), None))
            .collect();
        blocks.push(callout(
            lucide_attr("lightbulb"),
            "gray",
            "With children",
            Some(vec![
                para("Inside one"),
                container(
                    TipTapNode::new("bulletItem").with_content(vec![t("Inside item")]),
                    None,
                )
                .unwrap(),
                para("Inside two"),
            ]),
        ));
        blocks.push(
            container(
                TipTapNode::new("quote").with_content(vec![t("Quoted")]),
                Some(vec![
                    para("Quote child"),
                    container(
                        TipTapNode::new("quote").with_content(vec![t("Nested quote")]),
                        Some(vec![para("Deep")]),
                    )
                    .unwrap(),
                ]),
            )
            .unwrap(),
        );
        blocks.push(para("After"));
        let md = to_markdown(&TipTapDoc::from_blocks(blocks), &NoResolver);
        assert!(
            md.starts_with("> [!NOTE]\n> Callout 0\n\n> [!TIP]\n> Callout 1\n"),
            "{md}"
        );
        assert!(md.contains("> [!CAUTION]\n> Callout 4\n"), "{md}");
        assert!(
            md.contains("> [!NOTE]\n> <!-- emp-callout {\"color\":\"gray\",\"icon\":{\"t\":\"lucide\",\"v\":\"lightbulb\"}} -->\n> Callout 5\n"),
            "{md}"
        );
        assert!(
            md.contains("> [!NOTE]\n> <!-- emp-callout {\"color\":\"gray\",\"icon\":{\"t\":\"lucide\",\"v\":\"lightbulb\"}} -->\n> With children\n>\n> Inside one\n>\n> - Inside item\n>\n> Inside two\n\n"),
            "{md}"
        );
        assert!(
            md.contains(
                "> Quoted\n>\n> Quote child\n>\n> > Nested quote\n> >\n> > Deep\n\nAfter\n"
            ),
            "{md}"
        );
        let back = convert(&md, MdOptions::default(), &mut NoResolve).unwrap();
        let top = back.doc.content[0].children();
        assert_eq!(top.len(), looks.len() + 3, "{md}");
        for (i, (icon, color)) in looks.iter().enumerate() {
            let c = &top[i].children()[0];
            assert_eq!(c.kind, "callout", "{md}");
            assert_eq!(c.attr("icon"), Some(icon), "callout {i}: {md}");
            assert_eq!(c.attr_str("color"), Some(*color), "callout {i}: {md}");
        }
        let kids = |n: &TipTapNode| -> Vec<String> {
            n.children()
                .get(1)
                .map(TipTapNode::children)
                .unwrap_or_default()
                .iter()
                .map(|c| {
                    format!(
                        "{}:{}",
                        c.children()[0].kind,
                        super::super::walk::inline_text(&c.children()[0])
                    )
                })
                .collect()
        };
        assert_eq!(
            kids(&top[looks.len()]),
            vec![
                "paragraph:Inside one",
                "bulletItem:Inside item",
                "paragraph:Inside two"
            ]
        );
        let quote = &top[looks.len() + 1];
        assert_eq!(
            kids(quote),
            vec!["paragraph:Quote child", "quote:Nested quote"]
        );
        assert_eq!(
            kids(&quote.children()[1].children()[1]),
            vec!["paragraph:Deep"]
        );
        assert_eq!(to_markdown(&back.doc, &NoResolver), md);
    }

    /// A numbered list keeps the number it starts at; an image that was never fetched links where it lives, and an
    /// image or a file with nothing stored is left out; a line break in a table cell comes back (fix round 3).
    #[test]
    fn list_starts_images_and_table_breaks_round_trip() {
        use crate::import::markdown::{MdOptions, NoResolve, convert};
        let item = |start: Option<u64>, s: &str, children: Option<Vec<TipTapNode>>| {
            container(
                TipTapNode::new("numberedItem")
                    .with_attr("start", start.map_or(Value::Null, |n| json!(n)))
                    .with_content(vec![t(s)]),
                children,
            )
            .unwrap()
        };
        let para = |s: &str| {
            container(TipTapNode::new("paragraph").with_content(vec![t(s)]), None).unwrap()
        };
        let cell = |nodes: Vec<TipTapNode>| TipTapNode::new("tableCell").with_content(nodes);
        let blocks = vec![
            item(
                Some(3),
                "three",
                Some(vec![
                    item(Some(7), "seven", None),
                    item(Some(7), "eight", None),
                ]),
            ),
            item(Some(3), "four", None),
            container(
                TipTapNode::new("bulletItem").with_content(vec![t("bullet")]),
                None,
            )
            .unwrap(),
            item(Some(12), "twelve", None),
            para("Between"),
            item(None, "one", None),
            container(
                TipTapNode::new("image")
                    .with_attr("pendingUrl", json!("https://example.com/a b.png")),
                None,
            )
            .unwrap(),
            container(
                TipTapNode::new("image").with_attr("assetId", json!("")),
                None,
            )
            .unwrap(),
            container(TipTapNode::new("file"), None).unwrap(),
            container(
                TipTapNode::new("table").with_content(vec![
                    TipTapNode::new("tableRow").with_content(vec![cell(vec![t("h")])]),
                    TipTapNode::new("tableRow").with_content(vec![cell(vec![
                        t("line"),
                        TipTapNode::new("hardBreak"),
                        t("two"),
                    ])]),
                ]),
                None,
            )
            .unwrap(),
        ];
        let md = to_markdown(&TipTapDoc::from_blocks(blocks), &NoResolver);
        assert!(md.starts_with("3. three\n\n   7. seven\n   8. eight\n4. four\n- bullet\n\n12. twelve\n\nBetween\n\n1. one\n\n![](https://example.com/a%20b.png)\n\n| h |\n| --- |\n| line<br>two |\n"), "{md}");
        let back = convert(&md, MdOptions::default(), &mut NoResolve).unwrap();
        let top = back.doc.content[0].children();
        let start = |n: &TipTapNode| n.children()[0].attr("start").cloned();
        assert_eq!(start(&top[0]), Some(json!(3)), "{md}");
        assert_eq!(
            start(&top[0].children()[1].children()[0]),
            Some(json!(7)),
            "{md}"
        );
        assert_eq!(start(&top[1]), Some(json!(3)), "{md}");
        assert_eq!(start(&top[3]), Some(json!(12)), "{md}");
        assert_eq!(
            top[6].children()[0].attr_str("pendingUrl"),
            Some("https://example.com/a b.png")
        );
        let row = &top[7].children()[0].children()[1];
        let kinds: Vec<&str> = row.children()[0]
            .children()
            .iter()
            .map(|n| n.kind.as_str())
            .collect();
        assert_eq!(kinds, vec!["text", "hardBreak", "text"], "{md}");
        assert_eq!(to_markdown(&back.doc, &NoResolver), md);
    }

    /// The shape of blocks as `kind:text` with their nested blocks, for round-trip checks.
    fn shape(group: &TipTapNode) -> Vec<String> {
        group
            .children()
            .iter()
            .map(|c| {
                let mut parts = c.children().iter();
                let content = parts.next().map_or_else(String::new, |n| {
                    format!("{}:{}", n.kind, inline_text(n).replace('\n', "/"))
                });
                let kids: Vec<String> = parts
                    .filter(|p| p.kind == "blockGroup")
                    .flat_map(shape)
                    .collect();
                if kids.is_empty() {
                    content
                } else {
                    format!("{content}[{}]", kids.join(", "))
                }
            })
            .collect()
    }

    /// An item with nothing after its marker keeps its nested blocks when the first is a list that cannot interrupt text
    /// (a number other than 1) or when the item holds only a line break; an empty item right under an item's text stays
    /// an item under it (`- ` there would underline the text, `1. ` would join it); a `!` before a link or a page link
    /// stays text instead of making an image; a line break in a heading comes back (fix round 3 r3).
    #[test]
    fn bare_items_and_exclamation_marks_before_links_round_trip() {
        use crate::import::markdown::{MdOptions, NoResolve, convert};
        let item = |kind: &str, nodes: Vec<TipTapNode>, children: Option<Vec<TipTapNode>>| {
            container(TipTapNode::new(kind).with_content(nodes), children).unwrap()
        };
        let num = |start: u64, s: &str| {
            container(
                TipTapNode::new("numberedItem")
                    .with_attr("start", json!(start))
                    .with_content(vec![t(s)]),
                None,
            )
            .unwrap()
        };
        let para = |nodes: Vec<TipTapNode>| {
            container(TipTapNode::new("paragraph").with_content(nodes), None).unwrap()
        };
        let br = || TipTapNode::new("hardBreak");
        let mut link = t("Read more");
        link.marks = Some(vec![TipTapMark {
            kind: "link".into(),
            attrs: json!({ "href": "https://example.com/more" })
                .as_object()
                .cloned(),
        }]);
        let blocks = vec![
            item(
                "bulletItem",
                vec![],
                Some(vec![num(3, "three"), num(4, "four")]),
            ),
            para(vec![t("A")]),
            container(
                TipTapNode::new("numberedItem").with_attr("start", json!(7)),
                Some(vec![num(7, "x")]),
            )
            .unwrap(),
            para(vec![t("B")]),
            item(
                "bulletItem",
                vec![br()],
                Some(vec![num(2, "two"), para(vec![t("tail")])]),
            ),
            para(vec![t("C")]),
            item(
                "bulletItem",
                vec![t("foo")],
                Some(vec![item("bulletItem", vec![], None)]),
            ),
            item(
                "bulletItem",
                vec![t("bar")],
                Some(vec![item("numberedItem", vec![br()], None)]),
            ),
            para(vec![t("Great!"), link.clone(), t(" today")]),
            para(vec![
                t("Hi!"),
                TipTapNode::new("mention")
                    .with_attr("kind", json!("page"))
                    .with_attr("pageId", json!("p1")),
            ]),
            container(
                TipTapNode::new("heading")
                    .with_attr("level", json!(2))
                    .with_content(vec![t("Two"), br(), t("lines")]),
                None,
            )
            .unwrap(),
        ];
        let md = to_markdown(&TipTapDoc::from_blocks(blocks), &NoResolver);
        assert!(
            md.starts_with("- \n  3. three\n  4. four\n\nA\n\n7. \n   7. x\n\nB\n\n- \n  2. two\n\n  tail\n\nC\n\n- foo\n\n  - \n- bar\n\n  1. \n"),
            "{md}"
        );
        assert!(
            md.contains("Great\\![Read more](https://example.com/more) today\n"),
            "{md}"
        );
        assert!(md.contains("Hi\\![Linked page](emp://page/p1)\n"), "{md}");
        // A line break in a heading is written as `<br>` (a heading is one line).
        assert!(md.ends_with("## Two<br>lines\n"), "{md}");
        let back = convert(&md, MdOptions::default(), &mut NoResolve).unwrap();
        assert_eq!(
            shape(&back.doc.content[0]),
            vec![
                "bulletItem:[numberedItem:three, numberedItem:four]",
                "paragraph:A",
                "numberedItem:[numberedItem:x]",
                "paragraph:B",
                "bulletItem:[numberedItem:two, paragraph:tail]",
                "paragraph:C",
                "bulletItem:foo[bulletItem:]",
                "bulletItem:bar[numberedItem:]",
                "paragraph:Great!Read more today",
                "paragraph:Hi!Linked page",
                "heading:Two/lines",
            ],
            "{md}"
        );
        let great = &back.doc.content[0].children()[8].children()[0];
        assert!(
            great.children().iter().all(|n| n.kind == "text"),
            "no image: {md}"
        );
        // The page link to a page the import does not know comes back as its text; everything else is written again
        // as it was.
        assert_eq!(
            to_markdown(&back.doc, &NoResolver),
            md.replace("Hi\\![Linked page](emp://page/p1)", "Hi!Linked page")
        );
    }
    /// Every container with nothing on its own line (a bullet, numbered or to-do item, a toggle, a quote, a callout,
    /// each with or without a look of its own) keeps every block under it when the first is an empty paragraph, a
    /// paragraph holding only a line break, or a paragraph of text, whatever follows it; the Markdown written again
    /// from the import is the same (fix round 5, r5-md-emptypara).
    #[test]
    fn a_container_with_no_text_keeps_an_empty_or_text_first_block_and_the_blocks_after_it() {
        use crate::import::markdown::{MdOptions, NoResolve, convert};
        let para = |nodes: Vec<TipTapNode>| {
            container(TipTapNode::new("paragraph").with_content(nodes), None).unwrap()
        };
        let heads: Vec<(&str, TipTapNode)> = vec![
            ("bulletItem", TipTapNode::new("bulletItem")),
            (
                "numberedItem",
                TipTapNode::new("numberedItem").with_attr("start", json!(1)),
            ),
            (
                "todoItem",
                TipTapNode::new("todoItem").with_attr("checked", json!(false)),
            ),
            (
                "todoItem",
                TipTapNode::new("todoItem").with_attr("checked", json!(true)),
            ),
            ("bulletItem", TipTapNode::new("toggle")),
            ("quote", TipTapNode::new("quote")),
            (
                "callout",
                TipTapNode::new("callout")
                    .with_attr("icon", json!({ "t": "lucide", "v": "info" }))
                    .with_attr("color", json!("blue")),
            ),
            (
                "callout",
                TipTapNode::new("callout")
                    .with_attr("icon", json!({ "t": "emoji", "v": "🔥" }))
                    .with_attr("color", json!("orange")),
            ),
        ];
        // The first block: an empty paragraph, a paragraph holding only a line break (written as an empty line, so it
        // comes back empty), a paragraph of text.
        let firsts: Vec<(&str, Vec<TipTapNode>)> = vec![
            ("", vec![]),
            ("", vec![TipTapNode::new("hardBreak")]),
            ("First child", vec![t("First child")]),
        ];
        let seconds: Vec<Option<(&str, TipTapNode)>> = vec![
            None,
            Some(("paragraph:Second child", para(vec![t("Second child")]))),
            Some((
                "bulletItem:Item",
                container(
                    TipTapNode::new("bulletItem").with_content(vec![t("Item")]),
                    None,
                )
                .unwrap(),
            )),
        ];
        let mut cases = 0;
        for (kind, head) in &heads {
            for (first_text, first) in &firsts {
                for second in &seconds {
                    let mut kids = vec![para(first.clone())];
                    let mut want_kids = vec![format!("paragraph:{first_text}")];
                    if let Some((w, b)) = second {
                        kids.push(b.clone());
                        want_kids.push((*w).to_owned());
                    }
                    // Between other blocks, so a block after the container stays after it.
                    let blocks = vec![
                        para(vec![t("Before")]),
                        container(head.clone(), Some(kids)).unwrap(),
                        para(vec![t("After")]),
                    ];
                    let md = to_markdown(&TipTapDoc::from_blocks(blocks), &NoResolver);
                    let back = convert(&md, MdOptions::default(), &mut NoResolve).unwrap();
                    assert_eq!(
                        shape(&back.doc.content[0]),
                        vec![
                            "paragraph:Before".to_owned(),
                            format!("{kind}:[{}]", want_kids.join(", ")),
                            "paragraph:After".to_owned(),
                        ],
                        "{} with {first:?} then {:?}:\n{md}",
                        head.kind,
                        second.as_ref().map(|s| s.0)
                    );
                    assert_eq!(to_markdown(&back.doc, &NoResolver), md, "written again");
                    cases += 1;
                }
            }
        }
        assert_eq!(cases, 8 * 3 * 3);
        // How it reads: `<br>` stands for the item's empty text and for an empty paragraph.
        let one = TipTapDoc::from_blocks(vec![
            container(
                TipTapNode::new("bulletItem"),
                Some(vec![para(vec![]), para(vec![t("Second child")])]),
            )
            .unwrap(),
        ]);
        assert_eq!(
            to_markdown(&one, &NoResolver),
            "- \n  <br>\n\n  <br>\n\n  Second child\n"
        );
        // Hand-written: an HTML block that is only `<br>` is an empty line, so a bare item's first `<br>` is its text.
        let hand = convert(
            "- \n  <br>\n\n  Kid\n\n<br>\n\nText\n",
            MdOptions::default(),
            &mut NoResolve,
        )
        .unwrap();
        assert_eq!(
            shape(&hand.doc.content[0]),
            vec!["bulletItem:[paragraph:Kid]", "paragraph:", "paragraph:Text"]
        );
    }
}
