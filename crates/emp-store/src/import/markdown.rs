//! Markdown → TipTap document (SPEC §17.5 import rules), built on `pulldown-cmark` (CommonMark + GFM tables,
//! task lists, strikethrough, alerts, math, wikilinks, YAML front matter).
//!
//! * `[[Page]]` / `[[Page|alias]]` and relative links to `.md` files become page mentions when the resolver knows
//!   the target (pass 2 of a folder / Notion import); unknown targets stay as text and are reported.
//! * `![[img]]` and relative images become image blocks backed by imported assets; remote images keep their URL as
//!   `pendingUrl` (never fetched automatically).
//! * `- [ ]` → to-do, fenced code keeps its language, `> [!note]` → callout, `$$…$$` → math block, `#tags` are
//!   collected, YAML front matter is returned as key/value pairs (and optionally rendered as a callout).
//! * Fenced code with the `emp-block` info string carries a JSON block container and re-imports losslessly (a bare
//!   block, as earlier builds exported it, is wrapped in a container of its own).
//! * Raw HTML is never interpreted: it is kept as literal text.

use pulldown_cmark::{
    BlockQuoteKind, CodeBlockKind, Event, HeadingLevel, LinkType, Options, Parser, Tag, TagEnd,
};
use serde_json::{Value, json};

use crate::doc::schema::{SCHEMA, container, normalize};
use crate::model::{TipTapDoc, TipTapMark, TipTapNode};
use crate::{Result, StoreError};

/// Maximum Markdown input (bytes).
pub const MAX_MARKDOWN_BYTES: usize = 32 * 1024 * 1024;
/// Nesting beyond this depth is flattened.
pub const MAX_NESTING: usize = 40;

/// Resolves links and images during conversion.
pub trait Resolve {
    /// Page id for a wikilink target or a relative link (already percent-decoded).
    fn page(&mut self, target: &str) -> Option<String> {
        let _ = target;
        None
    }
    /// Asset id for an image source (relative path or embed name).
    fn asset(&mut self, src: &str) -> Option<String> {
        let _ = src;
        None
    }
    /// The title of the page an `emp://page/<id>` link names, when it is a page of the workspace being imported into
    /// and not in the trash: the link comes back as a mention of it (or a link to it). `None` keeps only the link's
    /// text (fix round 5).
    fn page_by_id(&mut self, id: &str) -> Option<String> {
        let _ = id;
        None
    }
}

/// A resolver that resolves nothing.
#[derive(Debug, Default, Clone, Copy)]
pub struct NoResolve;
impl Resolve for NoResolve {}

/// Conversion options.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct MdOptions {
    /// Render YAML front matter as a callout at the top.
    pub front_matter_callout: bool,
    /// Drop the first `# Heading` (used as the page title).
    pub drop_first_h1: bool,
    /// Append a "Tags" line with the collected `#tags`.
    pub tags_line: bool,
}

/// Conversion result.
#[derive(Clone, Debug, PartialEq)]
pub struct MdResult {
    /// The document (normalised).
    pub doc: TipTapDoc,
    /// Text of the first level-1 heading.
    pub title: Option<String>,
    /// The document opened with that heading and it was left out (`drop_first_h1`): it names the page.
    pub title_dropped: bool,
    /// Front matter `key: value` pairs.
    pub front_matter: Vec<(String, String)>,
    /// `#tags` found in text.
    pub tags: Vec<String>,
    /// Links that could not be resolved.
    pub unresolved: Vec<String>,
}

/// Percent-decodes a link destination (`%20` → space). Invalid sequences are kept.
#[must_use]
pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len() + 1
            && let (Some(h), Some(l)) = (
                b.get(i + 1).and_then(|c| (*c as char).to_digit(16)),
                b.get(i + 2).and_then(|c| (*c as char).to_digit(16)),
            )
        {
            out.push(u8::try_from(h * 16 + l).unwrap_or(b'?'));
            i += 3;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Parses simple YAML front matter (`key: value`, `key: [a, b]`, `key:` followed by `- item` lines).
#[must_use]
pub fn parse_front_matter(src: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    for line in src.lines() {
        let t = line.trim_end();
        if t.trim().is_empty() || t.trim_start().starts_with('#') {
            continue;
        }
        if let Some(item) = t.trim_start().strip_prefix("- ")
            && (line.starts_with(' ') || line.starts_with('-'))
            && let Some(last) = out.last_mut()
        {
            if !last.1.is_empty() {
                last.1.push_str(", ");
            }
            last.1.push_str(unquote(item.trim()));
            continue;
        }
        if let Some((k, v)) = t.split_once(':') {
            let k = k.trim();
            if k.is_empty() || k.contains(' ') && k.len() > 64 {
                continue;
            }
            let v = v.trim();
            let v = if v.starts_with('[') && v.ends_with(']') {
                v[1..v.len() - 1]
                    .split(',')
                    .map(|x| unquote(x.trim()))
                    .filter(|x| !x.is_empty())
                    .collect::<Vec<_>>()
                    .join(", ")
            } else {
                unquote(v).to_owned()
            };
            out.push((k.to_owned(), v));
        }
    }
    out
}

fn unquote(s: &str) -> &str {
    s.strip_prefix('"')
        .and_then(|x| x.strip_suffix('"'))
        .or_else(|| s.strip_prefix('\'').and_then(|x| x.strip_suffix('\'')))
        .unwrap_or(s)
}

fn allowed_href(u: &str) -> bool {
    crate::query::cells::url_allowed(u)
}

/// The name of a file as our own export wrote it into `assets/` (`<its id>-<name>`), without the id.
pub(crate) fn exported_name(file: &str) -> Option<&str> {
    let (id, name) = file.split_once('-')?;
    (id.len() == 32 && !name.is_empty() && id.bytes().all(|b| b.is_ascii_hexdigit()))
        .then_some(name)
}

fn is_remote(u: &str) -> bool {
    let l = u.to_ascii_lowercase();
    l.starts_with("http://") || l.starts_with("https://")
}

#[derive(Debug)]
enum Kind {
    Root,
    List {
        ordered: Option<u64>,
    },
    Item {
        ordered: Option<u64>,
        checked: Option<bool>,
    },
    Quote {
        /// A callout's icon attribute and colour; `None` for a plain quote.
        callout: Option<(Value, String)>,
    },
    Flat,
}

#[derive(Debug)]
struct Frame {
    kind: Kind,
    content: Option<TipTapNode>,
    children: Vec<TipTapNode>,
}

enum LinkState {
    Href,
    Page {
        id: Option<String>,
        target: String,
        /// `[[Page#Heading]]`: the heading's words (the page opens there; a block reference `#^id` names none).
        heading: Option<String>,
        start: usize,
    },
    Image {
        src: String,
        /// The words between the brackets.
        alt: String,
    },
    /// A link to a file that comes with the page: the file becomes a block of its own.
    File {
        asset: String,
        name: String,
        start: usize,
    },
    /// `emp://page/<id>[#block]` to a page that is there: a link mark while its text is read; a mention when the text
    /// is the page's name (as the export writes a mention) and the link names no block (fix round 5).
    Internal {
        id: String,
        title: String,
        block: bool,
        start: usize,
    },
    /// `[[ ]]`: a wikilink with nothing in it is no link; it stays as written, `|` and label included (fix round 3).
    EmptyWiki {
        start: usize,
        target: String,
        pothole: bool,
    },
}

struct Builder<'r> {
    r: &'r mut dyn Resolve,
    /// The text event being read follows a backslash in the source.
    escaped: bool,
    frames: Vec<Frame>,
    inline: Vec<TipTapNode>,
    marks: Vec<TipTapMark>,
    links: Vec<LinkState>,
    code: Option<(String, String)>,
    heading: Option<u8>,
    table: Option<Vec<Vec<Vec<TipTapNode>>>>,
    display_math: Vec<String>,
    /// Inside an HTML block: a line of it was read / the block is a comment.
    html_lines: bool,
    html_comment: bool,
    /// The text being read starts with white space written as a character reference (`&#32;`, as Ultranote's
    /// export writes spaces that lead a line, or `&nbsp;`): it is the text's own, not trimmed (fix round 2B r2).
    ref_lead: bool,
    pending: Vec<TipTapNode>,
    /// The words of a file link just read, when they are only the file's name.
    file_label: Option<String>,
    front: Option<String>,
    front_done: Option<String>,
    title: Option<String>,
    title_dropped: bool,
    first_block: bool,
    opts: MdOptions,
    tags: Vec<String>,
    unresolved: Vec<String>,
}

/// GitHub alert → callout icon (Lucide, as the emoji map names them) and colour.
fn alert_icon(k: BlockQuoteKind) -> (Value, String) {
    let (i, c) = match k {
        BlockQuoteKind::Note => ("info", "blue"),
        BlockQuoteKind::Tip => ("lightbulb", "green"),
        BlockQuoteKind::Important => ("circle-alert", "purple"),
        BlockQuoteKind::Warning => ("triangle-alert", "yellow"),
        BlockQuoteKind::Caution => ("octagon-x", "red"),
    };
    (crate::icons::lucide_attr(i), c.to_owned())
}

