//! Word documents (`.docx`, as Word, Pages and Google Docs write them) → HTML for the page converter ([`super::html`]):
//! headings, paragraphs, bold, italic, underline, strikethrough, links, lists, quotes, tables and pictures. What a page
//! has no place for (comments, footnotes, text boxes, equations) is counted, so that the import can say so.
//!
//! Every part is read with `quick-xml`, which resolves no DTD and no custom entity, out of an archive that passed the
//! §9.16 pre-scan ([`ZipFs`]).

use std::collections::{BTreeMap, HashMap};

use quick_xml::Reader;
use quick_xml::events::{BytesStart, Event};

use super::zipfs::ZipFs;
use crate::{Result, StoreError, ZipLimits};

/// Most text of a document part that is read.
const MAX_PART: usize = 64 * 1024 * 1024;
/// Deepest list level (Word has nine).
const MAX_LEVEL: usize = 8;

/// A Word document as HTML.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Docx {
    /// The page body.
    pub html: String,
    /// Its title: the text in the "Title" style, else the first top heading at the very start.
    pub title: Option<String>,
    /// Pictures by the name `html` refers to (`media/image1.png`).
    pub media: BTreeMap<String, Vec<u8>>,
    /// What was left out, in words ("2 comments").
    pub left_out: Vec<String>,
}

/// `true` when an archive holds a Word document.
#[must_use]
pub fn is_docx(zip: &ZipFs) -> bool {
    zip.files.contains_key("word/document.xml")
}

#[derive(Clone, Debug, Default)]
struct Style {
    name: String,
    based_on: Option<String>,
    outline: Option<u8>,
    list: Option<(String, usize)>,
}

#[derive(Default)]
struct Parts {
    styles: HashMap<String, Style>,
    /// `numId` → level → is the level numbered (else bullets).
    lists: HashMap<String, Vec<Option<bool>>>,
    /// Relationship → `(target, external)`.
    rels: HashMap<String, (String, bool)>,
}

fn attr(e: &BytesStart<'_>, key: &[u8]) -> Option<String> {
    e.attributes()
        .with_checks(false)
        .flatten()
        .find(|a| a.key.local_name().as_ref().as_bytes() == key)
        .and_then(|a| {
            a.normalized_value(quick_xml::XmlVersion::Implicit1_0)
                .ok()
                .map(std::borrow::Cow::into_owned)
        })
}

fn local(e: &BytesStart<'_>) -> String {
    String::from_utf8_lossy(e.local_name().as_ref().as_bytes()).into_owned()
}

/// A switch such as `<w:b/>`: on unless it says `0`, `false` or `none`.
fn on(e: &BytesStart<'_>) -> bool {
    !matches!(
        attr(e, b"val").as_deref(),
        Some("0" | "false" | "none" | "off")
    )
}

fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            c if c.is_control() && c != '\n' => {}
            c => out.push(c),
        }
    }
    out
}

