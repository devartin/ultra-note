//! Tokenizer: Unicode word boundaries (UAX #29), diacritic folding (NFKD minus combining marks) and lowercasing.
//! Tokens keep byte offsets into the original text so snippets can highlight the exact source characters.

use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;
use unicode_segmentation::UnicodeSegmentation;

/// Longest indexed term (in chars); longer words are truncated.
pub const MAX_TERM_CHARS: usize = 48;

/// One token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Token {
    /// Normalised term.
    pub term: String,
    /// Byte offset of the word in the source text.
    pub start: usize,
    /// Byte end offset.
    pub end: usize,
}

/// Normalises a word: NFKD, combining marks removed, lowercased, truncated.
#[must_use]
pub fn normalize_term(word: &str) -> String {
    word.nfkd()
        .filter(|c| !is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .take(MAX_TERM_CHARS)
        .collect()
}

/// Splits text into tokens (words containing at least one alphanumeric character).
#[must_use]
pub fn tokenize(text: &str) -> Vec<Token> {
    text.split_word_bound_indices()
        .filter(|(_, w)| w.chars().any(char::is_alphanumeric))
        .map(|(start, w)| Token {
            term: normalize_term(w),
            start,
            end: start + w.len(),
        })
        .filter(|t| !t.term.is_empty())
        .collect()
}

/// Other ways to write a term that is a number or a dotted date, so it is found however it was typed: "14,250",
/// "14.250" and "14'250" are also `14250`; "482,15" and "482.150" are also `482.15`; "30.12.2026" is also its three
/// parts. Empty for words and for plain numbers.
#[must_use]
pub fn number_forms(term: &str) -> Vec<String> {
    const MARKS: [char; 4] = ['.', ',', '\'', '’'];
    if !term.contains(MARKS)
        || !term
            .chars()
            .all(|c| c.is_ascii_digit() || MARKS.contains(&c))
    {
        return Vec::new();
    }
    let parts: Vec<&str> = term.split(MARKS).collect();
    if parts.iter().any(|p| p.is_empty()) {
        return Vec::new();
    }
    if let [d, m, y] = parts[..]
        && d.len() <= 2
        && m.len() <= 2
        && y.len() == 4
    {
        return vec![format!("{d:0>2}"), format!("{m:0>2}"), y.to_owned()];
    }
    let marks: Vec<char> = term.chars().filter(|c| MARKS.contains(c)).collect();
    let (last, rest) = (marks[marks.len() - 1], &marks[..marks.len() - 1]);
    let tail = parts[parts.len() - 1];
    // With two kinds of marks the last one is the decimal mark; one that stands alone is, unless three digits follow.
    let decimal = if rest.is_empty() {
        tail.len() != 3 || parts[0].len() > 3 || parts[0] == "0"
    } else {
        !rest.contains(&last)
    };
    let groups = if decimal {
        &parts[..parts.len() - 1]
    } else {
        &parts[..]
    };
    if groups.iter().skip(1).any(|g| g.len() != 3) {
        return Vec::new();
    }
    let whole = groups.concat();
    if !decimal {
        return vec![whole];
    }
    let cents = tail.trim_end_matches('0');
    vec![if cents.is_empty() {
        whole
    } else {
        format!("{whole}.{cents}")
    }]
}

/// Terms of a free-text query, in order (duplicates kept out).
#[must_use]
pub fn query_terms(q: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in tokenize(q) {
        if !out.contains(&t.term) {
            out.push(t.term);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds_case_and_diacritics() {
        let t = tokenize("Café CRÈME, naïve-test 42!");
        let terms: Vec<&str> = t.iter().map(|t| t.term.as_str()).collect();
        assert_eq!(terms, vec!["cafe", "creme", "naive", "test", "42"]);
        assert_eq!(&"Café CRÈME"[t[0].start..t[0].end], "Café");
    }

    #[test]
    fn numbers_in_any_spelling() {
        for (typed, forms) in [
            ("14,250", vec!["14250"]),
            ("14.250", vec!["14250"]),
            ("1'234'567", vec!["1234567"]),
            ("1,234.50", vec!["1234.5"]),
            ("1.234,56", vec!["1234.56"]),
            ("482,15", vec!["482.15"]),
            ("482.00", vec!["482"]),
            ("0.125", vec!["0.125"]),
            ("30.12.2026", vec!["30", "12", "2026"]),
            ("1.2.3", vec![]),
            ("14250", vec![]),
            ("v1.2", vec![]),
            ("3,", vec![]),
        ] {
            assert_eq!(number_forms(typed), forms, "{typed}");
        }
    }

    #[test]
    fn cjk_and_punctuation() {
        let t = tokenize("東京 — hello");
        assert!(t.iter().any(|x| x.term == "hello"));
        assert!(t.len() >= 2);
        assert!(tokenize("--- ... !!!").is_empty());
    }
}