/// The icon and colour of an `<!-- emp-callout {"color":…,"icon":{"t":…,"v":…}} -->` comment, which Ultranote's export
/// writes under the alert line of a callout whose look is not the alert's own (fix round 3). `None` for any other
/// comment, or one whose colour or icon Ultranote does not know.
fn callout_comment(html: &str) -> Option<(Option<Value>, String)> {
    let body = html
        .trim()
        .strip_prefix("<!--")?
        .strip_suffix("-->")?
        .trim()
        .strip_prefix("emp-callout")?;
    let v: Value = serde_json::from_str(body.trim()).ok()?;
    let color = v
        .get("color")
        .and_then(Value::as_str)
        .filter(|c| crate::doc::markdown::CALLOUT_COLORS.contains(c))?;
    let icon =
        crate::doc::markdown::callout_icon(v.get("icon")).map(|(t, v)| json!({ "t": t, "v": v }));
    Some((icon, color.to_owned()))
}

/// Inline `<br>` (`<br/>`, `<BR />`): a line break, as Markdown tables write one (fix round 3).
fn is_br(html: &str) -> bool {
    let l = html.trim().to_ascii_lowercase();
    l.strip_prefix("<br")
        .and_then(|r| r.strip_suffix('>'))
        .is_some_and(|r| {
            r.chars().all(|c| matches!(c, ' ' | '\t' | '\n' | '/')) && r.matches('/').count() <= 1
        })
}

/// Removes the first `n` characters of leading text nodes.
fn strip_chars(nodes: &mut Vec<TipTapNode>, mut n: usize) {
    while n > 0 {
        let Some(first) = nodes.first_mut() else {
            return;
        };
        if first.kind != "text" {
            return;
        }
        let t = first.text.clone().unwrap_or_default();
        let len = t.chars().count();
        if len <= n {
            nodes.remove(0);
            n -= len;
        } else {
            first.text = Some(t.chars().skip(n).collect());
            n = 0;
        }
    }
}

/// The white space Markdown itself strips around a paragraph (CommonMark's spaces, tabs and line ends). Other white
/// space (an ideographic space, a no-break space, an em space indenting a paragraph) is the text's own (fix round 2B r3).
const EDGE_SPACE: [char; 4] = [' ', '\t', '\n', '\r'];

/// Nothing but [`EDGE_SPACE`].
fn edge_blank(t: &str) -> bool {
    t.trim_matches(EDGE_SPACE).is_empty()
}

/// A paragraph's text does not start or end with spaces, tabs or a line break: an image taken out of the paragraph
/// (it becomes a block of its own) leaves the line end before or after it, which is not text (fix round 2B). Code
/// keeps its spaces, and so do spaces leading the text that were written as a character reference (`keep_lead`), and
/// white space other than [`EDGE_SPACE`] (2B r3).
fn trim_edges(nodes: &mut Vec<TipTapNode>, keep_lead: bool) {
    let is_code = |n: &TipTapNode| {
        n.marks
            .as_ref()
            .is_some_and(|m| m.iter().any(|m| m.kind == "code"))
    };
    let blank = |n: &TipTapNode| {
        n.kind == "hardBreak"
            || (n.kind == "text" && !is_code(n) && n.text.as_deref().is_none_or(edge_blank))
    };
    while !keep_lead && nodes.first().is_some_and(blank) {
        nodes.remove(0);
    }
    while nodes.last().is_some_and(blank) {
        nodes.pop();
    }
    if let Some(first) = nodes.first_mut()
        && !keep_lead
        && first.kind == "text"
        && !is_code(first)
        && let Some(t) = &first.text
    {
        first.text = Some(t.trim_start_matches(EDGE_SPACE).to_owned());
    }
    if let Some(last) = nodes.last_mut()
        && last.kind == "text"
        && !is_code(last)
        && let Some(t) = &last.text
    {
        last.text = Some(t.trim_end_matches(EDGE_SPACE).to_owned());
    }
}

/// Adjacent text nodes with the same marks become one, as the editor keeps them: the parser hands an escaped
/// character over as text of its own (`Hi\!` is "Hi" then "!"), which must not split the stored text (fix round 5).
fn join_texts(nodes: &mut Vec<TipTapNode>) {
    let mut out: Vec<TipTapNode> = Vec::with_capacity(nodes.len());
    for n in nodes.drain(..) {
        if n.kind == "text"
            && let Some(prev) = out.last_mut()
            && prev.kind == "text"
            && prev.marks == n.marks
            && prev.attrs == n.attrs
        {
            let mut t = prev.text.take().unwrap_or_default();
            t.push_str(n.text.as_deref().unwrap_or(""));
            prev.text = Some(t);
            continue;
        }
        out.push(n);
    }
    *nodes = out;
}

fn plain(nodes: &[TipTapNode]) -> String {
    nodes
        .iter()
        .map(|n| match n.kind.as_str() {
            "text" => n.text.clone().unwrap_or_default(),
            "hardBreak" => "\n".into(),
            _ => String::new(),
        })
        .collect()
}

