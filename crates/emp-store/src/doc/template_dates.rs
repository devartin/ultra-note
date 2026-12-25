//! `@today`, `@tomorrow`, `@yesterday` and `@time` typed as plain text in a template become the date (a date mention)
//! or the time when the template is used, as row templates already do with their values.

use chrono::{Duration, NaiveDate};
use serde_json::json;

use crate::model::{TipTapDoc, TipTapNode};

const WORDS: [&str; 4] = ["@today", "@tomorrow", "@yesterday", "@time"];

/// The first of the words in `text` that stands alone: `(start, word)`.
fn find(text: &str) -> Option<(usize, &'static str)> {
    let own = |c: Option<char>| !c.is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '@');
    text.match_indices('@').find_map(|(i, _)| {
        WORDS
            .iter()
            .find(|w| {
                text[i..].starts_with(**w)
                    && own(text[..i].chars().next_back())
                    && own(text[i + w.len()..].chars().next())
            })
            .map(|w| (i, *w))
    })
}

fn fill(node: &TipTapNode, day: NaiveDate, time: &str, out: &mut Vec<TipTapNode>) -> bool {
    let code = node.marks.iter().flatten().any(|m| m.kind == "code");
    let mut rest = node.text.as_deref().unwrap_or("");
    if node.kind != "text" || code || find(rest).is_none() {
        out.push(node.clone());
        return false;
    }
    let mut pieces: Vec<(String, Option<NaiveDate>)> = Vec::new();
    while let Some((i, w)) = find(rest) {
        pieces.push((rest[..i].to_owned(), None));
        pieces.push(match w {
            "@today" => (String::new(), Some(day)),
            "@tomorrow" => (String::new(), Some(day + Duration::days(1))),
            "@yesterday" => (String::new(), Some(day - Duration::days(1))),
            _ => (time.to_owned(), None),
        });
        rest = &rest[i + w.len()..];
    }
    pieces.push((rest.to_owned(), None));
    let mut text = String::new();
    let mut dates = Vec::new();
    for (t, d) in pieces {
        text.push_str(&t);
        if let Some(d) = d {
            dates.push((std::mem::take(&mut text), d));
        }
    }
    for (before, d) in dates {
        if !before.is_empty() {
            let mut n = node.clone();
            n.text = Some(before);
            out.push(n);
        }
        out.push(
            TipTapNode::new("mention")
                .with_attr("kind", json!("date"))
                .with_attr("date", json!({ "start": d.to_string(), "time": false })),
        );
    }
    if !text.is_empty() {
        let mut n = node.clone();
        n.text = Some(text);
        out.push(n);
    }
    true
}

/// Puts the dates in, on `day` at `time` (as the person writes a time). Whether anything was there to fill.
pub fn fill_dates(doc: &mut TipTapDoc, day: NaiveDate, time: &str) -> bool {
    fn walk(nodes: &mut Vec<TipTapNode>, day: NaiveDate, time: &str) -> bool {
        let mut any = false;
        if nodes.iter().any(|n| n.kind == "text") {
            let mut out = Vec::with_capacity(nodes.len());
            for n in nodes.iter() {
                any |= fill(n, day, time, &mut out);
            }
            if any {
                *nodes = out;
            }
        }
        for n in nodes {
            if n.kind != "codeBlock"
                && let Some(c) = &mut n.content
            {
                any |= walk(c, day, time);
            }
        }
        any
    }
    walk(&mut doc.content, day, time)
}
