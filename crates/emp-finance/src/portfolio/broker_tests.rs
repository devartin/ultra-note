//! One small file per broker, in the layout the broker downloads (`tests/fixtures/broker_files.json`, which the browser
//! mock reads too). Every expected line is worked out by hand: `date kind ticker shares price amount fees`.

use super::*;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    name: String,
    day_first: bool,
    broker: String,
    text: String,
    lines: Vec<String>,
}

fn line(r: &BrokerRow) -> String {
    let d = r.date.map(|d| d.to_string()).unwrap_or_default();
    let symbol = r.symbol.as_deref().unwrap_or("-");
    if let Some(p) = &r.problem {
        return format!("{d} ! {symbol} {p}");
    }
    let n = |x: Option<Decimal>| x.map_or("-".into(), |x| x.normalize().to_string());
    let kind = serde_json::to_value(r.kind.unwrap()).unwrap();
    let ratio = r.ratio.map(|r| format!(" ratio {}", r.normalize()));
    format!(
        "{d} {} {symbol} {} {} {} {}{}",
        kind.as_str().unwrap(),
        n(r.qty),
        n(r.price),
        r.amount.normalize(),
        r.fees.normalize(),
        ratio.unwrap_or_default()
    )
}

#[test]
fn every_broker_layout_reads_to_the_cent() {
    let cases: Vec<Case> =
        serde_json::from_str(include_str!("../../tests/fixtures/broker_files.json")).unwrap();
    assert!(cases.len() >= 8);
    for c in cases {
        let f = read(c.text.as_bytes(), c.day_first, &ImportOptions::default()).unwrap();
        let broker = serde_json::to_value(f.broker).unwrap();
        assert_eq!(broker.as_str(), Some(c.broker.as_str()), "{}", c.name);
        let got: Vec<String> = f.rows.iter().map(line).collect();
        assert_eq!(got, c.lines, "{}", c.name);
        assert!(f.rows.iter().enumerate().all(|(i, r)| r.idx == i));
    }
}

#[test]
fn a_list_of_holdings_says_what_to_download_instead() {
    let e = read(
        b"Account Number,Account Name,Symbol,Description,Quantity,Last Price,Current Value\nZ1,Individual,VTI,VANGUARD,10,250,2500\n",
        false,
        &ImportOptions::default(),
    )
    .unwrap_err();
    assert!(e.to_string().contains("activity or history"), "{e}");
    assert!(read(b"hello", false, &ImportOptions::default()).is_err());
    assert!(read(b"", false, &ImportOptions::default()).is_err());
}

#[test]
fn names_in_capitals_are_written_like_names() {
    for (from, to) in [
        ("NVIDIA CORP", "Nvidia Corp"),
        (
            "SCHWAB US DIVIDEND EQUITY ETF",
            "Schwab US Dividend Equity ETF",
        ),
        ("VANGUARD S&P 500 INDEX", "Vanguard S&P 500 Index"),
        ("iShares Core MSCI", "iShares Core MSCI"),
        ("", ""),
    ] {
        assert_eq!(tidy_name(from), to);
    }
}