impl Builder<'_> {
    fn list_or_top(&mut self) -> &mut Frame {
        let i = self
            .frames
            .iter()
            .rposition(|f| !matches!(f.kind, Kind::Flat))
            .unwrap_or(0);
        &mut self.frames[i]
    }

    fn push_container(&mut self, c: TipTapNode) {
        self.list_or_top().children.push(c);
    }

    /// Places a block content node: the first paragraph of an item / quote becomes its content, when it is the
    /// first block in it. A paragraph after another block (an item or quote with no text of its own whose first
    /// block is a heading, a list, an image, …) stays a nested block, in its place (fix round 3 r2).
    fn place(&mut self, block: TipTapNode) -> Result<()> {
        self.first_block = false;
        let top = self.list_or_top();
        if top.content.is_none() && top.children.is_empty() && block.kind == "paragraph" {
            match &top.kind {
                Kind::Item { ordered, checked } => {
                    let mut n = match (checked, ordered) {
                        (Some(c), _) => TipTapNode::new("todoItem").with_attr("checked", json!(c)),
                        (None, Some(s)) => {
                            TipTapNode::new("numberedItem").with_attr("start", json!(s))
                        }
                        (None, None) => TipTapNode::new("bulletItem"),
                    };
                    n.content = block.content;
                    top.content = Some(n);
                    return Ok(());
                }
                Kind::Quote { callout } => {
                    let mut content = block.content.unwrap_or_default();
                    let mut callout = callout.clone();
                    // Obsidian `> [!note] Title` (the marker may span several text nodes).
                    let head = plain(&content);
                    if callout.is_none()
                        && let Some(rest) = head.strip_prefix("[!")
                        && let Some((kind, after)) = rest.split_once(']')
                        && kind.len() <= 20
                    {
                        let k = match kind.to_ascii_lowercase().as_str() {
                            "tip" | "hint" | "success" => BlockQuoteKind::Tip,
                            "important" => BlockQuoteKind::Important,
                            "warning" | "attention" => BlockQuoteKind::Warning,
                            "caution" | "danger" | "error" | "failure" => BlockQuoteKind::Caution,
                            _ => BlockQuoteKind::Note,
                        };
                        callout = Some(alert_icon(k));
                        let after_trim = after.trim_start_matches(['-', '+']).trim_start();
                        let drop = head.chars().count() - after_trim.chars().count();
                        strip_chars(&mut content, drop);
                        if content.first().is_some_and(|n| n.kind == "hardBreak") {
                            content.remove(0);
                        }
                    }
                    let mut n = match callout {
                        Some((icon, color)) => TipTapNode::new("callout")
                            .with_attr("icon", icon)
                            .with_attr("color", json!(color)),
                        None => TipTapNode::new("quote"),
                    };
                    n.content = Some(content);
                    top.content = Some(n);
                    return Ok(());
                }
                _ => {}
            }
        }
        let c = container(block, None)?;
        self.push_container(c);
        Ok(())
    }

    /// Removes the innermost mark of a kind (an `<u>` may sit inside `**…**` without closing in it).
    fn pop_mark(&mut self, kind: &str) {
        if let Some(i) = self.marks.iter().rposition(|m| m.kind == kind) {
            self.marks.remove(i);
        }
    }

    /// An `<u>` left open ends with its block.
    fn end_underline(&mut self) {
        self.marks.retain(|m| m.kind != "underline");
    }

    /// An `<!-- emp-callout … -->` comment right under a callout's alert line sets its icon and colour.
    fn callout_look(&mut self, html: &str) {
        let Some((icon, color)) = callout_comment(html) else {
            return;
        };
        if let Some(Frame {
            kind: Kind::Quote {
                callout: Some(look),
            },
            content: None,
            children,
        }) = self.frames.last_mut()
            && children.is_empty()
        {
            if let Some(icon) = icon {
                look.0 = icon;
            }
            look.1 = color;
        }
    }

    fn flush_inline(&mut self) -> Result<()> {
        self.end_underline();
        let keep_lead = std::mem::take(&mut self.ref_lead);
        if let Some(l) = self.file_label.take()
            && plain(&self.inline).trim() == l.trim()
        {
            self.inline.clear();
        }
        if self
            .inline
            .iter()
            .all(|n| n.kind == "text" && n.text.as_deref().is_none_or(edge_blank))
        {
            self.inline.clear();
            return self.flush_pending();
        }
        let mut nodes = std::mem::take(&mut self.inline);
        join_texts(&mut nodes);
        trim_edges(&mut nodes, keep_lead);
        self.place(TipTapNode::new("paragraph").with_content(nodes))?;
        self.flush_pending()
    }

    fn flush_pending(&mut self) -> Result<()> {
        for b in std::mem::take(&mut self.pending) {
            let c = container(b, None)?;
            self.push_container(c);
        }
        Ok(())
    }

    fn text(&mut self, t: &str) {
        if t.is_empty() {
            return;
        }
        if let Some(LinkState::Image { alt, .. }) = self.links.last_mut() {
            alt.push_str(t);
            return;
        }
        let mut n = TipTapNode::text(t);
        if !self.marks.is_empty() {
            n.marks = Some(self.marks.clone());
        }
        self.inline.push(n);
    }

    /// Whether a text event is shown as text (not code, front matter or an image's alt text).
    fn reads_text(&self) -> bool {
        self.code.is_none()
            && self.front.is_none()
            && !matches!(self.links.last(), Some(LinkState::Image { .. }))
    }

    /// `#tags` in a run of text written as is at `start` in the source (fix round 2B): a `#` that starts a word in the
    /// source (so not an escaped `\#`, which Ultranote's own export writes) followed by a letter, then letters,
    /// digits, `_`, `-` or `/`. `#42` is a number, not a tag.
    fn collect_tags(&mut self, md: &str, start: usize, text: &str) {
        for (i, c) in text.char_indices() {
            let at = start + i;
            if c != '#'
                || md[..at]
                    .chars()
                    .next_back()
                    .is_some_and(|p| !p.is_whitespace())
            {
                continue;
            }
            let tag: String = md[at + 1..]
                .chars()
                .take_while(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '/'))
                .collect();
            if tag.chars().next().is_some_and(char::is_alphabetic)
                && !self.tags.contains(&tag)
                && self.tags.len() < 200
            {
                self.tags.push(tag);
            }
        }
    }

    fn push_frame(&mut self, kind: Kind) {
        let kind = if self.frames.len() >= MAX_NESTING && !matches!(kind, Kind::List { .. }) {
            Kind::Flat
        } else {
            kind
        };
        self.frames.push(Frame {
            kind,
            content: None,
            children: Vec::new(),
        });
    }

    fn pop_frame(&mut self) -> Result<()> {
        let Some(f) = self.frames.pop() else {
            return Ok(());
        };
        match f.kind {
            Kind::Root => {}
            Kind::Flat => {
                if let Some(c) = f.content {
                    let c = container(c, None)?;
                    self.push_container(c);
                }
                for c in f.children {
                    self.push_container(c);
                }
            }
            Kind::List { .. } => {
                for c in f.children {
                    self.push_container(c);
                }
            }
            Kind::Item { ordered, checked } => {
                let content = f.content.unwrap_or_else(|| match (checked, ordered) {
                    (Some(c), _) => TipTapNode::new("todoItem").with_attr("checked", json!(c)),
                    // An item with no text keeps its list's number too (`3.` on its own).
                    (None, Some(s)) => TipTapNode::new("numberedItem").with_attr("start", json!(s)),
                    (None, None) => TipTapNode::new("bulletItem"),
                });
                let c = container(content, Some(f.children))?;
                self.push_container(c);
            }
            Kind::Quote { callout } => {
                let content = f.content.unwrap_or_else(|| match callout {
                    Some((i, c)) => TipTapNode::new("callout")
                        .with_attr("icon", i)
                        .with_attr("color", json!(c)),
                    None => TipTapNode::new("quote"),
                });
                let c = container(content, Some(f.children))?;
                self.push_container(c);
            }
        }
        Ok(())
    }

    fn event(&mut self, ev: Event<'_>) -> Result<()> {
        if let Some((_, buf)) = &mut self.code {
            match ev {
                Event::Text(t) => {
                    buf.push_str(&t);
                    return Ok(());
                }
                Event::End(TagEnd::CodeBlock) => {}
                _ => return Ok(()),
            }
        }
        if let Some(buf) = &mut self.front {
            match ev {
                Event::Text(t) => {
                    buf.push_str(&t);
                    return Ok(());
                }
                Event::End(TagEnd::MetadataBlock(_)) => {
                    self.front_done = self.front.take();
                    return Ok(());
                }
                _ => return Ok(()),
            }
        }
        match ev {
            Event::Start(tag) => self.start(tag)?,
            Event::End(tag) => self.end(tag)?,
            Event::Text(t) => {
                if self.escaped && t.starts_with('=') {
                    self.text(&format!("{ESCAPED}{t}"));
                } else {
                    self.text(&t);
                }
            }
            Event::Code(t) => {
                let mut n = TipTapNode::text(&t);
                let mut m = self.marks.clone();
                m.push(TipTapMark {
                    kind: "code".into(),
                    attrs: None,
                });
                n.marks = Some(m);
                self.inline.push(n);
            }
            Event::InlineMath(t) => self
                .inline
                .push(TipTapNode::new("mathInline").with_attr("latex", json!(t.to_string()))),
            Event::DisplayMath(t) => {
                if self.heading.is_none() && self.table.is_none() {
                    self.display_math.push(t.to_string());
                } else {
                    self.inline.push(
                        TipTapNode::new("mathInline").with_attr("latex", json!(t.to_string())),
                    );
                }
            }
            Event::Html(t) => {
                // One event per line of an HTML block, its line end included: the lines of the block are one
                // paragraph, broken where the source breaks them, with no trailing line end (fix round 2B). A comment
                // block is left out whole.
                let first = !self.html_lines;
                self.html_lines = true;
                if (first && t.trim_start().starts_with("<!--")) || self.html_comment {
                    if first {
                        self.callout_look(&t);
                    }
                    self.html_comment = true;
                    return Ok(());
                }
                let line = t.trim_end_matches(['\n', '\r']);
                if !first {
                    self.inline.push(TipTapNode::new("hardBreak"));
                }
                // A line that is only `<br>` is a line break, as the export writes an empty line where Markdown has
                // none (the first block under an item with nothing after its marker) (fix round 5).
                if is_br(line) {
                    self.inline.push(TipTapNode::new("hardBreak"));
                } else {
                    self.text(line);
                }
            }
            Event::InlineHtml(t) => {
                if t.trim_start().starts_with("<!--") {
                    return Ok(());
                }
                // `<br>` is a line break and `<u>…</u>` underlines, as Ultranote's export writes them (fix round 3);
                // other HTML stays as written.
                if is_br(&t) {
                    self.inline.push(TipTapNode::new("hardBreak"));
                } else if t.eq_ignore_ascii_case("<u>") {
                    self.marks.push(TipTapMark {
                        kind: "underline".into(),
                        attrs: None,
                    });
                } else if t.eq_ignore_ascii_case("</u>") {
                    self.pop_mark("underline");
                } else {
                    self.text(&t);
                }
            }
            Event::FootnoteReference(t) => self.text(&format!("[^{t}]")),
            Event::SoftBreak => self.text(" "),
            Event::HardBreak => self.inline.push(TipTapNode::new("hardBreak")),
            Event::Rule => {
                self.flush_inline()?;
                self.place(TipTapNode::new("divider"))?;
            }
            Event::TaskListMarker(c) => {
                if let Some(Frame {
                    kind: Kind::Item { checked, .. },
                    ..
                }) = self.frames.last_mut()
                {
                    *checked = Some(c);
                }
            }
        }
        Ok(())
    }

    fn start(&mut self, tag: Tag<'_>) -> Result<()> {
        match tag {
            Tag::Paragraph => {
                self.flush_inline()?;
            }
            Tag::Heading { level, .. } => {
                self.flush_inline()?;
                self.heading = Some(match level {
                    HeadingLevel::H1 => 1,
                    HeadingLevel::H2 => 2,
                    _ => 3,
                });
            }
            Tag::BlockQuote(kind) => {
                self.flush_inline()?;
                self.push_frame(Kind::Quote {
                    callout: kind.map(alert_icon),
                });
            }
            Tag::CodeBlock(kind) => {
                self.flush_inline()?;
                let lang = match kind {
                    CodeBlockKind::Fenced(info) => {
                        info.split_whitespace().next().unwrap_or("").to_owned()
                    }
                    CodeBlockKind::Indented => String::new(),
                };
                self.code = Some((lang, String::new()));
            }
            Tag::HtmlBlock => {
                self.flush_inline()?;
                self.html_lines = false;
                self.html_comment = false;
            }
            Tag::List(start) => {
                self.flush_inline()?;
                self.push_frame(Kind::List { ordered: start });
            }
            Tag::Item => {
                self.flush_inline()?;
                let ordered = match self.frames.last() {
                    Some(Frame {
                        kind: Kind::List { ordered },
                        ..
                    }) => *ordered,
                    _ => None,
                };
                self.push_frame(Kind::Item {
                    ordered,
                    checked: None,
                });
            }
            Tag::FootnoteDefinition(_)
            | Tag::DefinitionList
            | Tag::DefinitionListTitle
            | Tag::DefinitionListDefinition => {
                self.flush_inline()?;
            }
            Tag::Table(_) => {
                self.flush_inline()?;
                self.table = Some(Vec::new());
            }
            Tag::TableHead | Tag::TableRow => {
                if let Some(t) = &mut self.table {
                    t.push(Vec::new());
                }
            }
            Tag::TableCell => self.inline.clear(),
            Tag::Emphasis => self.marks.push(TipTapMark {
                kind: "italic".into(),
                attrs: None,
            }),
            Tag::Strong => self.marks.push(TipTapMark {
                kind: "bold".into(),
                attrs: None,
            }),
            Tag::Strikethrough => self.marks.push(TipTapMark {
                kind: "strike".into(),
                attrs: None,
            }),
            Tag::Superscript | Tag::Subscript => {}
            Tag::Link {
                link_type,
                dest_url,
                ..
            } => {
                let dest = dest_url.to_string();
                let wiki = matches!(link_type, LinkType::WikiLink { .. });
                let decoded = percent_decode(&dest);
                let local = !wiki
                    && !allowed_href(&dest)
                    && !dest.contains("://")
                    && !dest.starts_with('#');
                if wiki && decoded.trim().is_empty() {
                    self.links.push(LinkState::EmptyWiki {
                        start: self.inline.len(),
                        target: dest.clone(),
                        pothole: matches!(link_type, LinkType::WikiLink { has_pothole: true }),
                    });
                } else if wiki || local {
                    let target = decoded.split('#').next().unwrap_or("").to_owned();
                    let id = if target.is_empty() {
                        None
                    } else {
                        self.r.page(&target)
                    };
                    let heading = decoded
                        .split_once('#')
                        .and_then(|(_, h)| h.rsplit('#').next())
                        .map(str::trim)
                        .filter(|h| wiki && !h.is_empty() && !h.starts_with('^'))
                        .map(str::to_owned);
                    let file = (id.is_none() && local && !target.is_empty())
                        .then(|| self.r.asset(&target))
                        .flatten();
                    let start = self.inline.len();
                    self.links.push(match file {
                        Some(asset) => LinkState::File {
                            asset,
                            name: target.rsplit('/').next().unwrap_or(&target).to_owned(),
                            start,
                        },
                        None => LinkState::Page {
                            id,
                            target,
                            heading,
                            start,
                        },
                    });
                } else if allowed_href(&dest) {
                    self.marks.push(TipTapMark {
                        kind: "link".into(),
                        attrs: Some(serde_json::Map::from_iter([(
                            "href".to_owned(),
                            json!(dest),
                        )])),
                    });
                    self.links.push(LinkState::Href);
                } else if let Some((id, block)) = crate::doc::parse_internal_href(&dest)
                    && let Some(title) = self.r.page_by_id(&id)
                {
                    // A link to a page of this workspace (as the export writes pages outside it): kept as a link to
                    // the page, or a mention of it (fix round 5). One to a page that isn't there keeps its text only.
                    self.marks.push(TipTapMark {
                        kind: "link".into(),
                        attrs: Some(serde_json::Map::from_iter([(
                            "href".to_owned(),
                            json!(dest),
                        )])),
                    });
                    self.links.push(LinkState::Internal {
                        id,
                        title,
                        block: block.is_some(),
                        start: self.inline.len(),
                    });
                } else {
                    // Disallowed schemes (javascript:, data:, …) and in-page anchors become plain text.
                    self.links.push(LinkState::Page {
                        id: None,
                        target: String::new(),
                        heading: None,
                        start: self.inline.len(),
                    });
                }
            }
            Tag::Image { dest_url, .. } => {
                self.links.push(LinkState::Image {
                    src: percent_decode(&dest_url),
                    alt: String::new(),
                });
            }
            Tag::MetadataBlock(_) => self.front = Some(String::new()),
        }
        Ok(())
    }

    fn end(&mut self, tag: TagEnd) -> Result<()> {
        match tag {
            TagEnd::Paragraph => {
                if !self.display_math.is_empty() && plain(&self.inline).trim().is_empty() {
                    self.inline.clear();
                    self.ref_lead = false;
                    // `$$⏎x^2⏎$$` (as the export writes it) holds `⏎x^2⏎`: the block's formula is `x^2`, or each
                    // round trip would add a blank line on either side and the next import would read three paragraphs.
                    for m in std::mem::take(&mut self.display_math) {
                        self.place(
                            TipTapNode::new("mathBlock").with_attr("latex", json!(m.trim())),
                        )?;
                    }
                    return self.flush_pending();
                }
                for m in std::mem::take(&mut self.display_math) {
                    self.inline
                        .push(TipTapNode::new("mathInline").with_attr("latex", json!(m)));
                }
                self.flush_inline()?;
            }
            TagEnd::Heading(_) => {
                let level = self.heading.take().unwrap_or(1);
                self.ref_lead = false;
                self.end_underline();
                let mut nodes = std::mem::take(&mut self.inline);
                join_texts(&mut nodes);
                let text = plain(&nodes).trim().to_owned();
                if level == 1 && self.title.is_none() {
                    self.title = Some(text.clone());
                    // A `title:` in the front matter names the page; a heading that says something else then
                    // stays in the text (one that repeats it, as Ultranote's own export writes, does not).
                    let titled = self
                        .front_done
                        .as_deref()
                        .map(parse_front_matter)
                        .is_some_and(|fm| {
                            fm.iter().any(|(k, v)| {
                                k.eq_ignore_ascii_case("title")
                                    && !v.trim().is_empty()
                                    && !v.trim().eq_ignore_ascii_case(text.trim())
                            })
                        });
                    if self.opts.drop_first_h1
                        && !titled
                        && self.first_block
                        && self.frames.len() == 1
                    {
                        self.first_block = false;
                        self.title_dropped = true;
                        return self.flush_pending();
                    }
                }
                self.place(
                    TipTapNode::new("heading")
                        .with_attr("level", json!(level))
                        .with_content(nodes),
                )?;
                self.flush_pending()?;
            }
            TagEnd::BlockQuote(_) => {
                self.flush_inline()?;
                self.pop_frame()?;
            }
            TagEnd::CodeBlock => {
                let (lang, mut body) = self.code.take().unwrap_or_default();
                if body.ends_with('\n') {
                    body.pop();
                }
                if lang == "emp-block"
                    && let Ok(node) = serde_json::from_str::<TipTapNode>(&body)
                    && (node.kind == "blockContainer" || SCHEMA.is_block_content(&node.kind))
                {
                    // The whole block (its container, nested blocks inside), or a bare block as earlier builds
                    // wrote it (`{"type":"chart","attrs":…}`), which gets a container of its own.
                    let block = if node.kind == "blockContainer" {
                        node
                    } else {
                        container(node, None)?
                    };
                    self.first_block = false;
                    self.push_container(block);
                    return Ok(());
                }
                let mut n = TipTapNode::new("codeBlock").with_attr(
                    "language",
                    if lang.is_empty() {
                        Value::Null
                    } else {
                        json!(lang)
                    },
                );
                if !body.is_empty() {
                    n = n.with_content(vec![TipTapNode::text(&body)]);
                }
                self.place(n)?;
            }
            TagEnd::HtmlBlock => {
                self.flush_inline()?;
                self.html_lines = false;
                self.html_comment = false;
            }
            TagEnd::List(_) => {
                self.flush_inline()?;
                self.pop_frame()?;
            }
            TagEnd::Item => {
                self.flush_inline()?;
                self.pop_frame()?;
            }
            TagEnd::FootnoteDefinition
            | TagEnd::DefinitionList
            | TagEnd::DefinitionListTitle
            | TagEnd::DefinitionListDefinition => {
                self.flush_inline()?;
            }
            TagEnd::TableCell => {
                self.ref_lead = false;
                self.end_underline();
                let mut cell = std::mem::take(&mut self.inline);
                join_texts(&mut cell);
                if let Some(t) = &mut self.table
                    && let Some(row) = t.last_mut()
                {
                    row.push(cell);
                }
            }
            TagEnd::TableHead | TagEnd::TableRow => {}
            TagEnd::Table => {
                let rows = self.table.take().unwrap_or_default();
                let width = rows.iter().map(Vec::len).max().unwrap_or(0).max(1);
                let rows: Vec<TipTapNode> = rows
                    .into_iter()
                    .filter(|r| !r.is_empty())
                    .map(|mut r| {
                        r.resize_with(width, Vec::new);
                        TipTapNode::new("tableRow").with_content(
                            r.into_iter()
                                .map(|c| TipTapNode::new("tableCell").with_content(c))
                                .collect(),
                        )
                    })
                    .collect();
                if !rows.is_empty() {
                    self.place(
                        TipTapNode::new("table")
                            .with_attr("headerRow", json!(true))
                            .with_content(rows),
                    )?;
                }
            }
            TagEnd::Emphasis => self.pop_mark("italic"),
            TagEnd::Strong => self.pop_mark("bold"),
            TagEnd::Strikethrough => self.pop_mark("strike"),
            TagEnd::Superscript | TagEnd::Subscript => {}
            TagEnd::Link => match self.links.pop() {
                Some(LinkState::Href) => {
                    if let Some(i) = self.marks.iter().rposition(|m| m.kind == "link") {
                        self.marks.remove(i);
                    }
                }
                Some(LinkState::Page {
                    id,
                    target,
                    heading,
                    start,
                }) => {
                    let label_nodes: Vec<TipTapNode> =
                        self.inline.drain(start.min(self.inline.len())..).collect();
                    let label = plain(&label_nodes);
                    match id {
                        Some(id) => {
                            let mut m = TipTapNode::new("mention")
                                .with_attr("kind", json!("page"))
                                .with_attr("pageId", json!(id));
                            if let Some(h) = heading {
                                m = m.with_attr("heading", json!(h));
                            }
                            self.inline.push(m);
                        }
                        None => {
                            if !target.is_empty() {
                                self.unresolved.push(target.clone());
                            }
                            let t = if label.is_empty() { target } else { label };
                            self.text(&t);
                        }
                    }
                }
                Some(LinkState::File { asset, name, start }) => {
                    let label = plain(&self.inline[start.min(self.inline.len())..]);
                    // Its own name is on the block already, when nothing else is said beside it.
                    let plain_name = exported_name(&name).unwrap_or(&name);
                    self.file_label = [name.as_str(), plain_name]
                        .iter()
                        .any(|n| {
                            label.trim() == *n
                                || crate::backup::export::safe_file_name(label.trim()) == *n
                        })
                        .then_some(label);
                    self.pending
                        .push(TipTapNode::new("file").with_attr("assetId", json!(asset)));
                }
                Some(LinkState::Internal {
                    id,
                    title,
                    block,
                    start,
                }) => {
                    if let Some(i) = self.marks.iter().rposition(|m| m.kind == "link") {
                        self.marks.remove(i);
                    }
                    let start = start.min(self.inline.len());
                    let label = plain(&self.inline[start..]);
                    let label = label.trim();
                    // The export writes a mention as the page's name (`Untitled` for a page with none, `Linked page`
                    // when the name was not known): that text is the mention again.
                    let named = label == title.trim()
                        || (title.trim().is_empty() && label == "Untitled")
                        || label == "Linked page";
                    if !block && named {
                        self.inline.truncate(start);
                        self.inline.push(
                            TipTapNode::new("mention")
                                .with_attr("kind", json!("page"))
                                .with_attr("pageId", json!(id)),
                        );
                    }
                }
                Some(LinkState::EmptyWiki {
                    start,
                    target,
                    pothole,
                }) => {
                    let label: Vec<TipTapNode> =
                        self.inline.drain(start.min(self.inline.len())..).collect();
                    let label = plain(&label);
                    self.text(&if pothole {
                        format!("[[{target}|{label}]]")
                    } else {
                        format!("[[{label}]]")
                    });
                }
                _ => {}
            },
            TagEnd::Image => {
                if let Some(LinkState::Image { src, alt }) = self.links.pop() {
                    let block = if is_remote(&src) {
                        Some(TipTapNode::new("image").with_attr("pendingUrl", json!(src)))
                    } else {
                        // Our own export writes the caption there; elsewhere it is mostly the name of the file.
                        let ours = exported_name(src.rsplit('/').next().unwrap_or(&src)).is_some();
                        self.r.asset(&src).map(|a| {
                            let b = TipTapNode::new("image").with_attr("assetId", json!(a));
                            if ours && !alt.trim().is_empty() {
                                b.with_attr("caption", json!(alt.trim()))
                            } else {
                                b
                            }
                        })
                    };
                    match block {
                        Some(b) => self.pending.push(b),
                        None => {
                            if let Some(id) = self.r.page(&src) {
                                self.pending.push(
                                    TipTapNode::new("pageLink").with_attr("pageId", json!(id)),
                                );
                            } else {
                                self.unresolved.push(src.clone());
                                self.text(&format!("[{src}]"));
                            }
                        }
                    }
                }
            }
            TagEnd::MetadataBlock(_) => {}
        }
        Ok(())
    }
}

