//! In-memory search index (SPEC §0.1: built after unlock; between sessions kept as a sealed snapshot, see
//! `service.rs`).
//!
//! * [`tokenize`]: UAX #29 words, case and diacritic folding.
//! * [`inverted`]: term → postings with prefix expansion.
//! * [`titles`]: nucleo fuzzy title matching.
//! * [`rank`]: BM25 with title boost, fuzzy bonus, recency.
//! * [`snippet`]: highlighted snippets (UTF-16 ranges).
//!
//! The index holds [`SearchDoc`]s (pages now; rows, databases, sheets and assets can be added by other
//! repositories through [`crate::Store::search_upsert_doc`]; calendar events through
//! [`crate::Store::search_set_events`]). Queries understand `in:<pageId>`,
//! `type:<kind>[,<kind>]`, `db:<databaseId>` and `edited:<today|yesterday|week|month|Nd|YYYY-MM-DD>` operators.

pub mod inverted;
pub mod rank;
pub mod service;
pub mod snippet;
pub mod titles;
pub mod tokenize;

use std::collections::{HashMap, HashSet};

use crate::model::{Icon, SearchFilters, SearchHit, SearchHitKind};
use crate::query::dates::DateCtx;

/// The backlink index type (re-exported for the service).
pub(crate) type LinkIndexAlias = crate::doc::index::LinkIndex;
use inverted::{Inverted, Posting, TITLE_FIELD};

/// Maximum prefix expansions of the last query word.
pub const MAX_PREFIX_EXPANSIONS: usize = 64;
/// Maximum words one slip away from a query word.
pub const MAX_SLIPS: usize = 32;
/// With this many items that hold every word, near matches are not shown.
pub const ENOUGH_FULL: usize = 3;
/// Most near matches (one word missing) in a result.
pub const MAX_NEAR: usize = 8;
/// Maximum ancestor depth used for paths.
pub const MAX_PATH_DEPTH: usize = 32;

/// A document in the index.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct SearchDoc {
    /// Page / row / asset id.
    pub id: String,
    /// Kind.
    pub kind: SearchHitKind,
    /// Title.
    pub title: String,
    /// Icon.
    pub icon: Option<Icon>,
    /// Parent page (pages) or database page (rows), for paths and `in:`.
    pub parent_id: Option<String>,
    /// Database id (rows).
    pub db_id: Option<String>,
    /// Last edit.
    pub updated_at: i64,
    /// `(blockId, text)` of the body.
    pub blocks: Vec<(String, String)>,
    /// Hidden from results (trashed).
    pub hidden: bool,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct Entry {
    doc: SearchDoc,
    terms: Vec<String>,
    field_lens: Vec<u32>,
}

/// The index. Serializable for the sealed snapshot kept in the vault between sessions (3c perf P1-5).
#[derive(Debug, Default, Clone, serde::Serialize, serde::Deserialize)]
pub struct SearchIndex {
    entries: Vec<Option<Entry>>,
    by_id: HashMap<String, u32>,
    free: Vec<u32>,
    inv: Inverted,
    total_field_len: u64,
    total_fields: u64,
    /// Event document id → when it starts (returned as `SearchHit.start`).
    starts: HashMap<String, String>,
    /// Calendar events were added since this index was built (see [`SearchIndex::replace_events`]).
    events_indexed: bool,
    /// Bumped by every change (the vault saves a snapshot at lock only when this moved since it was loaded or
    /// saved).
    #[serde(skip)]
    generation: u64,
}

/// A calendar event for the index: the document (kind [`SearchHitKind::Event`]) and when it starts.
#[derive(Debug, Clone, PartialEq)]
pub struct EventDoc {
    /// The document. Its `parent_id` names a hidden calendar document, so the hit's path is the calendar's name.
    pub doc: SearchDoc,
    /// Start (`YYYY-MM-DD` or RFC 3339).
    pub start: String,
}

/// A parsed query.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ParsedQuery {
    /// Free text without operators.
    pub text: String,
    /// Normalised terms.
    pub terms: Vec<String>,
    /// Whether the last term is still being typed (prefix match).
    pub prefix_last: bool,
    /// Subtree restriction.
    pub within: Option<String>,
    /// Kind restriction.
    pub kinds: Option<Vec<SearchHitKind>>,
    /// Database restriction.
    pub db: Option<String>,
    /// Edited from (inclusive).
    pub edited_from: Option<i64>,
    /// Edited to (inclusive).
    pub edited_to: Option<i64>,
    /// The pages of one workspace: other workspaces' pages, and the rows of their databases, are left out. Calendar
    /// events belong to every workspace.
    pub pages: Option<HashSet<String>>,
}

const DAY_MS: i64 = 86_400_000;

