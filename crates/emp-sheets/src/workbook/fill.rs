//! The fill handle, ⌘D and ⌘R: a block of cells repeated or continued over a larger one. Rows a filter hides are
//! neither read nor written, and a series counts the rows that show.

use super::entry::bare;
use super::ops::{CellData, EditOutcome, Op};
use super::sheet::{Cell, CellInput, Sheet};
use super::tools::{FillMode, translated};
use super::{SheetError, Workbook};
use crate::address::{Rect, SheetId};
use crate::datetime::{date_to_serial, serial_to_ymd};
use crate::numfmt::is_date_format;
use crate::value::Value;
use chrono::NaiveDate;
use std::sync::Arc;

/// Day and month names, each list in order.
const NAMES: [&[&str]; 4] = [
    &["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
    &[
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday",
        "sunday",
    ],
    &[
        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
    ],
    &[
        "january",
        "february",
        "march",
        "april",
        "may",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december",
    ],
];

/// How a day or month name is written.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Case {
    Upper,
    Title,
    Lower,
}

impl Case {
    fn of(t: &str) -> Case {
        if t.chars().all(char::is_uppercase) {
            Case::Upper
        } else if t.chars().next().is_some_and(char::is_uppercase) {
            Case::Title
        } else {
            Case::Lower
        }
    }

    fn write(self, name: &str) -> String {
        match self {
            Case::Upper => name.to_uppercase(),
            Case::Lower => name.to_owned(),
            Case::Title => {
                let mut c = name.chars();
                c.next()
                    .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
                    .unwrap_or_default()
            }
        }
    }
}

/// `(list, position)` of a day or month name.
fn name_at(s: &str) -> Option<(usize, i64)> {
    let lower = s.trim().to_lowercase();
    NAMES
        .iter()
        .enumerate()
        .find_map(|(l, list)| Some((l, list.iter().position(|x| *x == lower)? as i64)))
}

/// Text ending in a number: `Item 9` → (`Item `, 9, width of a zero-padded number or 0).
fn numbered(s: &str) -> Option<(&str, i64, usize)> {
    let digits = s.len() - s.trim_end_matches(|c: char| c.is_ascii_digit()).len();
    if digits == 0 || digits > 15 {
        return None;
    }
    let (prefix, num) = s.split_at(s.len() - digits);
    let width = if num.starts_with('0') { digits } else { 0 };
    Some((prefix, num.parse().ok()?, width))
}

/// How one line (a column when filling down) goes on. `at` counts from the first source cell (negative before it).
#[derive(Clone, Debug, PartialEq)]
enum Series {
    /// Repeat the source.
    Copy,
    /// `first + step × at`.
    Numbers { first: f64, step: f64 },
    /// The same day every `step` months (`day` 31: the last one), plus the time of day.
    Months {
        first: i64,
        step: i64,
        day: u32,
        time: f64,
    },
    /// Day or month names.
    Names {
        list: usize,
        first: i64,
        step: i64,
        case: Case,
    },
    /// Text ending in a number; `quarters` go from 4 back to 1.
    Numbered {
        prefix: String,
        first: i64,
        step: i64,
        width: usize,
        quarters: bool,
    },
}

fn month_len(y: i64, m: u32) -> u32 {
    let next = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    NaiveDate::from_ymd_opt(next.0 as i32, next.1, 1)
        .and_then(|d| d.pred_opt())
        .map_or(28, |d| chrono::Datelike::day(&d))
}

/// How far apart two dates are when only one is there to go by: a cell that shows `Jan 2026` goes on with Feb, one that
/// shows `2026` with 2027; any other date with the next day.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Dates {
    /// Not dates.
    No,
    Daily,
    /// This many months apart.
    Monthly(i64),
}

impl Dates {
    fn of(code: &str) -> Dates {
        let has = |set: &'static str| bare(code, move |c| set.contains(c.to_ascii_lowercase()));
        if !is_date_format(code) {
            Dates::No
        } else if has("dhs") {
            Dates::Daily
        } else if has("m") {
            Dates::Monthly(1)
        } else if has("y") {
            Dates::Monthly(12)
        } else {
            Dates::Daily
        }
    }
}