/// Stands before a `=` that was written `\=` until [`highlights`] has read the text, so `\==word==` stays as it is.
const ESCAPED: char = '\u{E00F}';

/// `==words==` (as Obsidian and others write it, and as the export writes the mark) becomes highlighted text, also
/// around bold or a link. Nothing but a letter, a digit or a sign may stand just inside the marks: `a == b == c` is
/// text.
fn highlights(nodes: &mut Vec<TipTapNode>) {
    let plain =
        |n: &TipTapNode| n.kind == "text" && !n.marks.iter().flatten().any(|m| m.kind == "code");
    if !nodes.iter().any(|n| {
        plain(n)
            && n.text
                .as_deref()
                .is_some_and(|t| t.contains("==") || t.contains(ESCAPED))
    }) {
        return;
    }
    // The text as one row of characters, each knowing its node; anything else is one character that closes nothing.
    let mut row: Vec<(char, usize)> = Vec::new();
    for (i, n) in nodes.iter().enumerate() {
        match (plain(n), n.kind.as_str()) {
            (true, _) => row.extend(n.text.as_deref().unwrap_or("").chars().map(|c| (c, i))),
            (false, "hardBreak") => row.push(('\n', i)),
            _ => row.push(('\u{FFFC}', i)),
        }
    }
    let at = |i: usize| row.get(i).map(|(c, _)| *c);
    let pair = |i: usize| {
        at(i) == Some('=')
            && at(i + 1) == Some('=')
            && at(i + 2) != Some('=')
            && (i == 0 || !matches!(at(i - 1), Some('=' | ESCAPED)))
    };
    let mut lit = vec![false; row.len()];
    let mut gone = vec![false; row.len()];
    let mut i = 0;
    while i < row.len() {
        if !pair(i) || at(i + 2).is_none_or(char::is_whitespace) {
            i += 1;
            continue;
        }
        let end = (i + 3..row.len())
            .take_while(|j| at(*j) != Some('\n'))
            .find(|j| at(*j) == Some('='))
            .filter(|j| pair(*j) && !at(*j - 1).is_none_or(char::is_whitespace));
        let Some(end) = end else {
            i += 2;
            continue;
        };
        for k in [i, i + 1, end, end + 1] {
            gone[k] = true;
        }
        lit[i + 2..end].fill(true);
        i = end + 2;
    }
    let mut out: Vec<TipTapNode> = Vec::with_capacity(nodes.len());
    let mut k = 0;
    for (n, node) in nodes.drain(..).enumerate() {
        let from = k;
        while k < row.len() && row[k].1 == n {
            k += 1;
        }
        if !plain(&node) {
            out.push(node);
            continue;
        }
        let mut j = from;
        while j < k {
            let on = lit[j];
            let mut text = String::new();
            while j < k && (gone[j] || lit[j] == on) {
                if !gone[j] && row[j].0 != ESCAPED {
                    text.push(row[j].0);
                }
                j += 1;
            }
            if text.is_empty() {
                continue;
            }
            let mut piece = TipTapNode::text(&text);
            let mut marks = node.marks.clone().unwrap_or_default();
            if on {
                marks.push(TipTapMark {
                    kind: "highlight".into(),
                    attrs: json!({ "color": "yellow" }).as_object().cloned(),
                });
            }
            piece.marks = Some(marks).filter(|m| !m.is_empty());
            out.push(piece);
        }
    }
    *nodes = out;
}

