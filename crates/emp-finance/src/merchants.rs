//! Well-known shops and words, for sorting a first import offline (`packs/merchants.json`, also read by the browser mock
//! and by the list in Rules).
//!
//! It is only ever a suggestion: rules, payee aliases, past choices and the file's own category come first, a suggested
//! category must exist in the person's budget, and the row stays in "To review" until it is confirmed.
//!
//! Matching: the bank's text is reduced to lower-case words ("NETFLIX.COM 866-579-7172 CA" → "netflix com 866 579 7172
//! ca"); a pattern matches whole words in a row, the longest one wins, and a place wins over a plain word.

use std::collections::{BTreeMap, HashMap};
use std::sync::LazyLock;

use serde::{Deserialize, Serialize};

/// The list as shipped.
pub const MERCHANTS_JSON: &str = include_str!("../packs/merchants.json");

/// One entry: a place with its name, or a word without one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// How the place is written ("Trader Joe's"); absent for a word, which keeps the payee's own name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Lower-case words to look for.
    #[serde(rename = "match")]
    pub patterns: Vec<String>,
    /// Key into [`Pack::categories`].
    pub category: String,
    /// Only for money in (`true`) or money out (`false`).
    #[serde(default, rename = "in", skip_serializing_if = "Option::is_none")]
    pub money_in: Option<bool>,
}

/// The whole list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Pack {
    /// Category names to try, in order, per key.
    pub categories: BTreeMap<String, Vec<String>>,
    /// Shops and services.
    pub places: Vec<Entry>,
    /// Plain words ("payroll", "pharmacy").
    pub words: Vec<Entry>,
}

/// What the person changed in the list: per first pattern of an entry, the category they chose, or `None` to switch it
/// off (kv `ui.money` / `merchants:<instance>`).
pub type Edits = BTreeMap<String, Option<String>>;

static PACK: LazyLock<Pack> = LazyLock::new(|| {
    serde_json::from_str(MERCHANTS_JSON).unwrap_or(Pack {
        categories: BTreeMap::new(),
        places: Vec::new(),
        words: Vec::new(),
    })
});

/// The list as shipped.
#[must_use]
pub fn pack() -> &'static Pack {
    &PACK
}

/// What a bank text was recognised as.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    /// The place's name, or `None` for a plain word.
    pub name: Option<&'static str>,
    /// Names of categories to try, in order (the one the person chose comes first).
    pub categories: Vec<String>,
}

/// Lower-case words separated by one space, with a space at both ends.
fn words(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 2);
    out.push(' ');
    for c in raw.chars() {
        if c.is_alphanumeric() {
            out.extend(c.to_lowercase());
        } else if c != '\'' && c != '’' && !out.ends_with(' ') {
            out.push(' ');
        }
    }
    if !out.ends_with(' ') {
        out.push(' ');
    }
    out
}

/// One pattern of the list: its entry, and whether that is a place.
type Pattern = (&'static str, &'static Entry, bool);

/// Every pattern under its first word, so a row looks at a handful of them and not at all 600.
static BY_WORD: LazyLock<HashMap<&'static str, Vec<Pattern>>> = LazyLock::new(|| {
    let p = pack();
    let mut out: HashMap<&'static str, Vec<Pattern>> = HashMap::new();
    let places = p.places.iter().map(|e| (e, true));
    for (e, place) in places.chain(p.words.iter().map(|e| (e, false))) {
        for pattern in &e.patterns {
            let first = pattern.split(' ').next().unwrap_or_default();
            out.entry(first).or_default().push((pattern, e, place));
        }
    }
    out
});

