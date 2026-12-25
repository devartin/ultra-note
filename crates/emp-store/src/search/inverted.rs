//! The inverted index: term → postings `(doc, field, tf)`. A `BTreeMap` keeps terms sorted so prefix expansion of
//! the last query word is a range scan.

use std::collections::BTreeMap;

/// Field number of a document's title; block `n` is field `n + 1`.
pub const TITLE_FIELD: u32 = 0;

/// One posting.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Posting {
    /// Internal document number.
    pub doc: u32,
    /// Field (title or block).
    pub field: u32,
    /// Term frequency in the field.
    pub tf: u32,
}

/// Term dictionary with postings lists, each in document order: a word every row of a large database has ("2026", a
/// status) is taken out of one row by halving, not by reading the list, or undoing a large import took minutes.
#[derive(Debug, Default, Clone, serde::Serialize, serde::Deserialize)]
pub struct Inverted {
    terms: BTreeMap<String, Vec<Posting>>,
}

impl Inverted {
    /// Adds a posting.
    pub fn add(&mut self, term: &str, posting: Posting) {
        match self.terms.get_mut(term) {
            Some(v) => {
                let at = |p: &Posting| (p.doc, p.field);
                if v.last().is_none_or(|l| at(l) < at(&posting)) {
                    v.push(posting);
                } else {
                    match v.binary_search_by_key(&at(&posting), at) {
                        Ok(i) => v[i] = posting,
                        Err(i) => v.insert(i, posting),
                    }
                }
            }
            None => {
                self.terms.insert(term.to_owned(), vec![posting]);
            }
        }
    }

    /// Removes every posting of `doc` under the given terms.
    pub fn remove_doc(&mut self, doc: u32, terms: &[String]) {
        for t in terms {
            if let Some(v) = self.terms.get_mut(t) {
                let from = v.partition_point(|p| p.doc < doc);
                let to = from + v[from..].partition_point(|p| p.doc == doc);
                v.drain(from..to);
                if v.is_empty() {
                    self.terms.remove(t);
                }
            }
        }
    }

    /// Exact postings.
    #[must_use]
    pub fn get(&self, term: &str) -> &[Posting] {
        self.terms.get(term).map_or(&[], Vec::as_slice)
    }

    /// The term as the index holds it, with its postings.
    #[must_use]
    pub fn entry(&self, term: &str) -> Option<(&str, &[Posting])> {
        self.terms
            .get_key_value(term)
            .map(|(t, v)| (t.as_str(), v.as_slice()))
    }

    /// Terms starting with `prefix` (excluding the exact term), at most `limit`.
    pub fn prefixed<'a>(
        &'a self,
        prefix: &str,
        limit: usize,
    ) -> impl Iterator<Item = (&'a str, &'a [Posting])> {
        self.terms
            .range::<str, _>((
                std::ops::Bound::Excluded(prefix),
                std::ops::Bound::Unbounded,
            ))
            .take_while(move |(t, _)| t.starts_with(prefix))
            .take(limit)
            .map(|(t, v)| (t.as_str(), v.as_slice()))
    }

    /// Terms with the same first letter as `word` that are one slip of the keys away from it: a letter missing, extra,
    /// changed, or two swapped. With `starts`, a longer term counts when its beginning is ("plumme" for "plumber").
    #[must_use]
    pub fn near<'a>(
        &'a self,
        word: &str,
        starts: bool,
        limit: usize,
    ) -> Vec<(&'a str, &'a [Posting])> {
        let w: Vec<char> = word.chars().collect();
        let Some(first) = w.first() else {
            return Vec::new();
        };
        let from = first.to_string();
        let mut out = Vec::new();
        for (t, v) in self.terms.range::<str, _>((
            std::ops::Bound::Included(from.as_str()),
            std::ops::Bound::Unbounded,
        )) {
            if !t.starts_with(*first) || out.len() >= limit {
                break;
            }
            if one_slip(&w, t, starts) {
                out.push((t.as_str(), v.as_slice()));
            }
        }
        out
    }

    /// Number of distinct terms.
    #[must_use]
    pub fn len(&self) -> usize {
        self.terms.len()
    }

    /// `true` if empty.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.terms.is_empty()
    }
}