/// [`highlights`] in every line of a document.
fn highlight_all(nodes: &mut Vec<TipTapNode>) {
    highlights(nodes);
    for n in nodes {
        if n.kind != "codeBlock"
            && let Some(c) = &mut n.content
        {
            highlight_all(c);
        }
    }
}

/// Converts Markdown to a normalised TipTap document.
pub fn convert(md: &str, opts: MdOptions, r: &mut dyn Resolve) -> Result<MdResult> {
    if md.len() > MAX_MARKDOWN_BYTES {
        return Err(StoreError::TooLarge("markdown file"));
    }
    let md = md.strip_prefix('\u{feff}').unwrap_or(md);
    let mut o = Options::empty();
    o.insert(Options::ENABLE_TABLES);
    o.insert(Options::ENABLE_STRIKETHROUGH);
    o.insert(Options::ENABLE_TASKLISTS);
    o.insert(Options::ENABLE_FOOTNOTES);
    o.insert(Options::ENABLE_MATH);
    o.insert(Options::ENABLE_GFM);
    o.insert(Options::ENABLE_WIKILINKS);
    o.insert(Options::ENABLE_YAML_STYLE_METADATA_BLOCKS);
    let mut b = Builder {
        r,
        frames: vec![Frame {
            kind: Kind::Root,
            content: None,
            children: Vec::new(),
        }],
        inline: Vec::new(),
        marks: Vec::new(),
        links: Vec::new(),
        code: None,
        heading: None,
        table: None,
        display_math: Vec::new(),
        html_lines: false,
        html_comment: false,
        ref_lead: false,
        pending: Vec::new(),
        file_label: None,
        front: None,
        front_done: None,
        title: None,
        title_dropped: false,
        first_block: true,
        escaped: false,
        opts,
        tags: Vec::new(),
        unresolved: Vec::new(),
    };
    for (ev, range) in Parser::new_ext(md, o).into_offset_iter() {
        if let Event::Text(t) = &ev
            && b.reads_text()
        {
            let as_written = md.get(range.clone()) == Some(t.as_ref());
            b.escaped = as_written && md[..range.start].ends_with('\\');
            if as_written {
                b.collect_tags(md, range.start, t);
            }
            if b.inline.is_empty() {
                b.ref_lead = !as_written && t.starts_with(char::is_whitespace);
            }
        }
        b.event(ev)?;
    }
    let front_src = b.front_done.take().or_else(|| b.front.take());
    b.flush_inline()?;
    while b.frames.len() > 1 {
        b.pop_frame()?;
    }
    let front_matter = front_src
        .as_deref()
        .map(parse_front_matter)
        .unwrap_or_default();
    let mut blocks = b.frames.pop().map(|f| f.children).unwrap_or_default();
    // The page's own metadata (an Ultranote / Obsidian export's title, id and dates) is not shown again.
    let shown: Vec<&(String, String)> = front_matter
        .iter()
        .filter(|(k, _)| {
            !matches!(
                k.to_ascii_lowercase().as_str(),
                "title" | "id" | "emp_id" | "created" | "updated" | "aliases" | "ultranote"
            )
        })
        .collect();
    if opts.front_matter_callout && !shown.is_empty() {
        let mut inl = Vec::new();
        for (i, (k, v)) in shown.iter().enumerate() {
            if i > 0 {
                inl.push(TipTapNode::new("hardBreak"));
            }
            inl.push(TipTapNode::text(&format!("{k}: {v}")));
        }
        blocks.insert(
            0,
            container(
                TipTapNode::new("callout")
                    .with_attr("icon", crate::icons::lucide_attr("clipboard-list"))
                    .with_attr("color", json!("gray"))
                    .with_content(inl),
                None,
            )?,
        );
    }
    if opts.tags_line && !b.tags.is_empty() {
        let line = format!(
            "Tags: {}",
            b.tags
                .iter()
                .map(|t| format!("#{t}"))
                .collect::<Vec<_>>()
                .join(" ")
        );
        blocks.push(container(
            TipTapNode::new("paragraph").with_content(vec![TipTapNode::text(&line)]),
            None,
        )?);
    }
    let mut doc = if blocks.is_empty() {
        TipTapDoc::empty()?
    } else {
        TipTapDoc::from_blocks(blocks)
    };
    highlight_all(&mut doc.content);
    normalize(&mut doc)?;
    Ok(MdResult {
        doc,
        title: b.title.map(|t| t.replace(ESCAPED, "")),
        title_dropped: b.title_dropped,
        front_matter,
        tags: b.tags,
        unresolved: b.unresolved,
    })
}