/// When `edited:` starts and, for a single day, ends. Days are the person's own (`ctx.tz`).
fn parse_edited(v: &str, ctx: &DateCtx) -> Option<(i64, Option<i64>)> {
    let now = ctx.now_ms;
    let start_of = |d: chrono::NaiveDate| ctx.to_ms(d.and_time(chrono::NaiveTime::MIN));
    let day = |d: chrono::NaiveDate| {
        let next = d.succ_opt().unwrap_or(d);
        (start_of(d), Some(start_of(next) - 1))
    };
    let today = ctx.today();
    match v {
        "today" => Some((start_of(today), None)),
        "yesterday" => today.pred_opt().map(day),
        "week" => Some((now - 7 * DAY_MS, None)),
        "month" => Some((now - 30 * DAY_MS, None)),
        _ => {
            if let Some(n) = v.strip_suffix('d').and_then(|n| n.parse::<i64>().ok()) {
                return Some((now - n.clamp(0, 36_500) * DAY_MS, None));
            }
            chrono::NaiveDate::parse_from_str(v, "%Y-%m-%d")
                .ok()
                .map(day)
        }
    }
}

/// Parses a raw query and merges explicit filters (explicit filters win), with days as they are in UTC.
#[must_use]
pub fn parse_query(q: &str, filters: Option<&SearchFilters>, now: i64) -> ParsedQuery {
    parse_query_in(q, filters, &DateCtx::utc(now))
}

/// [`parse_query`] on the person's clock: `edited:today` starts at their midnight.
#[must_use]
pub fn parse_query_in(q: &str, filters: Option<&SearchFilters>, ctx: &DateCtx) -> ParsedQuery {
    let mut out = ParsedQuery::default();
    let mut text = Vec::new();
    for word in q.split_whitespace() {
        if let Some((op, val)) = word.split_once(':')
            && !val.is_empty()
        {
            match op {
                "in" => {
                    out.within = Some(val.to_owned());
                    continue;
                }
                "type" => {
                    let kinds: Vec<SearchHitKind> =
                        val.split(',').filter_map(SearchHitKind::parse).collect();
                    if !kinds.is_empty() {
                        out.kinds = Some(kinds);
                        continue;
                    }
                }
                "db" => {
                    out.db = Some(val.to_owned());
                    continue;
                }
                "edited" => {
                    if let Some((from, to)) = parse_edited(val, ctx) {
                        out.edited_from = Some(from);
                        out.edited_to = to;
                        continue;
                    }
                }
                _ => {}
            }
        }
        text.push(word);
    }
    out.text = text.join(" ");
    out.terms = tokenize::query_terms(&out.text)
        .into_iter()
        .flat_map(|t| {
            // A dotted date is its day, month and year: a date cell holds them apart.
            let parts = tokenize::number_forms(&t);
            if parts.len() > 1 { parts } else { vec![t] }
        })
        .collect();
    out.prefix_last = !q.ends_with(char::is_whitespace) && !out.terms.is_empty();
    if let Some(f) = filters {
        if f.within.is_some() {
            out.within.clone_from(&f.within);
        }
        if f.kinds.is_some() {
            out.kinds.clone_from(&f.kinds);
        }
        if f.db.is_some() {
            out.db.clone_from(&f.db);
        }
        if let Some(e) = &f.edited {
            if e.from.is_some() {
                out.edited_from = e.from;
            }
            if e.to.is_some() {
                out.edited_to = e.to;
            }
        }
    }
    out
}

impl SearchIndex {
    /// Number of indexed documents.
    #[must_use]
    pub fn len(&self) -> usize {
        self.by_id.len()
    }