/// Visits every start (empty elements too) and end of a part.
fn each(xml: &[u8], mut f: impl FnMut(&str, Option<&BytesStart<'_>>)) {
    let mut r = Reader::from_reader(xml);
    r.config_mut().check_end_names = false;
    let mut buf = Vec::new();
    loop {
        match r.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => f(&local(&e), Some(&e)),
            Ok(Event::Empty(e)) => {
                let n = local(&e);
                f(&n, Some(&e));
                f(&n, None);
            }
            Ok(Event::End(e)) => f(
                &String::from_utf8_lossy(e.local_name().as_ref().as_bytes()),
                None,
            ),
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
}

fn read_parts(zip: &ZipFs) -> Parts {
    let mut p = Parts::default();
    let part = |name: &str| zip.files.get(name).map(Vec::as_slice).unwrap_or_default();
    each(part("word/_rels/document.xml.rels"), |n, e| {
        if let ("Relationship", Some(e)) = (n, e)
            && let (Some(id), Some(target)) = (attr(e, b"Id"), attr(e, b"Target"))
        {
            let external = attr(e, b"TargetMode").as_deref() == Some("External");
            p.rels.insert(id, (target, external));
        }
    });
    let mut cur: Option<(String, Style)> = None;
    each(part("word/styles.xml"), |n, e| match (n, e) {
        ("style", Some(e)) => {
            cur = attr(e, b"styleId").map(|id| (id, Style::default()));
        }
        ("style", None) => {
            if let Some((id, s)) = cur.take() {
                p.styles.insert(id, s);
            }
        }
        (n, Some(e)) => {
            let Some((_, s)) = cur.as_mut() else { return };
            match n {
                "name" => s.name = attr(e, b"val").unwrap_or_default().to_lowercase(),
                "basedOn" => s.based_on = attr(e, b"val"),
                "outlineLvl" => s.outline = attr(e, b"val").and_then(|v| v.parse().ok()),
                "numId" => {
                    let level = s.list.as_ref().map_or(0, |l| l.1);
                    s.list = attr(e, b"val").map(|id| (id, level));
                }
                "ilvl" => {
                    let level = attr(e, b"val").and_then(|v| v.parse().ok()).unwrap_or(0);
                    let id = s.list.as_ref().map(|l| l.0.clone()).unwrap_or_default();
                    s.list = Some((id, level));
                }
                _ => {}
            }
        }
        _ => {}
    });
    let mut kinds: HashMap<String, Vec<Option<bool>>> = HashMap::new();
    let mut abstract_id = String::new();
    let mut level = 0usize;
    let mut num = String::new();
    let mut of_num: Vec<(String, String)> = Vec::new();
    each(part("word/numbering.xml"), |n, e| {
        let Some(e) = e else { return };
        match n {
            "abstractNum" => abstract_id = attr(e, b"abstractNumId").unwrap_or_default(),
            "lvl" => {
                level = attr(e, b"ilvl")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(0)
                    .min(MAX_LEVEL);
            }
            "numFmt" => {
                let list = kinds
                    .entry(abstract_id.clone())
                    .or_insert_with(|| vec![None; MAX_LEVEL + 1]);
                list[level] = match attr(e, b"val").as_deref() {
                    Some("none") => None,
                    Some("bullet") => Some(false),
                    _ => Some(true),
                };
            }
            "num" => num = attr(e, b"numId").unwrap_or_default(),
            "abstractNumId" => {
                of_num.push((num.clone(), attr(e, b"val").unwrap_or_default()));
            }
            _ => {}
        }
    });
    for (id, a) in of_num {
        if let Some(k) = kinds.get(&a) {
            p.lists.insert(id, k.clone());
        }
    }
    p
}

impl Parts {
    /// What a paragraph style stands for, its parents included.
    fn look(&self, id: &str) -> (Option<u8>, bool, bool, Option<(String, usize)>) {
        let (mut heading, mut title, mut quote, mut list) = (None, false, false, None);
        let mut at = Some(id.to_owned());
        for _ in 0..12 {
            let Some(s) = at.as_deref().and_then(|id| self.styles.get(id)) else {
                break;
            };
            title |= s.name == "title";
            quote |= s.name.contains("quote") || s.name == "block text";
            if heading.is_none() {
                heading = s
                    .name
                    .strip_prefix("heading ")
                    .and_then(|n| n.trim().parse::<u8>().ok())
                    .or(s.outline.filter(|l| *l < 9).map(|l| l + 1));
            }
            if list.is_none() {
                list = s.list.clone().filter(|(id, _)| !id.is_empty() && id != "0");
            }
            at = s.based_on.clone();
        }
        // A document without a styles part still says it in the id ("Heading2").
        if self.styles.is_empty() {
            let low = id.to_lowercase();
            title = low == "title";
            heading = low.strip_prefix("heading").and_then(|n| n.parse().ok());
        }
        (heading, title, quote, list)
    }
}

/// One paragraph while it is read.
#[derive(Default)]
struct Para {
    style: String,
    num: Option<String>,
    level: Option<usize>,
    outline: Option<u8>,
    html: String,
    images: Vec<String>,
    text: String,
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
struct Look {
    bold: bool,
    italic: bool,
    underline: bool,
    strike: bool,
}

#[derive(Default)]
struct Table {
    rows: Vec<(bool, Vec<String>)>,
    /// The first row is a heading row.
    first: bool,
}

/// A place paragraphs go into: the page, or a table cell.
#[derive(Default)]
struct Flow {
    html: String,
    /// The open lists, outermost first: `true` numbered.
    lists: Vec<bool>,
    cell: bool,
}

impl Flow {
    fn close_to(&mut self, depth: usize) {
        while self.lists.len() > depth {
            let ol = self.lists.pop().unwrap_or(false);
            self.html.push_str("</li>");
            self.html.push_str(if ol { "</ol>" } else { "</ul>" });
        }
    }

    fn item(&mut self, level: usize, numbered: bool, html: &str) {
        self.close_to(level + 1);
        if self.lists.len() == level + 1 {
            if self.lists.last() == Some(&numbered) {
                self.html.push_str("</li>");
            } else {
                self.close_to(level);
            }
        }
        while self.lists.len() <= level {
            // (A level that was skipped has no item of its own: its list hangs on an empty one.)
            let deeper = self.lists.len() < level;
            self.lists.push(numbered);
            self.html.push_str(if numbered { "<ol>" } else { "<ul>" });
            if deeper {
                self.html.push_str("<li>");
            }
        }
        self.html.push_str("<li>");
        self.html.push_str(html);
    }

    fn block(&mut self, html: &str) {
        self.close_to(0);
        self.html.push_str(html);
    }
}

#[derive(Default)]
struct Counts {
    comments: usize,
    notes: usize,
    boxes: usize,
    equations: usize,
    pictures: usize,
}

struct Body<'a> {
    parts: &'a Parts,
    zip: &'a ZipFs,
    out: Docx,
    flows: Vec<Flow>,
    tables: Vec<Table>,
    span: usize,
    para: Vec<Para>,
    look: Look,
    /// Open links: whether each wrote an `<a>`.
    links: Vec<bool>,
    counts: Counts,
    /// Elements that are skipped with everything in them.
    skip: usize,
    /// In a text run: `w:t` (`true` in an equation).
    text: Option<bool>,
    in_run_props: bool,
    instr: Option<String>,
    /// The older way to write a link: `HYPERLINK "url"` in a field.
    field_link: bool,
}

impl Body<'_> {
    fn put(&mut self, text: &str) {
        let Some(p) = self.para.last_mut() else {
            return;
        };
        p.text.push_str(text);
        let l = self.look;
        let tags = [
            (l.bold, "strong"),
            (l.italic, "em"),
            (l.underline && self.links.is_empty(), "u"),
            (l.strike, "s"),
        ];
        for (_, t) in tags.iter().filter(|t| t.0) {
            p.html.push_str(&format!("<{t}>"));
        }
        p.html.push_str(&esc(text));
        for (_, t) in tags.iter().rev().filter(|t| t.0) {
            p.html.push_str(&format!("</{t}>"));
        }
    }

    fn open_link(&mut self, url: Option<&str>) {
        let ok = url.filter(|u| crate::query::cells::url_allowed(u));
        if let (Some(u), Some(p)) = (ok, self.para.last_mut()) {
            p.html.push_str(&format!("<a href=\"{}\">", esc(u)));
        }
        self.links.push(ok.is_some() && !self.para.is_empty());
    }

    fn close_link(&mut self) {
        if self.links.pop() == Some(true)
            && let Some(p) = self.para.last_mut()
        {
            p.html.push_str("</a>");
        }
    }

    fn picture(&mut self, rel: &str) {
        let Some((target, false)) = self.parts.rels.get(rel) else {
            self.counts.pictures += 1;
            return;
        };
        let path = match target.strip_prefix('/') {
            Some(abs) => abs.to_owned(),
            None => format!("word/{}", target.trim_start_matches("./")),
        };
        let name = path.rsplit('/').next().unwrap_or(&path).to_owned();
        let shown = matches!(
            super::files::mime_of(&name),
            "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/svg+xml"
        );
        match self.zip.files.get(&path).filter(|_| shown) {
            Some(bytes) => {
                let key = format!("media/{name}");
                self.out.media.insert(key.clone(), bytes.clone());
                if let Some(p) = self.para.last_mut() {
                    p.images.push(key);
                }
            }
            None => self.counts.pictures += 1,
        }
    }

    fn end_paragraph(&mut self) {
        let Some(p) = self.para.pop() else { return };
        let (heading, title, quote, styled) = self.parts.look(&p.style);
        let heading = p.outline.filter(|l| *l < 9).map(|l| l + 1).or(heading);
        let list = match &p.num {
            Some(id) if id == "0" => None,
            Some(id) => Some((id.clone(), p.level.unwrap_or(0))),
            None => styled.map(|(id, l)| (id, p.level.unwrap_or(l))),
        };
        let first =
            self.out.title.is_none() && self.flows.len() == 1 && self.flows[0].html.is_empty();
        let Some(f) = self.flows.last_mut() else {
            return;
        };
        let blank = p.text.trim().is_empty();
        let kind = list.as_ref().and_then(|(id, level)| {
            let level = (*level).min(MAX_LEVEL);
            match self.parts.lists.get(id) {
                Some(kinds) => kinds.get(level).copied().flatten().map(|n| (level, n)),
                None => Some((level, false)),
            }
        });
        if f.cell {
            // A cell holds one line of text: its paragraphs follow each other with a line break.
            if !blank {
                if !f.html.is_empty() {
                    f.html.push_str("<br>");
                }
                if let Some((_, false)) = kind {
                    f.html.push_str("• ");
                }
                f.html.push_str(&p.html);
            }
            self.counts.pictures += p.images.len();
            return;
        }
        if !blank {
            if title && first {
                self.out.title = Some(p.text.trim().to_owned());
            } else if let Some(h) = heading.filter(|_| !title) {
                if h == 1 && first {
                    self.out.title = Some(p.text.trim().to_owned());
                } else {
                    let h = h.min(3);
                    f.block(&format!("<h{h}>{}</h{h}>", p.html));
                }
            } else if title {
                f.block(&format!("<h1>{}</h1>", p.html));
            } else if let Some((level, numbered)) = kind {
                f.item(level, numbered, &p.html);
            } else if quote {
                f.block(&format!("<blockquote><p>{}</p></blockquote>", p.html));
            } else {
                f.block(&format!("<p>{}</p>", p.html));
            }
        }
        for i in p.images {
            f.block(&format!("<img src=\"{}\">", esc(&i)));
        }
    }

    fn end_table(&mut self) {
        let Some(t) = self.tables.pop() else { return };
        let mut html = String::from("<table>");
        for (i, (head, cells)) in t.rows.iter().enumerate() {
            let tag = if *head || (i == 0 && t.first && t.rows.len() > 1) {
                "th"
            } else {
                "td"
            };
            html.push_str("<tr>");
            for c in cells {
                html.push_str(&format!("<{tag}>{c}</{tag}>"));
            }
            html.push_str("</tr>");
        }
        html.push_str("</table>");
        if t.rows.is_empty() {
            return;
        }
        if let Some(f) = self.flows.last_mut() {
            if f.cell {
                // A table in a cell: its text stays, a cell after the other.
                let text: Vec<&str> = t
                    .rows
                    .iter()
                    .flat_map(|r| r.1.iter().map(String::as_str))
                    .filter(|c| !c.is_empty())
                    .collect();
                if !f.html.is_empty() {
                    f.html.push_str("<br>");
                }
                f.html.push_str(&text.join(" | "));
            } else {
                f.block(&html);
            }
        }
    }

    fn start(&mut self, name: &str, e: &BytesStart<'_>) {
        if self.skip > 0 {
            self.skip += 1;
            return;
        }
        match name {
            // Deleted text, the old-format copy of a drawing, and text boxes.
            "del" | "Fallback" | "moveFrom" => self.skip = 1,
            "txbxContent" => {
                self.counts.boxes += 1;
                self.skip = 1;
            }
            "p" => self.para.push(Para::default()),
            "pStyle" => {
                if let Some(p) = self.para.last_mut() {
                    p.style = attr(e, b"val").unwrap_or_default();
                }
            }
            "numId" => {
                if let Some(p) = self.para.last_mut() {
                    p.num = attr(e, b"val");
                }
            }
            "ilvl" => {
                if let Some(p) = self.para.last_mut() {
                    p.level = attr(e, b"val").and_then(|v| v.parse().ok());
                }
            }
            "outlineLvl" => {
                if let Some(p) = self.para.last_mut() {
                    p.outline = attr(e, b"val").and_then(|v| v.parse().ok());
                }
            }
            // The look of the paragraph mark is in `pPr`, the look of text in `r`.
            "r" => self.look = Look::default(),
            "pPr" => self.in_run_props = true,
            "b" if !self.in_run_props => self.look.bold = on(e),
            "i" if !self.in_run_props => self.look.italic = on(e),
            "u" if !self.in_run_props => self.look.underline = on(e),
            "strike" | "dstrike" if !self.in_run_props => self.look.strike |= on(e),
            "t" => self.text = Some(false),
            "tab" if !self.in_run_props => self.put("\t"),
            "br" | "cr" => {
                if !matches!(attr(e, b"type").as_deref(), Some("page" | "column"))
                    && let Some(p) = self.para.last_mut()
                {
                    p.html.push_str("<br>");
                    p.text.push('\n');
                }
            }
            "noBreakHyphen" => self.put("-"),
            "hyperlink" => {
                let url = attr(e, b"id")
                    .and_then(|id| self.parts.rels.get(&id))
                    .filter(|r| r.1)
                    .map(|r| r.0.clone());
                self.open_link(url.as_deref());
            }
            "instrText" => self.instr = Some(self.instr.take().unwrap_or_default()),
            "fldChar" => match attr(e, b"fldCharType").as_deref() {
                Some("begin") => self.instr = None,
                Some("separate") => {
                    let url = self.instr.take().and_then(|i| {
                        let rest = i.trim().strip_prefix("HYPERLINK")?.trim();
                        Some(rest.strip_prefix('"')?.split('"').next()?.to_owned())
                    });
                    if url.is_some() {
                        self.open_link(url.as_deref());
                        self.field_link = true;
                    }
                }
                Some("end") if self.field_link => {
                    self.close_link();
                    self.field_link = false;
                }
                _ => {}
            },
            "blip" => {
                if let Some(id) = attr(e, b"embed") {
                    self.picture(&id);
                }
            }
            "commentReference" => self.counts.comments += 1,
            "footnoteReference" | "endnoteReference" => self.counts.notes += 1,
            "oMath" => self.counts.equations += 1,
            "tbl" => self.tables.push(Table::default()),
            "tblLook" => {
                if let Some(t) = self.tables.last_mut() {
                    let bits = attr(e, b"val").and_then(|v| u32::from_str_radix(&v, 16).ok());
                    t.first = match attr(e, b"firstRow").as_deref() {
                        Some(v) => v == "1" || v == "true",
                        None => bits.is_some_and(|b| b & 0x20 != 0),
                    };
                }
            }
            "tr" => {
                if let Some(t) = self.tables.last_mut() {
                    t.rows.push((false, Vec::new()));
                }
            }
            "tblHeader" => {
                if on(e)
                    && let Some(r) = self.tables.last_mut().and_then(|t| t.rows.last_mut())
                {
                    r.0 = true;
                }
            }
            "tc" => {
                self.span = 1;
                self.flows.push(Flow {
                    cell: true,
                    ..Flow::default()
                });
            }
            "gridSpan" => {
                self.span = attr(e, b"val")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(1)
                    .clamp(1, 64);
            }
            _ => {}
        }
    }

    fn end(&mut self, name: &str) {
        if self.skip > 0 {
            self.skip -= 1;
            return;
        }
        match name {
            "p" => self.end_paragraph(),
            "pPr" => self.in_run_props = false,
            "t" => self.text = None,
            "hyperlink" => self.close_link(),
            "tc" => {
                if self.flows.len() > 1
                    && let Some(f) = self.flows.pop()
                    && let Some(r) = self.tables.last_mut().and_then(|t| t.rows.last_mut())
                {
                    r.1.push(f.html);
                    r.1.extend(vec![String::new(); self.span.saturating_sub(1)]);
                    self.span = 1;
                }
            }
            "tbl" => self.end_table(),
            _ => {}
        }
    }

    fn chars(&mut self, t: &str) {
        if self.skip > 0 {
            return;
        }
        if self.text.is_some() {
            self.put(t);
        } else if let Some(i) = self.instr.as_mut() {
            i.push_str(t);
        }
    }
}

/// Reads a Word document.
pub fn read(bytes: &[u8]) -> Result<Docx> {
    let zip = ZipFs::open(bytes, &ZipLimits::DEFAULT)?;
    let xml = zip
        .files
        .get("word/document.xml")
        .ok_or_else(|| StoreError::invalid("this is not a Word document"))?;
    if xml.len() > MAX_PART {
        return Err(StoreError::TooLarge("Word document"));
    }
    let parts = read_parts(&zip);
    let mut b = Body {
        parts: &parts,
        zip: &zip,
        out: Docx::default(),
        flows: vec![Flow::default()],
        tables: Vec::new(),
        span: 1,
        para: Vec::new(),
        look: Look::default(),
        links: Vec::new(),
        counts: Counts::default(),
        skip: 0,
        text: None,
        in_run_props: false,
        instr: None,
        field_link: false,
    };
    let mut r = Reader::from_reader(xml.as_slice());
    r.config_mut().check_end_names = false;
    let mut buf = Vec::new();
    loop {
        match r.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => b.start(&local(&e), &e),
            Ok(Event::Empty(e)) => {
                let n = local(&e);
                b.start(&n, &e);
                b.end(&n);
            }
            Ok(Event::End(e)) => {
                b.end(&String::from_utf8_lossy(e.local_name().as_ref().as_bytes()));
            }
            Ok(Event::Text(t)) => b.chars(&t.xml10_content()),
            Ok(Event::CData(t)) => b.chars(&String::from_utf8_lossy(t.as_ref().as_bytes())),
            Ok(Event::GeneralRef(g)) => {
                let name = g.xml10_content();
                if let Ok(t) = quick_xml::escape::unescape(&format!("&{name};")) {
                    b.chars(&t);
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => return Err(StoreError::invalid("this Word document is damaged")),
            _ => {}
        }
        buf.clear();
    }
    if let Some(f) = b.flows.first_mut() {
        f.close_to(0);
        b.out.html = std::mem::take(&mut f.html);
    }
    let c = &b.counts;
    for (n, one, many) in [
        (c.comments, "comment", "comments"),
        (c.notes, "footnote", "footnotes"),
        (c.boxes, "text box", "text boxes"),
        (c.equations, "equation", "equations"),
        (
            c.pictures,
            "picture that can’t be shown",
            "pictures that can’t be shown",
        ),
    ] {
        if n > 0 {
            b.out
                .left_out
                .push(format!("{n} {}", if n == 1 { one } else { many }));
        }
    }
    Ok(b.out)
}

/// A small `.docx` for tests: `document.xml`'s body and extra parts.
#[cfg(test)]
pub(crate) fn sample(body: &str, more: &[(&str, &[u8])]) -> Vec<u8> {
    let doc = format!(
        r#"<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><w:body>{body}</w:body></w:document>"#
    );
    let mut files: Vec<(&str, &[u8])> = vec![("word/document.xml", doc.as_bytes())];
    files.extend_from_slice(more);
    super::zipfs::tests::make_zip(&files)
}

#[cfg(test)]
mod tests {
    use super::*;

    const STYLES: &[u8] = br#"<w:styles xmlns:w="w"><w:style w:styleId="berschrift2"><w:name w:val="heading 2"/></w:style><w:style w:styleId="Titel"><w:name w:val="Title"/></w:style><w:style w:styleId="Mine"><w:name w:val="My look"/><w:basedOn w:val="berschrift2"/></w:style><w:style w:styleId="Q"><w:name w:val="Intense Quote"/></w:style></w:styles>"#;
    const LISTS: &[u8] = br#"<w:numbering xmlns:w="w"><w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="3"><w:abstractNumId w:val="7"/></w:num></w:numbering>"#;
    const RELS: &[u8] = br#"<Relationships><Relationship Id="rId1" Target="https://example.com/?a=1&amp;b=2" TargetMode="External"/><Relationship Id="rId2" Target="media/image1.png"/><Relationship Id="rId3" Target="javascript:x" TargetMode="External"/></Relationships>"#;

    fn p(props: &str, runs: &str) -> String {
        format!("<w:p><w:pPr>{props}</w:pPr>{runs}</w:p>")
    }
    fn r(look: &str, text: &str) -> String {
        format!("<w:r><w:rPr>{look}</w:rPr><w:t xml:space=\"preserve\">{text}</w:t></w:r>")
    }

    #[test]
    fn text_lists_links_tables_and_pictures() {
        let item = |l: u8, t: &str| {
            p(
                &format!("<w:numPr><w:ilvl w:val=\"{l}\"/><w:numId w:val=\"3\"/></w:numPr>"),
                &r("", t),
            )
        };
        let cell = |t: &str| format!("<w:tc><w:p>{}</w:p></w:tc>", r("", t));
        let body = [
            p("<w:pStyle w:val=\"Titel\"/><w:rPr><w:b/></w:rPr>", &r("", "Trip plan")),
            p("<w:pStyle w:val=\"Mine\"/>", &r("", "What we do")),
            p(
                "",
                &format!(
                    "{}{}{}<w:hyperlink r:id=\"rId1\">{}</w:hyperlink>",
                    r("", "Tom &amp; "),
                    r("<w:b/><w:i/>", "Ann"),
                    r("<w:b w:val=\"0\"/>", " go "),
                    r("<w:u w:val=\"single\"/>", "here")
                ),
            ),
            item(0, "One"),
            item(1, "One a"),
            item(1, "One b"),
            item(0, "Two"),
            p("<w:pStyle w:val=\"Q\"/>", &r("", "Said")),
            format!(
                "<w:tbl><w:tblPr><w:tblLook w:firstRow=\"1\"/></w:tblPr><w:tr>{}{}</w:tr><w:tr><w:tc><w:tcPr><w:gridSpan w:val=\"2\"/></w:tcPr><w:p>{}</w:p><w:p>{}</w:p></w:tc></w:tr></w:tbl>",
                cell("City"),
                cell("Days"),
                r("", "Rome"),
                r("", "Pisa")
            ),
            "<w:p><w:r><w:drawing><a:blip r:embed=\"rId2\"/></w:drawing></w:r></w:p>".into(),
            "<w:p><w:del><w:r><w:t>gone</w:t></w:r></w:del><w:r><w:commentReference w:id=\"1\"/></w:r><w:r><w:t>kept</w:t></w:r></w:p>".into(),
            format!("<w:p><w:hyperlink r:id=\"rId3\">{}</w:hyperlink></w:p>", r("", "bad")),
        ]
        .concat();
        let d = read(&sample(
            &body,
            &[
                ("word/styles.xml", STYLES),
                ("word/numbering.xml", LISTS),
                ("word/_rels/document.xml.rels", RELS),
                ("word/media/image1.png", b"\x89PNG"),
            ],
        ))
        .unwrap();
        assert_eq!(d.title.as_deref(), Some("Trip plan"));
        assert_eq!(
            d.html,
            "<h2>What we do</h2><p>Tom &amp; <strong><em>Ann</em></strong> go <a href=\"https://example.com/?a=1&amp;b=2\">here</a></p>\
             <ul><li>One<ol><li>One a</li><li>One b</li></ol></li><li>Two</li></ul><blockquote><p>Said</p></blockquote>\
             <table><tr><th>City</th><th>Days</th></tr><tr><td>Rome<br>Pisa</td><td></td></tr></table>\
             <img src=\"media/image1.png\"><p>kept</p><p>bad</p>"
        );
        assert_eq!(d.media.len(), 1);
        assert_eq!(d.left_out, ["1 comment"]);
    }

    #[test]
    fn older_links_and_damaged_files() {
        let f = |t: &str| format!("<w:r><w:fldChar w:fldCharType=\"{t}\"/></w:r>");
        let body = format!(
            "<w:p>{}<w:r><w:instrText> HYPERLINK \"https://a.io\" </w:instrText></w:r>{}{}{}{}</w:p>",
            f("begin"),
            f("separate"),
            r("", "a"),
            f("end"),
            r("", " b")
        );
        assert_eq!(
            read(&sample(&body, &[])).unwrap().html,
            "<p><a href=\"https://a.io\">a</a> b</p>"
        );
        assert!(read(b"PK nonsense").is_err());
        assert!(read(&super::super::zipfs::tests::make_zip(&[("a.txt", b"x")])).is_err());
    }
}