#[cfg(test)]
mod highlight_tests {
    use super::*;
    use crate::doc::NoResolver;
    use crate::doc::markdown::to_markdown;

    fn marked(md: &str) -> Vec<(String, bool)> {
        let doc = convert(md, MdOptions::default(), &mut NoResolve)
            .unwrap()
            .doc;
        let mut out: Vec<(String, bool)> = Vec::new();
        fn walk(n: &TipTapNode, out: &mut Vec<(String, bool)>) {
            if n.kind == "text" {
                let lit = n.marks.iter().flatten().any(|m| m.kind == "highlight");
                let t = n.text.clone().unwrap_or_default();
                match out.last_mut() {
                    Some((s, l)) if *l == lit => s.push_str(&t),
                    _ => out.push((t, lit)),
                }
            }
            n.children().iter().for_each(|c| walk(c, out));
        }
        doc.content.iter().for_each(|n| walk(n, &mut out));
        out
    }
    fn p(parts: &[(&str, bool)]) -> Vec<(String, bool)> {
        parts.iter().map(|(t, l)| ((*t).to_owned(), *l)).collect()
    }

    struct Kitchen;
    impl Resolve for Kitchen {
        fn page(&mut self, target: &str) -> Option<String> {
            (target == "Kitchen").then(|| "0190-kitchen".to_owned())
        }
    }

    #[test]
    fn a_wiki_link_to_a_heading_keeps_the_heading() {
        let heading = |md: &str| {
            let doc = convert(md, MdOptions::default(), &mut Kitchen).unwrap().doc;
            let p = &doc.content[0].children()[0].children()[0];
            let m = p.children().iter().find(|n| n.kind == "mention").cloned();
            m.map(|m| m.attr_str("heading").unwrap_or("").to_owned())
        };
        assert_eq!(heading("See [[Kitchen#Budget]]"), Some("Budget".into()));
        assert_eq!(
            heading("See [[Kitchen#Costs#Budget]]"),
            Some("Budget".into())
        );
        assert_eq!(heading("See [[Kitchen]]"), Some(String::new()));
        assert_eq!(heading("See [[Kitchen#^a1b2]]"), Some(String::new()));
        assert_eq!(heading("See [[Attic#Budget]]"), None);
    }

    #[test]
    fn two_equals_signs_mark_a_highlight() {
        assert_eq!(
            marked("Say ==Important== twice"),
            p(&[("Say ", false), ("Important", true), (" twice", false)])
        );
        assert_eq!(
            marked("- ==**Bold** and plain== after"),
            p(&[("Bold and plain", true), (" after", false)])
        );
        assert_eq!(
            marked("| a |\n|---|\n| ==b== |"),
            p(&[("a", false), ("b", true)])
        );
        for text in [
            "a == b == c",
            "x ==",
            "== y==",
            "=====",
            "if a==b",
            "`==code==`",
        ] {
            assert!(marked(text).iter().all(|(_, lit)| !lit), "{text}");
        }
        assert_eq!(marked("\\==word=="), p(&[("==word==", false)]));
    }

