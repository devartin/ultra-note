//! US market hours (NYSE and Nasdaq), in New York time.
//!
//! Regular session 9:30–16:00, or 13:00 on half days (3 July, the day after Thanksgiving, 24 December), pre-market
//! from 4:00, after hours for four hours. The holidays are the exchanges' own: markets open on Columbus Day and Veterans
//! Day and close on Good Friday, so the federal calendar does not do.

use chrono::{
    DateTime, Datelike, Duration, NaiveDate, NaiveTime, TimeZone, Timelike, Utc, Weekday,
};
use chrono_tz::America::New_York;

use super::MarketState;

/// Minutes after midnight.
const PRE: u32 = 4 * 60;
const OPEN: u32 = 9 * 60 + 30;
const CLOSE: u32 = 16 * 60;
const EARLY_CLOSE: u32 = 13 * 60;
const AFTER_HOURS: u32 = 4 * 60;

/// The `n`th `weekday` of a month (1-based).
fn nth(year: i32, month: u32, weekday: Weekday, n: u8) -> Option<NaiveDate> {
    NaiveDate::from_weekday_of_month_opt(year, month, weekday, n)
}

/// Easter Sunday (Gregorian; Meeus/Jones/Butcher).
fn easter(year: i32) -> Option<NaiveDate> {
    let a = year % 19;
    let (b, c) = (year / 100, year % 100);
    let (d, e) = (b / 4, b % 4);
    let g = (8 * b + 13) / 25;
    let h = (19 * a + b - d - g + 15) % 30;
    let (i, k) = (c / 4, c % 4);
    let l = (32 + 2 * e + 2 * i - h - k) % 7;
    let m = (a + 11 * h + 22 * l) / 451;
    let x = h + l - 7 * m + 114;
    NaiveDate::from_ymd_opt(
        year,
        u32::try_from(x / 31).ok()?,
        u32::try_from(x % 31 + 1).ok()?,
    )
}

/// A fixed-date holiday as the exchanges keep it: Friday when it falls on a Saturday, Monday when on a Sunday.
fn observed(year: i32, month: u32, day: u32) -> Option<NaiveDate> {
    let d = NaiveDate::from_ymd_opt(year, month, day)?;
    Some(match d.weekday() {
        Weekday::Sat => d - Duration::days(1),
        Weekday::Sun => d + Duration::days(1),
        _ => d,
    })
}

/// Whether US stock markets are closed all day on `d`.
#[must_use]
pub fn is_holiday(d: NaiveDate) -> bool {
    let y = d.year();
    if matches!(d.weekday(), Weekday::Sat | Weekday::Sun) {
        return true;
    }
    // New Year's Day on a Saturday is not made up for: 31 December closes the books.
    let new_year = observed(y, 1, 1).filter(|x| x.year() == y);
    let memorial = nth(y, 5, Weekday::Mon, 5).or_else(|| nth(y, 5, Weekday::Mon, 4));
    [
        new_year,
        nth(y, 1, Weekday::Mon, 3),
        nth(y, 2, Weekday::Mon, 3),
        easter(y).map(|e| e - Duration::days(2)),
        memorial,
        // A market holiday since 2022.
        observed(y, 6, 19).filter(|_| y >= 2022),
        observed(y, 7, 4),
        nth(y, 9, Weekday::Mon, 1),
        nth(y, 11, Weekday::Thu, 4),
        observed(y, 12, 25),
    ]
    .contains(&Some(d))
}

/// Whether `d` is a half day (close at 13:00).
fn closes_early(d: NaiveDate) -> bool {
    if is_holiday(d) {
        return false;
    }
    let thanksgiving = nth(d.year(), 11, Weekday::Thu, 4);
    match (d.month(), d.day()) {
        // 3 July before a weekday Independence Day; 24 December.
        (7, 3) => (d + Duration::days(1)).weekday().number_from_monday() <= 5,
        (12, 24) => true,
        _ => thanksgiving.is_some_and(|t| d == t + Duration::days(1)),
    }
}

/// Minutes after midnight of the close on `d`.
fn close_of(d: NaiveDate) -> u32 {
    if closes_early(d) { EARLY_CLOSE } else { CLOSE }
}

/// The US session at `now`.
#[must_use]
pub fn us_session(now: DateTime<Utc>) -> MarketState {
    let ny = now.with_timezone(&New_York);
    let d = ny.date_naive();
    if is_holiday(d) {
        return MarketState::Closed;
    }
    let close = close_of(d);
    match ny.hour() * 60 + ny.minute() {
        m if (PRE..OPEN).contains(&m) => MarketState::Pre,
        m if (OPEN..close).contains(&m) => MarketState::Open,
        m if (close..close + AFTER_HOURS).contains(&m) => MarketState::Post,
        _ => MarketState::Closed,
    }
}