/// Dates on the same day of the month a whole number of months apart (Jan 1, Feb 1; Jan 31, Feb 28; 2026, 2027).
fn months(vals: &[f64], dates: Dates, date1904: bool) -> Option<Series> {
    let time = vals[0].fract();
    if vals.iter().any(|v| (v.fract() - time).abs() > 1e-9) {
        return None;
    }
    let ymd: Vec<(i64, u32, u32)> = vals
        .iter()
        .map(|v| serial_to_ymd(*v, date1904).map(|(y, m, d)| (i64::from(y), m, d)))
        .collect::<Option<_>>()?;
    let index = |(y, m, _): &(i64, u32, u32)| y * 12 + i64::from(*m) - 1;
    let step = match (ymd.get(1), dates) {
        (Some(second), _) => index(second) - index(&ymd[0]),
        (None, Dates::Monthly(n)) => n,
        (None, _) => return None,
    };
    if step == 0 || ymd.windows(2).any(|w| index(&w[1]) - index(&w[0]) != step) {
        return None;
    }
    let ends = ymd.iter().all(|(y, m, d)| *d == month_len(*y, *m));
    let day = if ends {
        31
    } else {
        ymd.iter().map(|x| x.2).max()?
    };
    ymd.iter()
        .all(|(y, m, d)| *d == day.min(month_len(*y, *m)))
        .then(|| Series::Months {
            first: index(&ymd[0]),
            step,
            day,
            time,
        })
}

fn even_step(vals: &[i64]) -> Option<i64> {
    let step = vals.get(1).map_or(1, |b| b - vals[0]);
    vals.windows(2).all(|w| w[1] - w[0] == step).then_some(step)
}

impl Series {
    /// What the source cells of one line make.
    fn of(cells: &[Option<&Cell>], dates: Dates, date1904: bool) -> Series {
        let mut nums = Vec::new();
        let mut texts = Vec::new();
        for c in cells {
            match c.map(|c| &c.input) {
                Some(CellInput::Value(Value::Number(n))) => nums.push(*n),
                Some(CellInput::Value(Value::Text(t))) => texts.push(t.to_string()),
                _ => return Series::Copy,
            }
        }
        if !nums.is_empty() && nums.len() == cells.len() {
            if dates != Dates::No
                && let Some(s) = months(&nums, dates, date1904)
            {
                return s;
            }
            let step = if nums.len() == 1 {
                1.0
            } else {
                (nums[nums.len() - 1] - nums[0]) / (nums.len() - 1) as f64
            };
            return Series::Numbers {
                first: nums[0],
                step,
            };
        }
        if texts.is_empty() || texts.len() != cells.len() {
            return Series::Copy;
        }
        if let Some(at) = texts.iter().map(|t| name_at(t)).collect::<Option<Vec<_>>>() {
            let (list, first) = at[0];
            if at.iter().all(|a| a.0 == list) {
                let n = NAMES[list].len() as i64;
                let step = at.get(1).map_or(1, |b| (b.1 - first).rem_euclid(n));
                let even = at
                    .windows(2)
                    .all(|w| (w[1].1 - w[0].1).rem_euclid(n) == step);
                if even && step != 0 {
                    return Series::Names {
                        list,
                        first,
                        step,
                        case: Case::of(texts[0].trim()),
                    };
                }
            }
        }
        if let Some(at) = texts
            .iter()
            .map(|t| numbered(t))
            .collect::<Option<Vec<_>>>()
        {
            let (prefix, first, width) = at[0];
            let vals: Vec<i64> = at.iter().map(|a| a.1).collect();
            if at.iter().all(|a| a.0 == prefix)
                && let Some(step) = even_step(&vals)
            {
                return Series::Numbered {
                    prefix: prefix.to_owned(),
                    first,
                    step,
                    width,
                    quarters: matches!(prefix, "Q" | "Quarter ")
                        && vals.iter().all(|v| (1..=4).contains(v)),
                };
            }
        }
        Series::Copy
    }