    #[test]
    fn a_round_trip_keeps_highlights_and_plain_signs() {
        for md in [
            "Say ==Important== twice",
            "**==both==** here",
            "a \\==word== b",
        ] {
            let doc = convert(md, MdOptions::default(), &mut NoResolve)
                .unwrap()
                .doc;
            let back = to_markdown(&doc, &NoResolver);
            assert_eq!(marked(&back), marked(md), "{md} -> {back}");
        }
        let md = to_markdown(
            &convert(
                "Say ==Important== twice",
                MdOptions::default(),
                &mut NoResolve,
            )
            .unwrap()
            .doc,
            &NoResolver,
        );
        assert_eq!(md.trim(), "Say ==Important== twice");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct R;
    impl Resolve for R {
        fn page(&mut self, t: &str) -> Option<String> {
            (t == "Other" || t == "Other Page 0123456789abcdef0123456789abcdef.md")
                .then(|| "pg1".to_owned())
        }
        fn asset(&mut self, s: &str) -> Option<String> {
            (s == "img.png").then(|| "a".repeat(32))
        }
    }

    fn kinds(doc: &TipTapDoc) -> Vec<String> {
        doc.blocks()
            .iter()
            .map(|c| c.children()[0].kind.clone())
            .collect()
    }

    #[test]
    fn blocks_and_marks() {
        let md = "---\ntitle: Hello\ntags: [a, b]\n---\n# Title\n\nSome **bold** and [link](https://x.io) and [[Other]] and [[Missing|alias]].\n\n- [ ] todo\n- [x] done\n  - nested\n1. one\n\n> [!note] Heads up\n> body\n\n```rust\nfn main() {}\n```\n\n$$\nx^2\n$$\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n![pic](img.png)\n\n#work #home\n\n<script>alert(1)</script>\n";
        let r = convert(
            md,
            MdOptions {
                front_matter_callout: true,
                drop_first_h1: true,
                tags_line: true,
            },
            &mut R,
        )
        .unwrap();
        assert_eq!(r.title.as_deref(), Some("Title"));
        assert_eq!(
            r.front_matter,
            vec![
                ("title".into(), "Hello".into()),
                ("tags".into(), "a, b".into())
            ]
        );
        let k = kinds(&r.doc);
        assert_eq!(
            k,
            vec![
                "callout",
                // The front matter names the page ("Hello"), so the different opening heading stays.
                "heading",
                "paragraph",
                "todoItem",
                "todoItem",
                "numberedItem",
                "callout",
                "codeBlock",
                "mathBlock",
                "divider",
                "table",
                "image",
                "paragraph",
                "paragraph",
                "paragraph"
            ],
            "{k:?}"
        );
        assert_eq!(r.unresolved, vec!["Missing"]);
        assert_eq!(r.tags, vec!["work", "home"]);
        let json = serde_json::to_string(&r.doc).unwrap();
        assert!(json.contains("\"pageId\":\"pg1\""));
        assert!(json.contains("\"href\":\"https://x.io\""));
        assert!(json.contains("\"language\":\"rust\""));
        assert!(json.contains("alias"));
        assert!(json.contains("<script>"), "html is kept as literal text");
        // The nested bullet is a child of the done item (after the callout, the heading, the paragraph, the todo).
        let done = &r.doc.blocks()[4];
        assert_eq!(done.children().len(), 2);
    }

    #[test]
    fn notion_links_and_hostile_input() {
        let r = convert("See [Other Page](Other%20Page%200123456789abcdef0123456789abcdef.md) and [x](javascript:alert(1))", MdOptions::default(), &mut R).unwrap();
        let json = serde_json::to_string(&r.doc).unwrap();
        assert!(json.contains("\"pageId\":\"pg1\""));
        assert!(!json.contains("javascript"));
        let deep = ">".repeat(500) + " deep";
        assert!(convert(&deep, MdOptions::default(), &mut NoResolve).is_ok());
        let lists: String = (0..200)
            .map(|i| format!("{}- x\n", "  ".repeat(i)))
            .collect();
        assert!(convert(&lists, MdOptions::default(), &mut NoResolve).is_ok());
        assert_eq!(percent_decode("a%20b%zz"), "a b%zz");
    }

    #[test]
    fn emp_block_round_trip() {
        let c = container(
            TipTapNode::new("kpi").with_attr("label", json!("Net")),
            None,
        )
        .unwrap();
        let md = format!(
            "```emp-block\n{}\n```\n",
            serde_json::to_string(&c).unwrap()
        );
        let r = convert(&md, MdOptions::default(), &mut NoResolve).unwrap();
        assert_eq!(kinds(&r.doc), vec!["kpi"]);
    }

    /// Kinds of every block, nested ones indented (two spaces a level).
    fn tree(doc: &TipTapDoc) -> Vec<String> {
        fn walk(group: &TipTapNode, depth: usize, out: &mut Vec<String>) {
            for c in group.children() {
                let parts = c.children();
                if let Some(content) = parts.first() {
                    out.push(format!("{}{}", "  ".repeat(depth), content.kind));
                }
                for g in parts.iter().skip(1).filter(|p| p.kind == "blockGroup") {
                    walk(g, depth + 1, out);
                }
            }
        }
        let mut out = Vec::new();
        for g in &doc.content {
            walk(g, 0, &mut out);
        }
        out
    }

    #[test]
    fn a_bare_emp_block_from_earlier_builds_imports_as_a_block() {
        // Earlier exports wrote the block's content node only, also under a list item.
        let md = "Before\n\n```emp-block\n{\"type\":\"chart\",\"attrs\":{\"source\":null,\"spec\":null}}\n```\n\n- Item\n  ```emp-block\n  {\"type\":\"kpi\",\"attrs\":{\"label\":\"Net\"}}\n  ```\n\n```emp-block\n{\"type\":\"toc\"}\n```\n\nAfter\n";
        let r = convert(md, MdOptions::default(), &mut NoResolve).unwrap();
        assert_eq!(
            tree(&r.doc),
            vec![
                "paragraph",
                "chart",
                "bulletItem",
                "  kpi",
                "toc",
                "paragraph"
            ]
        );
        let json = serde_json::to_string(&r.doc).unwrap();
        assert!(json.contains("\"label\":\"Net\""), "{json}");
        // Every block got a well-formed id of its own.
        let mut ids = Vec::new();
        fn ids_of(n: &TipTapNode, out: &mut Vec<String>) {
            if n.kind == "blockContainer"
                && let Some(id) = n.attr("id").and_then(Value::as_str)
            {
                out.push(id.to_owned());
            }
            for c in n.children() {
                ids_of(c, out);
            }
        }
        for g in &r.doc.content {
            ids_of(g, &mut ids);
        }
        assert_eq!(ids.len(), 6);
        assert!(ids.iter().all(|i| crate::model::ids::is_block_id(i)));
    }

    /// Blocks with their text (a line break as ⏎), nested ones indented two spaces a level.
    fn tree_text(doc: &TipTapDoc) -> Vec<String> {
        fn walk(group: &TipTapNode, depth: usize, out: &mut Vec<String>) {
            for c in group.children() {
                let parts = c.children();
                if let Some(content) = parts.first() {
                    let text = plain(content.children()).replace('\n', "⏎");
                    let shown = if text.is_empty() || content.kind == "codeBlock" {
                        String::new()
                    } else {
                        format!(":{text}")
                    };
                    out.push(format!("{}{}{shown}", "  ".repeat(depth), content.kind));
                }
                for g in parts.iter().skip(1).filter(|p| p.kind == "blockGroup") {
                    walk(g, depth + 1, out);
                }
            }
        }
        let mut out = Vec::new();
        for g in &doc.content {
            walk(g, 0, &mut out);
        }
        out
    }

    /// Hand-written Markdown the browser preview's importer must read the same way
    /// (`src/features/editor/lib/markdownBlocks.test.ts` holds the same text and tree).
    const HAND_WRITTEN: &str = "1. Step one\n  - two-space sub\n2. Step two\n  ```js\n  two-space fence\n  ```\n3. Step three\n  > two-space quote\n\n- Bullet\n ```js\n one-space fence\n ```\n\n- Lazy item\ncontinues lazily\n- Item with  \n  a hard break\n- C\n      six-space line\n\nPara\n    four-space continuation\n\nHard  \nbreak\n\n> Quote line one\n> line two  \n> after a break\n>\n> Second quote paragraph\n\n- a\n  ```js\n  let x = 1;\n  ```\n  More of a\n  - b\n   - c\n\n10. Ten\n   - three-space bullet\n\nEnd\n";

    #[test]
    fn under_indented_lines_soft_breaks_and_lazy_lines_read_as_commonmark() {
        // A block or a sub-list is under an item only when it reaches the item's text column; a line end is a space
        // unless two spaces (or a backslash) break it; a lazy line carries the item's text on.
        let r = convert(HAND_WRITTEN, MdOptions::default(), &mut NoResolve).unwrap();
        assert_eq!(
            tree_text(&r.doc),
            vec![
                "numberedItem:Step one",
                "bulletItem:two-space sub",
                "numberedItem:Step two",
                "codeBlock",
                "numberedItem:Step three",
                "quote:two-space quote",
                "bulletItem:Bullet",
                "codeBlock",
                "bulletItem:Lazy item continues lazily",
                "bulletItem:Item with⏎a hard break",
                "bulletItem:C six-space line",
                "paragraph:Para four-space continuation",
                "paragraph:Hard⏎break",
                "quote:Quote line one line two⏎after a break",
                "  paragraph:Second quote paragraph",
                "bulletItem:a",
                "  codeBlock",
                "  paragraph:More of a",
                "  bulletItem:b",
                "  bulletItem:c",
                "numberedItem:Ten",
                "bulletItem:three-space bullet",
                "paragraph:End",
            ]
        );
    }

    #[test]
    fn an_emp_block_that_is_not_a_block_stays_code() {
        let md = "```emp-block\n{\"type\":\"text\",\"text\":\"x\"}\n```\n\n```emp-block\nnot json\n```\n";
        let r = convert(md, MdOptions::default(), &mut NoResolve).unwrap();
        assert_eq!(kinds(&r.doc), vec!["codeBlock", "codeBlock"]);
    }

    fn opts() -> MdOptions {
        MdOptions {
            front_matter_callout: true,
            drop_first_h1: true,
            tags_line: true,
        }
    }

    #[test]
    fn escaped_and_numeric_hashtags_are_not_tags_and_a_round_trip_adds_no_tags_line() {
        // docs-2a2-r3#2: Ultranote's export writes `\#project-x` and `\#42`; neither is a tag, so the import adds no
        // "Tags:" paragraph and a second round trip writes the same file.
        let md = "Meeting notes for \\#project-x and issue \\#42 today\n\nEnd\n";
        let r = convert(md, opts(), &mut NoResolve).unwrap();
        assert!(r.tags.is_empty(), "{:?}", r.tags);
        assert_eq!(
            tree_text(&r.doc),
            vec![
                "paragraph:Meeting notes for #project-x and issue #42 today",
                "paragraph:End"
            ]
        );
        let again = crate::doc::markdown::to_markdown(&r.doc, &crate::doc::NoResolver)
            .replace("\n\n", "\n");
        assert_eq!(
            again,
            "Meeting notes for \\#project-x and issue \\#42 today\nEnd\n"
        );
        // A hashtag written as one is a tag; a number, a `#` inside a word, code and alt text are not.
        let r = convert(
            "Plan #work and #home/sub, #42, a#b, (#paren) #über `#code` ![#alt](x.png)\n",
            opts(),
            &mut NoResolve,
        )
        .unwrap();
        assert_eq!(r.tags, vec!["work", "home/sub", "über"]);
        assert_eq!(
            tree_text(&r.doc).last().map(String::as_str),
            Some("paragraph:Tags: #work #home/sub #über")
        );
        // The "Tags:" line an import added is exported escaped, so the next import adds no second one.
        let first = convert("Body #alpha\n", opts(), &mut NoResolve).unwrap();
        assert_eq!(
            tree_text(&first.doc),
            vec!["paragraph:Body #alpha", "paragraph:Tags: #alpha"]
        );
        let md = crate::doc::markdown::to_markdown(&first.doc, &crate::doc::NoResolver);
        let second = convert(&md, opts(), &mut NoResolve).unwrap();
        assert!(second.tags.is_empty());
        assert_eq!(tree_text(&second.doc), tree_text(&first.doc));
        assert_eq!(
            crate::doc::markdown::to_markdown(&second.doc, &crate::doc::NoResolver),
            md
        );
    }

    #[test]
    fn an_html_block_has_no_trailing_line_end_and_text_before_an_image_no_trailing_space() {
        // docs-2a2-r3#3.
        let md = "Plain one-liner here\n\n<div>hi</div>\n\n<div>\nline two\n</div>\n\n<!-- a comment\nspanning -->\n\nText before image\n![pic](https://example.com/p.png)\n\nEnd\n";
        let r = convert(md, MdOptions::default(), &mut NoResolve).unwrap();
        assert_eq!(
            tree_text(&r.doc),
            vec![
                "paragraph:Plain one-liner here",
                "paragraph:<div>hi</div>",
                "paragraph:<div>⏎line two⏎</div>",
                "paragraph:Text before image",
                "image",
                "paragraph:End",
            ]
        );
    }

    #[test]
    fn a_math_block_keeps_its_formula_through_round_trips() {
        let r = convert("$$\nx^2\n$$\n", MdOptions::default(), &mut NoResolve).unwrap();
        let md = crate::doc::markdown::to_markdown(&r.doc, &crate::doc::NoResolver);
        assert_eq!(md, "$$\nx^2\n$$\n");
        let back = convert(&md, MdOptions::default(), &mut NoResolve).unwrap();
        assert_eq!(kinds(&back.doc), vec!["mathBlock"]);
    }

    #[test]
    fn unicode_white_space_at_paragraph_edges_is_text() {
        // Fix round 2B r3: Markdown strips only spaces, tabs and line ends around a paragraph. An ideographic space
        // indenting a CJK paragraph, a no-break space or an em space is the paragraph's own text, through export and
        // import alike.
        let paras = [
            "\u{3000}日本語の段落です。",
            "\u{a0}nbsp lead",
            "\u{2003}em space lead",
            "trailing ideographic space\u{3000}",
            "\u{3000}",
            "a⏎\u{3000}second line",
        ];
        let md = paras.join("\n\n").replace('⏎', "\\\n") + "\n";
        let r = convert(&md, MdOptions::default(), &mut NoResolve).unwrap();
        let want: Vec<String> = paras.iter().map(|p| format!("paragraph:{p}")).collect();
        assert_eq!(tree_text(&r.doc), want);
        let out = crate::doc::markdown::to_markdown(&r.doc, &crate::doc::NoResolver);
        assert_eq!(out, md);
        let back = convert(&out, MdOptions::default(), &mut NoResolve).unwrap();
        assert_eq!(tree_text(&back.doc), want);
        // Spaces and tabs around a paragraph are still Markdown's, not text.
        let r = convert("  lead and trail  \n", MdOptions::default(), &mut NoResolve).unwrap();
        assert_eq!(tree_text(&r.doc), vec!["paragraph:lead and trail"]);
    }

    // ── Parity with the browser preview (fix round 2B, docs-2a2-r3#4) ──────────────────────────────────────────────

    /// `src/features/editor/lib/markdownParity.json`: Markdown files and what this importer builds from them, and
    /// documents and the Markdown the exporter writes for them. The browser preview's importer and exporter are checked
    /// against the same file (`markdownParity.test.ts`).
    const PARITY: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../src/features/editor/lib/markdownParity.json"
    );

