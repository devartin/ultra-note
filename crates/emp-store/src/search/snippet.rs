//! Snippets with highlight ranges. Ranges are returned in UTF-16 code units (JavaScript string indices).

use super::tokenize::{number_forms, tokenize};
use crate::model::Snippet;

/// Characters shown before the first match.
pub const LEAD_CHARS: usize = 60;
/// Maximum snippet length in characters.
pub const MAX_CHARS: usize = 180;

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Builds a snippet of `text` around the first token `matches` accepts (a term the query found, in any spelling).
#[must_use]
pub fn make_snippet(text: &str, matches: impl Fn(&str) -> bool) -> Option<Snippet> {
    let hits: Vec<(usize, usize)> = tokenize(text)
        .into_iter()
        .filter(|t| matches(&t.term) || number_forms(&t.term).iter().any(|f| matches(f)))
        .map(|t| (t.start, t.end))
        .collect();
    let &(first, _) = hits.first()?;
    // Window start: LEAD_CHARS before the first hit, on a char boundary.
    let before: Vec<(usize, char)> = text[..first].char_indices().collect();
    let start = if before.len() > LEAD_CHARS {
        before[before.len() - LEAD_CHARS].0
    } else {
        0
    };
    let end = text[start..]
        .char_indices()
        .nth(MAX_CHARS)
        .map_or(text.len(), |(i, _)| start + i);
    let prefix = if start > 0 { "…" } else { "" };
    let suffix = if end < text.len() { "…" } else { "" };
    let body = &text[start..end];
    let mut out = String::with_capacity(body.len() + 6);
    out.push_str(prefix);
    out.push_str(body);
    out.push_str(suffix);
    let base = utf16_len(prefix);
    let ranges = hits
        .into_iter()
        .filter(|(s, e)| *s >= start && *e <= end)
        .map(|(s, e)| {
            let a = base + utf16_len(&text[start..s]);
            [a, a + utf16_len(&text[s..e])]
        })
        .collect();
    Some(Snippet {
        text: out.replace('\n', " "),
        ranges,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn highlights_in_utf16_units() {
        let s = make_snippet("😀 grocery budget for june", |t| t == "budget").unwrap();
        assert_eq!(s.ranges, vec![[11, 17]]);
        let as_utf16: Vec<u16> = s.text.encode_utf16().collect();
        assert_eq!(String::from_utf16(&as_utf16[11..17]).unwrap(), "budget");
    }

    #[test]
    fn long_text_is_windowed() {
        let text = format!("{} needle {}", "word ".repeat(100), "tail ".repeat(100));
        let s = make_snippet(&text, |t| t == "needle").unwrap();
        assert!(s.text.starts_with('…') && s.text.ends_with('…'));
        let r = s.ranges[0];
        let u: Vec<u16> = s.text.encode_utf16().collect();
        assert_eq!(String::from_utf16(&u[r[0]..r[1]]).unwrap(), "needle");
    }

    #[test]
    fn a_number_in_another_spelling() {
        let s = make_snippet("They quoted 14,250 for it", |t| t == "14250").unwrap();
        assert_eq!(s.ranges, vec![[12, 18]]);
        assert!(make_snippet("budgeting tips", |t| t == "budget").is_none());
    }
}