/// When US markets closed on `d` (unix ms): the time an end-of-day price is from.
#[must_use]
pub fn us_close_millis(d: NaiveDate) -> i64 {
    let at = NaiveTime::from_hms_opt(close_of(d) / 60, 0, 0).unwrap_or_default();
    New_York
        .from_local_datetime(&d.and_time(at))
        .earliest()
        .map_or_else(|| noon_millis(d), |t| t.timestamp_millis())
}

/// Noon UTC on `d` (unix ms): the time of a price known only by its day, so it reads as that day in every time zone from
/// Hawaii to Sydney.
#[must_use]
pub fn noon_millis(d: NaiveDate) -> i64 {
    super::date_to_millis(d) + Duration::hours(12).num_milliseconds()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> MarketState {
        us_session(s.parse().unwrap())
    }

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    #[test]
    fn a_trading_day_in_winter_and_summer_time() {
        // Winter: New York is 5 hours behind UTC.
        assert_eq!(at("2026-12-22T08:59:00Z"), MarketState::Closed);
        assert_eq!(at("2026-12-22T09:00:00Z"), MarketState::Pre);
        assert_eq!(at("2026-12-22T14:29:00Z"), MarketState::Pre);
        assert_eq!(at("2026-12-22T14:30:00Z"), MarketState::Open);
        assert_eq!(at("2026-12-22T20:59:00Z"), MarketState::Open);
        assert_eq!(at("2026-12-22T21:00:00Z"), MarketState::Post);
        assert_eq!(at("2026-12-23T01:00:00Z"), MarketState::Closed);
        // Summer: 4 hours behind.
        assert_eq!(at("2026-07-14T13:29:00Z"), MarketState::Pre);
        assert_eq!(at("2026-07-14T13:30:00Z"), MarketState::Open);
        assert_eq!(at("2026-07-14T20:00:00Z"), MarketState::Post);
    }

    #[test]
    fn weekends_holidays_and_half_days() {
        // Saturday; Good Friday; Independence Day kept on Friday 3 July; Christmas; the day after a Sunday New Year.
        for day in [
            "2026-12-19",
            "2026-04-03",
            "2026-07-03",
            "2026-12-25",
            "2023-01-02",
            "2026-06-19",
            "2026-11-26",
            "2026-05-25",
            "2026-01-19",
            "2026-02-16",
            "2026-09-07",
        ] {
            assert!(is_holiday(d(day)), "{day}");
            assert_eq!(
                at(&format!("{day}T16:00:00Z")),
                MarketState::Closed,
                "{day}"
            );
        }
        // Columbus Day, Veterans Day, the Friday before a Saturday New Year, Juneteenth before it was a holiday.
        for day in ["2026-10-12", "2026-11-11", "2021-12-31", "2021-06-18"] {
            assert!(!is_holiday(d(day)), "{day}");
        }
        // 24 December closes at 13:00, then four hours after hours.
        assert_eq!(at("2026-12-24T17:59:00Z"), MarketState::Open);
        assert_eq!(at("2026-12-24T18:00:00Z"), MarketState::Post);
        assert_eq!(at("2026-12-24T22:00:00Z"), MarketState::Closed);
        assert_eq!(at("2026-11-27T18:30:00Z"), MarketState::Post);
        assert_eq!(at("2025-07-03T17:30:00Z"), MarketState::Post);
        // 2 July 2026 is a whole day: the holiday is on the 3rd.
        assert_eq!(at("2026-07-02T19:00:00Z"), MarketState::Open);
        // Christmas on a Saturday is kept on Friday the 24th.
        assert!(is_holiday(d("2021-12-24")));
    }

    #[test]
    fn end_of_day_prices_are_from_the_close() {
        let t = |s: &str| s.parse::<DateTime<Utc>>().unwrap().timestamp_millis();
        assert_eq!(us_close_millis(d("2026-12-23")), t("2026-12-23T21:00:00Z"));
        assert_eq!(us_close_millis(d("2026-07-14")), t("2026-07-14T20:00:00Z"));
        assert_eq!(us_close_millis(d("2026-12-24")), t("2026-12-24T18:00:00Z"));
        assert_eq!(noon_millis(d("2026-12-23")), t("2026-12-23T12:00:00Z"));
    }
}