    struct ParityResolve;
    impl Resolve for ParityResolve {
        fn page(&mut self, t: &str) -> Option<String> {
            (t == "Known").then(|| "pgknown".to_owned())
        }
        fn asset(&mut self, s: &str) -> Option<String> {
            (s == "img.png").then(|| "asset1".to_owned())
        }
        /// Pages of the workspace (fix round 5): `pgknown` is “Known page”, `pgblank` has no title.
        fn page_by_id(&mut self, id: &str) -> Option<String> {
            match id {
                "pgknown" => Some("Known page".to_owned()),
                "pgblank" => Some(String::new()),
                _ => None,
            }
        }
    }

    fn mark_names(n: &TipTapNode) -> Vec<String> {
        let mut m: Vec<String> = n
            .marks
            .iter()
            .flatten()
            .map(|m| {
                if m.kind == "link" {
                    let href = m
                        .attrs
                        .as_ref()
                        .and_then(|a| a.get("href"))
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    format!("link:{href}")
                } else {
                    m.kind.clone()
                }
            })
            .collect();
        m.sort();
        m
    }

    /// Inline content as the parity file writes it: runs of text with the same marks merged.
    fn proj_inline(nodes: &[TipTapNode]) -> Vec<Value> {
        fn flush(run: &mut Option<(Vec<String>, String)>, out: &mut Vec<Value>) {
            if let Some((m, t)) = run.take() {
                out.push(if m.is_empty() {
                    json!(t)
                } else {
                    json!({ "marks": m, "text": t })
                });
            }
        }
        let mut out = Vec::new();
        let mut run: Option<(Vec<String>, String)> = None;
        for n in nodes {
            if n.kind == "text" {
                let t = n.text.clone().unwrap_or_default();
                if t.is_empty() {
                    continue;
                }
                let marks = mark_names(n);
                match &mut run {
                    Some((m, s)) if *m == marks => s.push_str(&t),
                    _ => {
                        flush(&mut run, &mut out);
                        run = Some((marks, t));
                    }
                }
                continue;
            }
            flush(&mut run, &mut out);
            out.push(match n.kind.as_str() {
                "hardBreak" => json!({ "br": true }),
                "mention" => json!({ "mention": n.attr_str("pageId") }),
                "mathInline" => json!({ "math": n.attr_str("latex") }),
                k => json!({ "node": k }),
            });
        }
        flush(&mut run, &mut out);
        out
    }

    fn proj_block(c: &TipTapNode) -> Value {
        let mut parts = c.children().iter();
        let Some(content) = parts.next() else {
            return Value::Null;
        };
        let mut o = serde_json::Map::new();
        o.insert("type".into(), json!(content.kind));
        let attr = |k: &str| content.attr(k).cloned().unwrap_or(Value::Null);
        match content.kind.as_str() {
            "heading" => {
                o.insert("level".into(), attr("level"));
            }
            "numberedItem" => {
                o.insert("start".into(), attr("start"));
            }
            "todoItem" => {
                o.insert("checked".into(), attr("checked"));
            }
            "codeBlock" => {
                o.insert("language".into(), attr("language"));
                o.insert("code".into(), json!(crate::doc::walk::inline_text(content)));
            }
            "callout" => {
                let icon = content
                    .attr("icon")
                    .and_then(|i| i.get("v"))
                    .cloned()
                    .unwrap_or(Value::Null);
                o.insert("icon".into(), icon);
                o.insert("color".into(), attr("color"));
            }
            "mathBlock" => {
                o.insert("latex".into(), attr("latex"));
            }
            "image" => {
                o.insert("assetId".into(), attr("assetId"));
                o.insert("pendingUrl".into(), attr("pendingUrl"));
            }
            "pageLink" => {
                o.insert("pageId".into(), attr("pageId"));
            }
            "table" => {
                o.insert("headerRow".into(), attr("headerRow"));
                let rows: Vec<Value> = content
                    .children()
                    .iter()
                    .map(|r| {
                        json!(
                            r.children()
                                .iter()
                                .map(|cell| json!(proj_inline(cell.children())))
                                .collect::<Vec<_>>()
                        )
                    })
                    .collect();
                o.insert("rows".into(), json!(rows));
            }
            _ => {}
        }
        if matches!(
            content.kind.as_str(),
            "paragraph"
                | "heading"
                | "bulletItem"
                | "numberedItem"
                | "todoItem"
                | "toggle"
                | "quote"
                | "callout"
        ) {
            let t = proj_inline(content.children());
            if !t.is_empty() {
                o.insert("text".into(), json!(t));
            }
        }
        let kids: Vec<Value> = parts
            .filter(|p| p.kind == "blockGroup")
            .flat_map(|g| g.children().iter().map(proj_block))
            .collect();
        if !kids.is_empty() {
            o.insert("children".into(), json!(kids));
        }
        Value::Object(o)
    }

    /// What a Markdown file imports as, as the parity file writes it (options as the folder import uses them).
    fn proj_import(md: &str) -> Value {
        let r = convert(md, opts(), &mut ParityResolve).unwrap();
        let named = r
            .front_matter
            .iter()
            .find(|(k, v)| k.eq_ignore_ascii_case("title") && !v.trim().is_empty())
            .map(|(_, v)| v.clone())
            .or_else(|| r.title.clone().filter(|_| r.title_dropped));
        let blocks: Vec<Value> = r
            .doc
            .content
            .iter()
            .flat_map(|g| g.children().iter().map(proj_block))
            .collect();
        json!({ "blocks": blocks, "tags": r.tags, "title": named, "unresolved": r.unresolved })
    }

    #[test]
    fn markdown_parity_fixture() {
        let text = std::fs::read_to_string(PARITY).unwrap();
        let mut file: Value = serde_json::from_str(&text).unwrap();
        let update = std::env::var_os("UPDATE_MD_PARITY").is_some();
        let mut failures = Vec::new();
        for case in file["import"].as_array_mut().unwrap() {
            let md = case["md"].as_str().unwrap().to_owned();
            let got = proj_import(&md);
            if update {
                case["expect"] = got;
            } else if case["expect"] != got {
                failures.push(format!(
                    "import “{}”:\nexpected {}\n     got {}",
                    case["name"], case["expect"], got
                ));
            }
        }
        for case in file["export"].as_array_mut().unwrap() {
            let doc: TipTapDoc = serde_json::from_value(case["doc"].clone()).unwrap();
            let md = crate::doc::markdown::to_markdown(&doc, &crate::doc::NoResolver);
            let back = proj_import(&md);
            if update {
                case["md"] = json!(md);
                case["back"] = back;
            } else if case["md"] != json!(md) || case["back"] != back {
                failures.push(format!(
                    "export “{}”:\nexpected {}\n     got {}\nback expected {}\n          got {}",
                    case["name"],
                    case["md"],
                    json!(md),
                    case["back"],
                    back
                ));
            }
        }
        if update {
            let out = serde_json::to_string_pretty(&file).unwrap() + "\n";
            std::fs::write(PARITY, out).unwrap();
        }
        assert!(failures.is_empty(), "{}", failures.join("\n\n"));
    }
}