/// Recognises a bank text. `money_in` is the row's direction.
#[must_use]
pub fn recognise(raw: &str, money_in: bool, edits: &Edits) -> Option<Hit> {
    let text = words(raw);
    let mut best: Option<Pattern> = None;
    for (i, _) in text.match_indices(' ') {
        let rest = &text[i + 1..];
        let first = rest.split(' ').next().unwrap_or_default();
        for &(pattern, e, place) in BY_WORD.get(first).into_iter().flatten() {
            let fits = e.money_in.is_none_or(|way| way == money_in)
                && rest
                    .strip_prefix(pattern)
                    .is_some_and(|after| after.starts_with(' '));
            // A place before a word, then the longer pattern.
            if fits && best.is_none_or(|(p, _, was)| (place, pattern.len()) > (was, p.len())) {
                best = Some((pattern, e, place));
            }
        }
    }
    let (_, entry, place) = best?;
    let edit = entry.patterns.first().and_then(|k| edits.get(k));
    let categories = match edit {
        // Switched off: the name still helps, the category is left to the person.
        Some(None) => Vec::new(),
        Some(Some(own)) => vec![own.clone()],
        None => pack()
            .categories
            .get(&entry.category)
            .cloned()
            .unwrap_or_default(),
    };
    Some(Hit {
        name: entry.name.as_deref().filter(|_| place),
        categories,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(raw: &str, money_in: bool) -> (Option<&'static str>, String) {
        let h = recognise(raw, money_in, &Edits::new()).unwrap_or_else(|| panic!("{raw}"));
        (h.name, h.categories[0].clone())
    }

    #[test]
    fn the_list_reads_and_every_category_key_exists() {
        let p = pack();
        assert!(p.places.len() > 250 && p.words.len() > 80);
        for e in p.places.iter().chain(&p.words) {
            assert!(p.categories.contains_key(&e.category), "{e:?}");
            assert!(!e.patterns.is_empty());
        }
    }

    #[test]
    fn what_banks_really_print() {
        for (raw, name, cat) in [
            (
                "NETFLIX.COM 866-579-7172 CA",
                Some("Netflix"),
                "Subscriptions",
            ),
            (
                "SPOTIFY USA 4029357733 CA",
                Some("Spotify"),
                "Subscriptions",
            ),
            (
                "DD DOORDASH CHIPOTLE 855-973-1040 CA",
                Some("DoorDash"),
                "Dining out",
            ),
            ("MTA*NYCT PAYGO", Some("MTA"), "Transportation"),
            ("VERIZON WRLS D2150-01 NY", Some("Verizon"), "Phone"),
            ("SHELL OIL 57444321", Some("Shell"), "Fuel"),
            (
                "TRADER JOE'S #552 BROOKLYN NY",
                Some("Trader Joe's"),
                "Groceries",
            ),
            (
                "UBER *EATS HELP.UBER.COM CA",
                Some("Uber Eats"),
                "Dining out",
            ),
            ("UBER *TRIP", Some("Uber"), "Transportation"),
            ("AMAZON PRIME*2K3AB1", Some("Amazon Prime"), "Subscriptions"),
            ("AMZN Mktp US*2K3AB1CD0", Some("Amazon"), "Shopping"),
            ("CITY DENTAL GROUP", None, "Medical"),
        ] {
            assert_eq!(seen(raw, false), (name, cat.to_owned()), "{raw}");
        }
        assert_eq!(
            seen("ACME CORP PAYROLL PPD ID: 9111", true),
            (None, "Paycheck".into())
        );
    }

    #[test]
    fn it_does_not_guess_inside_words_or_the_wrong_way() {
        let none = |raw: &str, money_in| recognise(raw, money_in, &Edits::new());
        // "Rent" is a word, "Parent" and "Brent" are not it; "Shellfish" is no petrol.
        assert_eq!(none("PARENT TEACHER ASSOC", false), None);
        assert_eq!(none("SHELLFISH SHACK", false), None);
        // A payroll company that is paid is not a paycheck.
        assert_eq!(none("PAYROLL SERVICES LLC", false), None);
        assert_eq!(none("", false), None);
    }

    #[test]
    fn the_person_changes_the_list() {
        let own = Edits::from([
            ("netflix".to_owned(), Some("Fun".to_owned())),
            ("spotify".to_owned(), None),
        ]);
        assert_eq!(
            recognise("NETFLIX.COM", false, &own).unwrap().categories,
            ["Fun"]
        );
        let off = recognise("SPOTIFY USA", false, &own).unwrap();
        assert_eq!((off.name, off.categories.len()), (Some("Spotify"), 0));
    }
}
