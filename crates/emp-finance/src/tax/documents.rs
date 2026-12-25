//! Expected-document checklist (Tax Organizer "Document checklist" database) from `pack.documents` and the
//! user's answers.

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use super::pack::TaxPack;

/// An expected document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpectedDoc {
    /// Document (e.g. `W-2`).
    pub doc: String,
    /// The answer tag that triggered it.
    pub because: String,
    /// When it is normally available (in the following year).
    pub expected_by: Option<NaiveDate>,
}

/// Builds the checklist. `answers` are tags such as `income:employment`, `event:bought_home`, `hsa`.
/// A rule's `when` may list alternatives separated by `|`; `unless`, written the same way, switches it off. Documents
/// appear once, in pack order.
pub fn expected_documents(pack: &TaxPack, answers: &[String]) -> Vec<ExpectedDoc> {
    let mut out: Vec<ExpectedDoc> = Vec::new();
    let hit = |tags: &str| {
        tags.split('|')
            .map(str::trim)
            .find(|alt| answers.iter().any(|a| a == alt))
            .map(str::to_owned)
    };
    for rule in &pack.documents {
        if rule.unless.as_deref().and_then(hit).is_some() {
            continue;
        }
        let Some(because) = hit(&rule.when) else {
            continue;
        };
        for doc in &rule.docs {
            if out.iter().any(|d| &d.doc == doc) {
                continue;
            }
            let expected_by = pack.expected_by.get(doc).and_then(|md| {
                NaiveDate::parse_from_str(&format!("{}-{md}", pack.year + 1), "%Y-%m-%d").ok()
            });
            out.push(ExpectedDoc {
                doc: doc.clone(),
                because: because.clone(),
                expected_by,
            });
        }
    }
    out
}

/// Whether an expected document is late (`doc-late` rule: not received by expected date + 14 days).
pub fn is_late(doc: &ExpectedDoc, received: bool, today: NaiveDate) -> bool {
    !received && doc.expected_by.is_some_and(|d| (today - d).num_days() > 14)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tax::pack::builtin;

    #[test]
    fn checklist() {
        let us = builtin("us-federal-2026").unwrap();
        let answers: Vec<String> = [
            "income:employment",
            "income:crypto",
            "deduction:mortgage",
            "hsa",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        let docs = expected_documents(&us, &answers);
        let names: Vec<&str> = docs.iter().map(|d| d.doc.as_str()).collect();
        assert_eq!(names, ["W-2", "1099-B", "1098", "1099-SA", "5498-SA"]);
        assert_eq!(docs[0].expected_by.unwrap().to_string(), "2027-01-31");
        assert_eq!(docs[1].because, "income:crypto");
        assert!(is_late(&docs[0], false, "2027-02-15".parse().unwrap()));
        assert!(!is_late(&docs[0], false, "2027-02-14".parse().unwrap()));
        assert!(!is_late(&docs[0], true, "2027-06-01".parse().unwrap()));
    }

    #[test]
    fn a_broker_sends_one_form() {
        let us = builtin("us-federal-2026").unwrap();
        let names = |tags: &[&str]| -> Vec<String> {
            let answers: Vec<String> = tags.iter().map(|s| (*s).to_owned()).collect();
            expected_documents(&us, &answers)
                .into_iter()
                .map(|d| d.doc)
                .collect()
        };
        assert_eq!(
            names(&["income:brokerage", "income:dividends"]),
            ["Consolidated 1099"]
        );
        // Dividends without a broker; an exchange's form beside the broker's.
        assert_eq!(names(&["income:dividends"]), ["1099-DIV"]);
        assert_eq!(
            names(&["income:brokerage", "income:crypto", "income:dividends"]),
            ["Consolidated 1099", "1099-B"]
        );
    }
}