/// Whether `term` is `w` with one letter missing, extra, changed, or two neighbours swapped. With `starts`, only the
/// beginning of a longer term has to be.
fn one_slip(w: &[char], term: &str, starts: bool) -> bool {
    let mut t = ['\0'; super::tokenize::MAX_TERM_CHARS];
    let mut n = 0;
    for c in term.chars() {
        // Only as much of a longer term as could matter.
        if n > w.len() || n == t.len() {
            n += 1;
            break;
        }
        t[n] = c;
        n += 1;
    }
    let long = n > w.len() + 1;
    if n + 1 < w.len() || (long && !starts) {
        return false;
    }
    let t = &t[..n.min(w.len() + 1).min(t.len())];
    let same = w.iter().zip(t).take_while(|(a, b)| a == b).count();
    let (rw, rt) = (&w[same..], &t[same..]);
    let fits = |a: &[char], b: &[char]| if starts { b.starts_with(a) } else { a == b };
    if rw.is_empty() {
        return starts || rt.len() <= 1;
    }
    // Extra letter typed, letter changed, letter left out, two swapped.
    fits(&rw[1..], rt)
        || (!rt.is_empty() && fits(&rw[1..], &rt[1..]))
        || (!rt.is_empty() && fits(rw, &rt[1..]))
        || (rw.len() > 1
            && rt.len() > 1
            && rw[0] == rt[1]
            && rw[1] == rt[0]
            && fits(&rw[2..], &rt[2..]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_slip_of_the_keys() {
        let slip = |a: &str, b: &str, starts| one_slip(&a.chars().collect::<Vec<_>>(), b, starts);
        for (typed, meant) in [
            ("compny", "company"),
            ("plummer", "plumber"),
            ("lisbn", "lisbon"),
            ("runing", "running"),
            ("recieve", "receive"),
            ("hotell", "hotel"),
            ("budgte", "budget"),
        ] {
            assert!(slip(typed, meant, false), "{typed} for {meant}");
        }
        assert!(!slip("plummer", "plumbing", false));
        assert!(!slip("budget", "gadget", false));
        assert!(!slip("budgte", "budgeting", false));
        assert!(slip("budgte", "budgeting", true));
        assert!(slip("plumme", "plumber", true));
        assert!(!slip("letter", "lemon", true));
    }

    #[test]
    fn postings_stay_in_document_order() {
        let mut i = Inverted::default();
        let p = |doc, field| Posting { doc, field, tf: 1 };
        for (d, f) in [(5, 0), (2, 1), (9, 0), (2, 0), (5, 3)] {
            i.add("rome", p(d, f));
        }
        let of = |i: &Inverted| -> Vec<(u32, u32)> {
            i.get("rome").iter().map(|p| (p.doc, p.field)).collect()
        };
        assert_eq!(of(&i), [(2, 0), (2, 1), (5, 0), (5, 3), (9, 0)]);
        i.remove_doc(5, &["rome".into()]);
        i.remove_doc(7, &["rome".into(), "paris".into()]);
        assert_eq!(of(&i), [(2, 0), (2, 1), (9, 0)]);
    }

    #[test]
    fn add_prefix_remove() {
        let mut i = Inverted::default();
        i.add(
            "budget",
            Posting {
                doc: 1,
                field: 0,
                tf: 1,
            },
        );
        i.add(
            "budgeting",
            Posting {
                doc: 2,
                field: 1,
                tf: 2,
            },
        );
        i.add(
            "bud",
            Posting {
                doc: 3,
                field: 1,
                tf: 1,
            },
        );
        assert_eq!(i.get("budget").len(), 1);
        let p: Vec<&str> = i.prefixed("bud", 10).map(|(t, _)| t).collect();
        assert_eq!(p, vec!["budget", "budgeting"]);
        i.remove_doc(1, &["budget".into()]);
        assert!(i.get("budget").is_empty());
        assert_eq!(i.len(), 2);
    }
}