    /// The value `at` cells from the first source cell; `None` repeats the source.
    fn value(&self, at: i64, date1904: bool) -> Option<Value> {
        Some(match self {
            Series::Copy => return None,
            Series::Numbers { first, step } => Value::number(first + step * at as f64),
            Series::Months {
                first,
                step,
                day,
                time,
            } => {
                let m = first + step * at;
                let (y, month) = (m.div_euclid(12), m.rem_euclid(12) as u32 + 1);
                let d = NaiveDate::from_ymd_opt(
                    i32::try_from(y).ok()?,
                    month,
                    (*day).min(month_len(y, month)),
                )?;
                Value::number(date_to_serial(d, date1904) + time)
            }
            Series::Names {
                list,
                first,
                step,
                case,
            } => {
                let names = NAMES[*list];
                let i = (first + step * at).rem_euclid(names.len() as i64) as usize;
                Value::text(case.write(names[i]))
            }
            Series::Numbered {
                prefix,
                first,
                step,
                width,
                quarters,
            } => {
                let n = first + step * at;
                let n = if *quarters {
                    (n - 1).rem_euclid(4) + 1
                } else {
                    n
                };
                Value::text(if n < 0 {
                    // "Item 1" upwards: Item 0, then the source again rather than "Item -1".
                    return None;
                } else {
                    format!("{prefix}{n:0width$}", width = *width)
                })
            }
        })
    }
}

/// Where the rows of a fill are, counted the way the person sees them.
struct Lines {
    /// Source rows (or columns) that show.
    source: Vec<u32>,
    /// Rows that show between the first and the last of both blocks; empty when none is hidden.
    shown: Vec<u32>,
}

impl Lines {
    /// How far `v` is from the first source line.
    fn offset(&self, v: u32) -> i64 {
        let first = self.source[0];
        if self.shown.is_empty() {
            return i64::from(v) - i64::from(first);
        }
        let pos = |x: u32| self.shown.partition_point(|s| *s < x) as i64;
        pos(v) - pos(first)
    }
}