    /// `true` if empty.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.by_id.is_empty()
    }

    /// The stored document.
    #[must_use]
    pub fn get(&self, id: &str) -> Option<&SearchDoc> {
        let n = *self.by_id.get(id)?;
        self.entries.get(n as usize)?.as_ref().map(|e| &e.doc)
    }

    /// Changes since the index was created (see `generation`).
    #[must_use]
    pub fn generation(&self) -> u64 {
        self.generation
    }

    /// Every document (pages, rows, events), for checking a loaded snapshot against the vault.
    pub fn docs(&self) -> impl Iterator<Item = &SearchDoc> {
        self.entries.iter().flatten().map(|e| &e.doc)
    }

    /// Marks calendar events as not supplied yet (a snapshot from an earlier session: the app sends them again).
    pub fn forget_events_supplied(&mut self) {
        self.events_indexed = false;
    }

    /// Adds or replaces a document.
    pub fn upsert(&mut self, doc: SearchDoc) {
        self.generation += 1;
        self.remove(&doc.id);
        let n = match self.free.pop() {
            Some(n) => n,
            None => {
                self.entries.push(None);
                u32::try_from(self.entries.len() - 1).unwrap_or(u32::MAX)
            }
        };
        let mut fields: Vec<&str> = vec![doc.title.as_str()];
        fields.extend(doc.blocks.iter().map(|(_, t)| t.as_str()));
        let mut all_terms: Vec<String> = Vec::new();
        let mut field_lens = Vec::with_capacity(fields.len());
        for (fi, text) in fields.iter().enumerate() {
            let toks = tokenize::tokenize(text);
            field_lens.push(u32::try_from(toks.len()).unwrap_or(u32::MAX));
            // "14,250" is found as 14250 too, whatever marks it was written with.
            let forms: Vec<String> = toks
                .iter()
                .flat_map(|t| tokenize::number_forms(&t.term))
                .collect();
            let mut tf: HashMap<&str, u32> = HashMap::new();
            for t in toks.iter().map(|t| &t.term).chain(&forms) {
                *tf.entry(t.as_str()).or_default() += 1;
            }
            for (term, count) in tf {
                self.inv.add(
                    term,
                    Posting {
                        doc: n,
                        field: u32::try_from(fi).unwrap_or(u32::MAX),
                        tf: count,
                    },
                );
                all_terms.push(term.to_owned());
            }
        }
        all_terms.sort();
        all_terms.dedup();
        self.total_field_len += field_lens.iter().map(|l| u64::from(*l)).sum::<u64>();
        self.total_fields += field_lens.len() as u64;
        self.by_id.insert(doc.id.clone(), n);
        if let Some(slot) = self.entries.get_mut(n as usize) {
            *slot = Some(Entry {
                doc,
                terms: all_terms,
                field_lens,
            });
        }
    }

    /// Removes a document.
    pub fn remove(&mut self, id: &str) {
        let Some(n) = self.by_id.remove(id) else {
            return;
        };
        self.generation += 1;
        self.starts.remove(id);
        if let Some(e) = self.entries.get_mut(n as usize).and_then(Option::take) {
            self.inv.remove_doc(n, &e.terms);
            self.total_field_len -= e.field_lens.iter().map(|l| u64::from(*l)).sum::<u64>();
            self.total_fields -= e.field_lens.len() as u64;
            self.free.push(n);
        }
    }

    /// Removes the rows of databases that are gone for good, and returns their ids (their links go too).
    pub fn remove_rows_of(&mut self, databases: &HashSet<&str>) -> Vec<String> {
        let rows: Vec<String> = self
            .docs()
            .filter(|d| {
                d.kind == SearchHitKind::Row
                    && d.db_id.as_deref().is_some_and(|db| databases.contains(db))
            })
            .map(|d| d.id.clone())
            .collect();
        for id in &rows {
            self.remove(id);
        }
        rows
    }

    /// Updates title / icon / parent / visibility without re-tokenising the body.
    pub fn update_meta(
        &mut self,
        id: &str,
        title: &str,
        icon: Option<Icon>,
        parent_id: Option<String>,
        updated_at: i64,
        hidden: bool,
    ) {
        let Some(doc) = self.get(id).cloned() else {
            return;
        };
        self.generation += 1;
        if doc.title != title {
            self.upsert(SearchDoc {
                title: title.to_owned(),
                icon,
                parent_id,
                updated_at,
                hidden,
                ..doc
            });
        } else if let Some(Some(e)) = self
            .by_id
            .get(id)
            .copied()
            .and_then(|n| self.entries.get_mut(n as usize))
        {
            e.doc.icon = icon;
            e.doc.parent_id = parent_id;
            e.doc.updated_at = updated_at;
            e.doc.hidden = hidden;
        }
    }

    /// Blocks whose text says `title` as whole words, in any case: `(document, block, character position, length)`,
    /// newest document first. Only blocks that can be opened (page text and the notes of rows).
    #[must_use]
    pub fn places_that_say(&self, title: &str) -> Vec<(&SearchDoc, usize, usize, usize)> {
        let words: Vec<String> = tokenize::tokenize(title)
            .into_iter()
            .map(|t| t.term)
            .collect();
        // The word found in the fewest places leads to all of them.
        let Some(rarest) = words
            .iter()
            .map(|w| self.inv.get(w))
            .min_by_key(|p| p.len())
        else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for p in rarest {
            let Some(Some(e)) = self.entries.get(p.doc as usize) else {
                continue;
            };
            let Some(at) = (p.field as usize).checked_sub(1) else {
                continue;
            };
            let Some((id, text)) = e.doc.blocks.get(at) else {
                continue;
            };
            if id.is_empty() || e.doc.hidden || e.doc.kind == SearchHitKind::Event {
                continue;
            }
            let toks = tokenize::tokenize(text);
            if let Some(run) = toks
                .windows(words.len())
                .find(|w| w.iter().zip(&words).all(|(t, w)| t.term == *w))
            {
                let (from, to) = (run[0].start, run[run.len() - 1].end);
                out.push((
                    &e.doc,
                    at,
                    text[..from].chars().count(),
                    text[from..to].chars().count(),
                ));
            }
        }
        out.sort_by(|a, b| (b.0.updated_at, &a.0.id, a.1).cmp(&(a.0.updated_at, &b.0.id, b.1)));
        out
    }

    /// Hides / shows a document (trash / restore).
    pub fn set_hidden(&mut self, id: &str, hidden: bool) {
        self.generation += 1;
        if let Some(Some(e)) = self
            .by_id
            .get(id)
            .copied()
            .and_then(|n| self.entries.get_mut(n as usize))
        {
            e.doc.hidden = hidden;
        }
    }

    /// Whether calendar events were added since the index was built.
    #[must_use]
    pub fn events_indexed(&self) -> bool {
        self.events_indexed
    }

    /// Replaces every calendar event (and hidden calendar) document with `events` and `calendars`.
    pub fn replace_events(&mut self, calendars: Vec<SearchDoc>, events: Vec<EventDoc>) {
        let old: Vec<String> = self
            .entries
            .iter()
            .flatten()
            .filter(|e| e.doc.kind == SearchHitKind::Event)
            .map(|e| e.doc.id.clone())
            .collect();
        for id in old {
            self.remove(&id);
        }
        for c in calendars {
            self.upsert(SearchDoc {
                kind: SearchHitKind::Event,
                hidden: true,
                blocks: Vec::new(),
                ..c
            });
        }
        for e in events {
            let id = e.doc.id.clone();
            self.upsert(SearchDoc {
                kind: SearchHitKind::Event,
                ..e.doc
            });
            self.starts.insert(id, e.start);
        }
        self.events_indexed = true;
    }

    /// Ancestor titles of a document, root first.
    #[must_use]
    pub fn path(&self, id: &str) -> Vec<String> {
        let mut out = Vec::new();
        let mut cur = self.get(id).and_then(|d| d.parent_id.clone());
        while let Some(p) = cur {
            if out.len() >= MAX_PATH_DEPTH {
                break;
            }
            match self.get(&p) {
                Some(d) => {
                    out.push(if d.title.is_empty() {
                        "Untitled".to_owned()
                    } else {
                        d.title.clone()
                    });
                    cur = d.parent_id.clone();
                }
                None => break,
            }
        }
        out.reverse();
        out
    }

    fn is_within(&self, id: &str, root: &str) -> bool {
        let mut cur = Some(id.to_owned());
        let mut depth = 0;
        while let Some(c) = cur {
            if c == root {
                return true;
            }
            depth += 1;
            if depth > MAX_PATH_DEPTH {
                return false;
            }
            cur = self.get(&c).and_then(|d| d.parent_id.clone());
        }
        false
    }

    fn passes(&self, d: &SearchDoc, q: &ParsedQuery) -> bool {
        if d.hidden {
            return false;
        }
        // A row goes to Trash with its database.
        let row_of = (d.kind == SearchHitKind::Row)
            .then_some(d.db_id.as_deref())
            .flatten();
        if row_of.is_some_and(|db| self.get(db).is_some_and(|p| p.hidden)) {
            return false;
        }
        if let Some(pages) = &q.pages
            && d.kind != SearchHitKind::Event
            && !pages.contains(row_of.unwrap_or(&d.id))
        {
            return false;
        }
        if let Some(k) = &q.kinds {
            let kind_ok = k.contains(&d.kind)
                || (k.contains(&SearchHitKind::Block) && d.kind == SearchHitKind::Page);
            if !kind_ok {
                return false;
            }
        }
        if let Some(db) = &q.db
            && d.db_id.as_deref() != Some(db.as_str())
        {
            return false;
        }
        if q.edited_from.is_some_and(|f| d.updated_at < f)
            || q.edited_to.is_some_and(|t| d.updated_at > t)
        {
            return false;
        }
        if let Some(root) = &q.within
            && (!self.is_within(&d.id, root) || d.id == *root)
        {
            return false;
        }
        true
    }

    /// The indexed terms a query word stands for, with their weights: the word itself (in any spelling of a number),
    /// longer words it begins, the word with another plural ending, and, only when none of these is in the index,
    /// words one slip of the keys away. `last`: the word may still be being typed.
    fn expand<'a>(&'a self, term: &str, last: bool) -> Vec<(&'a str, &'a [Posting], f64)> {
        fn put<'a>(
            out: &mut Vec<(&'a str, &'a [Posting], f64)>,
            hit: (&'a str, &'a [Posting]),
            weight: f64,
        ) {
            if !out.iter().any(|(t, ..)| *t == hit.0) {
                out.push((hit.0, hit.1, weight));
            }
        }
        let mut out = Vec::new();
        let chars = term.chars().count();
        let forms = tokenize::number_forms(term);
        // "30.12.2026" typed as one word is three; each is looked up on its own by the caller's `terms`.
        let spellings = std::iter::once(term).chain(
            forms
                .iter()
                .map(String::as_str)
                .filter(|_| forms.len() == 1),
        );
        for word in spellings {
            if let Some(hit) = self.inv.entry(word) {
                put(&mut out, hit, 1.0);
            }
            // One or two letters begin too many words to say anything, except while the word is being typed.
            if last || chars >= 3 {
                for hit in self.inv.prefixed(word, MAX_PREFIX_EXPANSIONS) {
                    put(&mut out, hit, rank::PREFIX_WEIGHT);
                }
            }
        }
        for other in plural_forms(term) {
            if let Some(hit) = self.inv.entry(&other) {
                put(&mut out, hit, rank::PLURAL_WEIGHT);
            }
        }
        if out.is_empty() && chars >= 5 && !term.contains(|c: char| c.is_ascii_digit()) {
            for hit in self.inv.near(term, last, MAX_SLIPS) {
                put(&mut out, hit, rank::SLIP_WEIGHT);
            }
        }
        out
    }

    /// Runs a query. Items that hold every word come first (or whose title matches loosely, "mtg nts"); when fewer
    /// than [`ENOUGH_FULL`] hold them all, items that miss one word follow, and say which.
    #[must_use]
    pub fn query(&self, q: &ParsedQuery, limit: usize, now: i64) -> Vec<SearchHit> {
        let limit = limit.clamp(1, 200);
        let n_docs = self.len().max(1);
        let avg = if self.total_fields == 0 {
            1.0
        } else {
            self.total_field_len as f64 / self.total_fields as f64
        };
        // Per doc: score, matched-term bitmap, best body field (score, field).
        struct Acc {
            score: f64,
            matched: u64,
            best_field: Option<(f64, u32)>,
        }
        let mut acc: HashMap<u32, Acc> = HashMap::new();
        let terms = &q.terms[..q.terms.len().min(64)];
        let n_terms = terms.len();
        let mut found: HashSet<&str> = HashSet::new();
        let mut in_docs = vec![0usize; n_terms];
        for (ti, term) in terms.iter().enumerate() {
            for (word, postings, weight) in self.expand(term, q.prefix_last && ti + 1 == n_terms) {
                found.insert(word);
                in_docs[ti] += postings.len();
                let idf = rank::idf(n_docs, postings.len());
                for p in postings {
                    let Some(Some(e)) = self.entries.get(p.doc as usize) else {
                        continue;
                    };
                    let len = e.field_lens.get(p.field as usize).copied().unwrap_or(1);
                    let mut s = rank::bm25(p.tf, len, avg, idf) * weight;
                    if p.field == TITLE_FIELD {
                        s *= rank::TITLE_BOOST;
                    }
                    let a = acc.entry(p.doc).or_insert(Acc {
                        score: 0.0,
                        matched: 0,
                        best_field: None,
                    });
                    a.score += s;
                    a.matched |= 1 << ti;
                    if p.field != TITLE_FIELD && a.best_field.is_none_or(|(bs, _)| s > bs) {
                        a.best_field = Some((s, p.field));
                    }
                }
            }
        }
        let all_mask: u64 = if n_terms == 0 {
            0
        } else if n_terms >= 64 {
            u64::MAX
        } else {
            (1u64 << n_terms) - 1
        };
        // What an item may miss: any one of three words or more; of two, only the more common one, and not when all that
        // is left is a word like "new" ("what's new" is not asking for every note with "new" in it).
        let near_enough = |matched: u64| -> bool {
            match n_terms {
                0 | 1 => false,
                2 => {
                    let rarer = match (in_docs[0], in_docs[1]) {
                        (0, _) => 1,
                        (_, 0) => 0,
                        (a, b) => usize::from(b < a),
                    };
                    matched & (1 << rarer) != 0
                        && (terms[rarer].chars().count() >= 4
                            || terms[rarer].contains(|c: char| c.is_ascii_digit()))
                }
                _ => (matched & all_mask).count_ones() as usize + 1 == n_terms,
            }
        };
        let mut fuzzy = titles::TitleMatcher::new(&q.text);
        let mut scored: Vec<(f64, u32, Option<u32>)> = Vec::new();
        let mut near: Vec<(f64, u32, Option<u32>)> = Vec::new();
        let mut holds_all = 0;
        for (n, slot) in self.entries.iter().enumerate() {
            let Some(e) = slot else { continue };
            if !self.passes(&e.doc, q) {
                continue;
            }
            let n = u32::try_from(n).unwrap_or(u32::MAX);
            let hit = acc.get(&n);
            let full = hit.filter(|a| a.matched == all_mask && n_terms > 0);
            // Events (there can be thousands) match by their words only: no fuzzy pass over every title.
            let fz = if e.doc.kind == SearchHitKind::Event && full.is_none() {
                None
            } else {
                fuzzy.score(&e.doc.title)
            };
            let recency = rank::recency(now, e.doc.updated_at);
            if (n_terms > 0 || e.doc.kind == SearchHitKind::Event) && full.is_none() && fz.is_none()
            {
                if let Some(a) = hit.filter(|a| near_enough(a.matched)) {
                    near.push((
                        a.score * rank::NEAR_WEIGHT + recency,
                        n,
                        a.best_field.map(|(_, f)| f),
                    ));
                }
                continue;
            }
            holds_all += usize::from(full.is_some());
            let mut score = full.map_or(0.0, |a| a.score);
            if let Some(f) = fz {
                score += f64::from(f) / rank::FUZZY_DIVISOR;
            }
            scored.push((
                score + recency,
                n,
                full.and_then(|a| a.best_field.map(|(_, f)| f)),
            ));
        }
        let by_score = |a: &(f64, u32, Option<u32>), b: &(f64, u32, Option<u32>)| {
            b.0.total_cmp(&a.0).then(a.1.cmp(&b.1))
        };
        scored.sort_by(by_score);
        let n_full = scored.len().min(limit);
        if holds_all < ENOUGH_FULL {
            near.sort_by(by_score);
            near.truncate(MAX_NEAR);
            scored.truncate(limit);
            scored.append(&mut near);
        }
        let matches = |t: &str| found.contains(t);
        scored
            .into_iter()
            .take(limit)
            .enumerate()
            .filter_map(|(at, (score, n, field))| {
                let e = self.entries.get(n as usize)?.as_ref()?;
                let block = field
                    .and_then(|f| f.checked_sub(1))
                    .and_then(|i| e.doc.blocks.get(i as usize));
                let snippet = block.and_then(|(_, text)| snippet::make_snippet(text, matches));
                let missing = match acc.get(&n) {
                    Some(a) if at >= n_full => terms
                        .iter()
                        .enumerate()
                        .filter(|(i, _)| a.matched & (1 << i) == 0)
                        .map(|(_, t)| t.clone())
                        .collect(),
                    _ => Vec::new(),
                };
                Some(SearchHit {
                    id: e.doc.id.clone(),
                    kind: e.doc.kind,
                    title: e.doc.title.clone(),
                    icon: e.doc.icon.clone(),
                    path: self.path(&e.doc.id),
                    snippet,
                    block_id: block.map(|(id, _)| id.clone()).filter(|s| !s.is_empty()),
                    score: (score * 1000.0).round() / 1000.0,
                    updated_at: e.doc.updated_at,
                    start: self.starts.get(&e.doc.id).cloned(),
                    missing,
                })
            })
            .collect()
    }
}