impl Workbook {
    /// Fill `target` from `source` (the fill handle). The target normally extends the source.
    pub fn fill(
        &mut self,
        sheet: SheetId,
        source: Rect,
        target: Rect,
        mode: FillMode,
    ) -> Result<EditOutcome, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        if target.area() > 1_000_000 {
            return Err(SheetError::TooLarge("fill area".into()));
        }
        let vertical = target.c0 >= source.c0
            && target.c1 <= source.c1
            && (target.r1 > source.r1 || target.r0 < source.r0);
        let mut ops = self.fill_ops(s, source, target, mode, vertical);
        if let Some(lists) = self.lists_filled(s, source, target) {
            ops.push(Op::Lists { sheet, lists });
        }
        self.transact("Fill", None, ops)
    }

    fn fill_ops(
        &self,
        s: &Sheet,
        source: Rect,
        target: Rect,
        mode: FillMode,
        vertical: bool,
    ) -> Vec<Op> {
        let hidden = self.hidden_rows(s);
        let rows = Lines {
            source: (source.r0..=source.r1)
                .filter(|r| !hidden.contains(*r))
                .collect(),
            shown: if hidden.is_empty() {
                Vec::new()
            } else {
                (source.r0.min(target.r0)..=source.r1.max(target.r1))
                    .filter(|r| !hidden.contains(*r))
                    .collect()
            },
        };
        let cols = Lines {
            source: (source.c0..=source.c1).collect(),
            shown: Vec::new(),
        };
        let mut ops = Vec::new();
        if rows.source.is_empty() {
            return ops;
        }
        let pick = |lines: &Lines, v: u32| {
            let at = lines.offset(v);
            let i = at.rem_euclid(lines.source.len() as i64) as usize;
            (lines.source[i], at)
        };
        // One series per column when filling down or up, else per row.
        let series = |cells: Vec<(u32, u32)>| -> Series {
            if mode != FillMode::Series {
                return Series::Copy;
            }
            let dates = cells
                .last()
                .and_then(|&(r, c)| self.styles.num_fmt(self.effective_style(s, r, c)))
                .map_or(Dates::No, Dates::of);
            let cells: Vec<Option<&Cell>> = cells.iter().map(|&(r, c)| s.cell(r, c)).collect();
            Series::of(&cells, dates, self.calc.date1904)
        };
        let lines: Vec<Series> = if vertical {
            (source.c0..=source.c1)
                .map(|c| series(rows.source.iter().map(|r| (*r, c)).collect()))
                .collect()
        } else {
            rows.source
                .iter()
                .map(|r| series((source.c0..=source.c1).map(|c| (*r, c)).collect()))
                .collect()
        };
        for r in target.r0..=target.r1 {
            if hidden.contains(r) {
                continue;
            }
            let (sr, row_at) = pick(&rows, r);
            for c in target.c0..=target.c1 {
                if source.contains(r, c) {
                    continue;
                }
                let (sc, col_at) = pick(&cols, c);
                let (line, at) = if vertical {
                    ((sc - source.c0) as usize, row_at)
                } else {
                    (row_at.rem_euclid(rows.source.len() as i64) as usize, col_at)
                };
                let data = s.cell(sr, sc).map(|cell| {
                    let next = lines
                        .get(line)
                        .and_then(|l| l.value(at, self.calc.date1904));
                    let input = match (next, &cell.input) {
                        (Some(v), _) => CellInput::Value(v),
                        (None, CellInput::Formula(f)) => CellInput::Formula(Arc::new(translated(
                            f,
                            i64::from(r) - i64::from(sr),
                            i64::from(c) - i64::from(sc),
                        ))),
                        (None, other) => other.clone(),
                    };
                    CellData {
                        value: match &input {
                            CellInput::Value(v) => v.clone(),
                            CellInput::Formula(_) => Value::Empty,
                        },
                        input,
                        style: cell.style,
                    }
                });
                ops.push(Op::Cell {
                    sheet: s.id,
                    row: r,
                    col: c,
                    data,
                });
            }
        }
        ops
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(cells: &[&str]) -> Series {
        let cells: Vec<Cell> = cells
            .iter()
            .map(|t| Cell::literal(Value::text(*t), 0))
            .collect();
        Series::of(
            &cells.iter().map(Some).collect::<Vec<_>>(),
            Dates::No,
            false,
        )
    }

    fn at(s: &Series, i: i64) -> String {
        s.value(i, false).map(|v| v.display()).unwrap_or_default()
    }

    #[test]
    fn names_go_on_in_their_own_case() {
        assert_eq!(at(&texts(&["Mon"]), 1), "Tue");
        assert_eq!(at(&texts(&["Sunday"]), 1), "Monday");
        assert_eq!(at(&texts(&["DEC"]), 2), "FEB");
        assert_eq!(at(&texts(&["march"]), -1), "february");
        assert_eq!(at(&texts(&["Mon", "Wed"]), 2), "Fri");
        assert_eq!(texts(&["Item"]), Series::Copy);
    }

    #[test]
    fn numbered_text() {
        assert_eq!(numbered("Item 9"), Some(("Item ", 9, 0)));
        assert_eq!(numbered("Q007"), Some(("Q", 7, 3)));
        assert_eq!(numbered("abc"), None);
        assert_eq!(at(&texts(&["Item 9"]), 1), "Item 10");
        assert_eq!(at(&texts(&["Item 10"]), -1), "Item 9");
        assert_eq!(at(&texts(&["A007"]), 1), "A008");
        assert_eq!(at(&texts(&["Week 1", "Week 3"]), 2), "Week 5");
        assert_eq!(texts(&["A1", "B7"]), Series::Copy);
    }

    #[test]
    fn month_lengths() {
        assert_eq!(month_len(2026, 2), 28);
        assert_eq!(month_len(2028, 2), 29);
        assert_eq!(month_len(2026, 12), 31);
    }
}