/// The same word with another English plural ending: "hotels" for "hotel", "company" for "companies" and back. Longer
/// forms ("hotel" to "hotels") are found as beginnings already.
fn plural_forms(term: &str) -> Vec<String> {
    let n = term.chars().count();
    let mut out = Vec::new();
    if n < 4 || !term.chars().all(char::is_alphabetic) {
        return out;
    }
    if let Some(stem) = term.strip_suffix("ies") {
        out.push(format!("{stem}y"));
    } else if let Some(stem) = term.strip_suffix('y') {
        out.push(format!("{stem}ies"));
    }
    if let Some(stem) = term.strip_suffix('s').filter(|s| !s.ends_with('s')) {
        out.push(stem.to_owned());
        if let Some(stem) = stem.strip_suffix('e').filter(|_| n > 4) {
            out.push(stem.to_owned());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(
        id: &str,
        title: &str,
        parent: Option<&str>,
        blocks: &[(&str, &str)],
        at: i64,
    ) -> SearchDoc {
        SearchDoc {
            id: id.into(),
            kind: SearchHitKind::Page,
            title: title.into(),
            icon: None,
            parent_id: parent.map(Into::into),
            db_id: None,
            updated_at: at,
            blocks: blocks
                .iter()
                .map(|(a, b)| ((*a).into(), (*b).into()))
                .collect(),
            hidden: false,
        }
    }

    fn index() -> SearchIndex {
        let mut i = SearchIndex::default();
        i.upsert(doc("root", "Projects", None, &[], 0));
        i.upsert(doc(
            "p1",
            "Grocery budget",
            Some("root"),
            &[("b1", "Milk, eggs and bread for the week")],
            10,
        ));
        i.upsert(doc(
            "p2",
            "Travel",
            Some("root"),
            &[
                ("b2", "Book flights"),
                ("b3", "The budget for Lisbon is tight"),
            ],
            20,
        ));
        i.upsert(doc(
            "p3",
            "Meeting notes",
            None,
            &[("b4", "Quarterly planning")],
            30,
        ));
        i
    }

    fn q(s: &str) -> ParsedQuery {
        parse_query(s, None, 100)
    }

    #[test]
    fn title_matches_rank_above_body_matches() {
        let i = index();
        let hits = i.query(&q("budget "), 10, 100);
        assert_eq!(hits[0].id, "p1");
        assert_eq!(hits[1].id, "p2");
        assert_eq!(hits[1].block_id.as_deref(), Some("b3"));
        let snip = hits[1].snippet.as_ref().unwrap();
        assert!(snip.text.contains("budget"));
        assert_eq!(hits[1].path, vec!["Projects".to_string()]);
    }

    #[test]
    fn all_terms_must_match_and_prefix_last() {
        let i = index();
        assert!(
            i.query(&q("budget lisbon "), 10, 100)
                .iter()
                .all(|h| h.id == "p2")
        );
        // Every word matches as a beginning, the last one or not.
        for typed in ["quart", "quart ", "quart plan", "plan quart"] {
            let hits = i.query(&q(typed), 10, 100);
            assert_eq!(hits[0].id, "p3", "{typed}");
            assert!(hits[0].missing.is_empty(), "{typed}");
        }
    }

    /// power-docs-data#4: what people half remember. (query, the document it must bring first, the word it lacks)
    #[test]
    fn half_remembered_queries() {
        let mut i = SearchIndex::default();
        i.upsert(doc(
            "trip",
            "Trip notes",
            None,
            &[
                ("a", "We loved the small hotel near the river in Lisbon."),
                ("b", "Tram 28 tickets are cheaper with the day pass."),
                ("c", "Refund policy: cancel two days before."),
            ],
            0,
        ));
        i.upsert(doc(
            "kitchen",
            "Kitchen",
            None,
            &[
                ("a", "The contractor quoted 14,250 for cabinets and tiles."),
                ("b", "Invoices are in the blue folder."),
                ("c", "Call the plumber about the leaking valve."),
            ],
            0,
        ));
        i.upsert(doc(
            "ideas",
            "Ideas",
            None,
            &[
                ("a", "A newsletter about running and sleeping well."),
                ("b", "Meetings with the marketing team happen on Tuesdays."),
            ],
            0,
        ));
        i.upsert(SearchDoc {
            kind: SearchHitKind::Row,
            db_id: Some("bills".into()),
            ..doc(
                "water",
                "Water company",
                Some("bills"),
                &[
                    ("", "quarterly meter reading · 482.15 · 30 December 2026"),
                    ("", "2026-12-30"),
                ],
                0,
            )
        });
        for (typed, id, missing) in [
            ("lisbon hotel", "trip", ""),
            ("hotel lisbon river", "trip", ""),
            ("lisbon hotels", "trip", ""),
            ("lisbn hotel", "trip", ""),
            ("hotel lisbon booking", "trip", "booking"),
            ("hotel paris lisbon", "trip", "paris"),
            ("invoice", "kitchen", ""),
            ("invoices", "kitchen", ""),
            ("invoic", "kitchen", ""),
            ("plumber leak", "kitchen", ""),
            ("plumber leaking pipe", "kitchen", "pipe"),
            ("plummer", "kitchen", ""),
            ("plumme", "kitchen", ""),
            ("meeting marketing", "ideas", ""),
            ("tram ticket pass", "trip", ""),
            ("14250", "kitchen", ""),
            ("14,250", "kitchen", ""),
            ("14.250", "kitchen", ""),
            ("14,2", "kitchen", ""),
            ("refund", "trip", ""),
            ("cancelation policy", "trip", "cancelation"),
            ("482.15", "water", ""),
            ("482,15", "water", ""),
            ("482", "water", ""),
            ("30 dec", "water", ""),
            ("dec 30", "water", ""),
            ("30.12.2026", "water", ""),
            ("2026-12-30", "water", ""),
            ("meter", "water", ""),
            ("water compny", "water", ""),
            ("run newsletter", "ideas", ""),
            ("newsletter runing", "ideas", ""),
            ("blue folder invoices", "kitchen", ""),
            ("folder invoice", "kitchen", ""),
            ("cabinet quote", "kitchen", ""),
            ("tiles contractor price", "kitchen", "price"),
        ] {
            let hits = i.query(&q(typed), 10, 100);
            let first = hits.first().unwrap_or_else(|| panic!("{typed}: nothing"));
            assert_eq!(
                (first.id.as_str(), first.missing.join(" ").as_str()),
                (id, missing),
                "{typed}"
            );
        }
        // Two words of which only a small one is anywhere: nothing.
        assert!(i.query(&q("what's the"), 10, 100).is_empty());
        // Nothing alike stays nothing, and a wrong digit is another number, not a slip.
        assert!(i.query(&q("helicopter"), 10, 100).is_empty());
        assert!(i.query(&q("14251"), 10, 100).is_empty());
        // The place it was found is shown and marked, slip or not.
        let hits = i.query(&q("plummer"), 10, 100);
        let s = hits[0].snippet.as_ref().unwrap();
        assert_eq!(
            (hits[0].block_id.as_deref(), s.ranges.len()),
            (Some("c"), 1)
        );
    }

    #[test]
    fn near_matches_come_last_and_only_when_few_hold_every_word() {
        let mut i = SearchIndex::default();
        i.upsert(doc(
            "both",
            "Notes",
            None,
            &[("a", "the garden wall needs paint")],
            0,
        ));
        i.upsert(doc("one", "Garden wall garden wall", None, &[], 90));
        let hits = i.query(&q("garden wall paint"), 10, 100);
        let ids: Vec<_> = hits
            .iter()
            .map(|h| (h.id.as_str(), h.missing.len()))
            .collect();
        assert_eq!(ids, [("both", 0), ("one", 1)]);
        for n in 0..3 {
            i.upsert(doc(&format!("m{n}"), "Paint the garden wall", None, &[], 0));
        }
        let hits = i.query(&q("garden wall paint"), 10, 100);
        assert!(hits.iter().all(|h| h.missing.is_empty()));
        assert_eq!(hits.len(), 4);
    }

    /// First results at 5,000 pages (the 30 ms of power-docs-data#4; run it with `--ignored --nocapture`, any profile).
    #[test]
    #[ignore = "a measurement"]
    fn time_of_a_query_at_5000_pages() {
        let words: Vec<String> = (0..6_000u32)
            .map(|n| {
                let mut w = String::new();
                let mut x = n.wrapping_mul(2_654_435_761) >> 8;
                for k in 0..3 + n % 4 {
                    w.push(b"bcdfglmnprst"[(x % 12) as usize] as char);
                    w.push(b"aeiou"[((x >> 4) % 5) as usize] as char);
                    x = (x >> 5) ^ (n * (k + 7));
                }
                w
            })
            .collect();
        let mut i = SearchIndex::default();
        let mut seed = 7usize;
        for p in 0..5_000 {
            let blocks: Vec<(String, String)> = (0..20)
                .map(|b| {
                    let text: Vec<&str> = (0..12)
                        .map(|_| {
                            seed =
                                seed.wrapping_mul(1_103_515_245).wrapping_add(12_345) & 0x7fff_ffff;
                            // A few words are everywhere, most are rare.
                            let r = (seed >> 8) % 1_000;
                            words[(r * r * r) / 166_667 % words.len()].as_str()
                        })
                        .collect();
                    (format!("b{b}"), text.join(" "))
                })
                .collect();
            let mut d = doc(
                &format!("p{p}"),
                &format!("{} {} {p}", words[p % 6_000], words[(p * 7) % 6_000]),
                None,
                &[],
                p as i64,
            );
            d.blocks = blocks;
            i.upsert(d);
        }
        for typed in [
            "a".to_owned(),
            "ba".to_owned(),
            words[0].clone(),
            format!("{} {}", words[0], words[1]),
            format!("{} {} {}", words[0], words[40], words[900]),
            format!("{} {} qqqqqqq", words[3], words[2]),
            "bacadafx".to_owned(),
        ] {
            let query = q(&typed);
            let mut best = u128::MAX;
            let mut hits = 0;
            for _ in 0..5 {
                let t = std::time::Instant::now();
                hits = i.query(&query, 60, 100).len();
                best = best.min(t.elapsed().as_micros());
            }
            println!("{typed:>30}: {:.1} ms, {hits} hits", best as f64 / 1000.0);
        }
    }

    #[test]
    fn fuzzy_title() {
        let i = index();
        let hits = i.query(&q("mtg nts"), 10, 100);
        assert_eq!(hits[0].id, "p3");
    }

    #[test]
    fn operators_and_hidden() {
        let mut i = index();
        let hits = i.query(&q("budget in:root"), 10, 100);
        assert_eq!(hits.len(), 2);
        let hits = i.query(&q("in:root"), 10, 100);
        assert_eq!(hits.len(), 2);
        i.set_hidden("p1", true);
        assert!(i.query(&q("grocery"), 10, 100).is_empty());
        i.remove("p2");
        assert!(i.query(&q("lisbon"), 10, 100).is_empty());
        assert_eq!(i.len(), 3);
        let parsed = parse_query("x type:row,db edited:2026-01-02", None, 0);
        assert_eq!(
            parsed.kinds,
            Some(vec![SearchHitKind::Row, SearchHitKind::Database])
        );
        assert_eq!(parsed.edited_from, Some(1_767_312_000_000));
        assert_eq!(parsed.text, "x");
    }

    #[test]
    fn events_are_found_by_words_with_their_calendar_and_start() {
        let mut i = index();
        let cal = doc("cal:team", "Team calendar", None, &[], 0);
        let mut ev = doc(
            "ev:team|u1",
            "Dentist",
            Some("cal:team"),
            &[("", "Main St 5"), ("", "Bring card")],
            50,
        );
        ev.kind = SearchHitKind::Event;
        i.replace_events(
            vec![cal],
            vec![EventDoc {
                doc: ev,
                start: "2026-11-27T14:00:00Z".into(),
            }],
        );
        assert!(i.events_indexed());
        let hits = i.query(&q("dentist"), 10, 100);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].kind, SearchHitKind::Event);
        assert_eq!(hits[0].path, vec!["Team calendar".to_string()]);
        assert_eq!(hits[0].start.as_deref(), Some("2026-11-27T14:00:00Z"));
        // Body words give a snippet; the hidden calendar document never shows.
        let hits = i.query(&q("card "), 10, 100);
        assert_eq!(hits[0].id, "ev:team|u1");
        assert!(hits[0].snippet.as_ref().unwrap().text.contains("card"));
        assert!(i.query(&q("team calendar "), 10, 100).is_empty());
        // Fuzzy-only matches skip events; pages still match fuzzily.
        assert!(i.query(&q("dntst"), 10, 100).is_empty());
        // Replacing drops the old events.
        i.replace_events(Vec::new(), Vec::new());
        assert!(i.query(&q("dentist"), 10, 100).is_empty());
        assert_eq!(i.len(), 4);
        let parsed = parse_query("x type:event", None, 0);
        assert_eq!(parsed.kinds, Some(vec![SearchHitKind::Event]));
    }

    #[test]
    fn title_change_reindexes() {
        let mut i = index();
        i.update_meta("p3", "Standup log", None, None, 40, false);
        assert!(
            i.query(&q("standup "), 10, 100)
                .iter()
                .any(|h| h.id == "p3")
        );
        assert!(i.query(&q("meeting "), 10, 100).is_empty());
        // Body still indexed.
        assert!(!i.query(&q("quarterly "), 10, 100).is_empty());
    }
}
