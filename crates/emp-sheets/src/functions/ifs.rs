//! `SUMIFS`, `COUNTIFS` and `AVERAGEIFS` with lists of conditions (`=SUMIFS(C2:C9,A2:A9,F2#,B2:B9,G1#)`): the rows that meet
//! a condition are worked out once for each condition, not once for each cell of the result. On a table of 100,000 rows a
//! summary of 5 by 12 is 29 passes over the table instead of 240.

use crate::criteria::Criterion;
use crate::eval::{Ev, EvalCtx, R};
use crate::functions::math::aligned_values;
use crate::value::{Array, ErrorKind, Value};
use std::rc::Rc;
use std::sync::Arc;

/// Most words of row marks kept at a time (128 MB); above it the plain way is used.
const MAX_WORDS: usize = 16 * 1024 * 1024;

/// One bit for each row of the ranges.
type Marks = Rc<Vec<u64>>;

struct Pair {
    /// Index of its range among the ranges that were read.
    range: usize,
    /// One condition, or a list of them.
    one: Value,
    list: Option<Arc<Array>>,
    /// For each column of the list: the row of the list its marks are for, and the marks.
    marks: Vec<Option<(usize, Marks)>>,
}

/// The result of a lifted `…IFS`, or `None` when it is another function or too big for this way.
pub(crate) fn lifted(
    ctx: &mut EvalCtx,
    name: &str,
    evs: &[Ev],
    lists: &[(usize, Arc<Array>)],
    rows: usize,
    cols: usize,
) -> Option<R> {
    let first = match name {
        "SUMIFS" | "AVERAGEIFS" => 1,
        "COUNTIFS" => 0,
        _ => return None,
    };
    let conditions = evs.get(first..)?;
    if conditions.is_empty() || !conditions.len().is_multiple_of(2) {
        return None;
    }
    // Only the conditions are lists, and each fits the result.
    let fits =
        |a: &Array| (a.rows() == 1 || a.rows() == rows) && (a.cols() == 1 || a.cols() == cols);
    if !lists
        .iter()
        .all(|(i, a)| *i > first && (*i - first) % 2 == 1 && fits(a))
    {
        return None;
    }
    match run(ctx, name, evs, lists, (rows, cols), first) {
        Ok(Some(ev)) => Some(Ok(ev)),
        Ok(None) => None,
        Err(e) => Some(Err(e)),
    }
}

fn run(
    ctx: &mut EvalCtx,
    name: &str,
    evs: &[Ev],
    lists: &[(usize, Arc<Array>)],
    (rows, cols): (usize, usize),
    first: usize,
) -> Result<Option<Ev>, ErrorKind> {
    let d1904 = ctx.date1904();
    let mut ranges: Vec<(Option<crate::eval::Area>, Array)> = Vec::new();
    let mut pairs: Vec<Pair> = Vec::new();
    for (n, ch) in evs[first..].chunks(2).enumerate() {
        let at = first + n * 2 + 1;
        let area = match &ch[0] {
            Ev::R(a) => Some(*a),
            _ => None,
        };
        let range = match ranges.iter().position(|r| area.is_some() && r.0 == area) {
            Some(i) => i,
            None => {
                let arr = ctx.to_array(&ch[0])?;
                ranges.push((area, arr));
                ranges.len() - 1
            }
        };
        let list = lists.iter().find(|l| l.0 == at).map(|l| l.1.clone());
        let wide = list.as_ref().map_or(1, |l| l.cols());
        pairs.push(Pair {
            range,
            one: ctx.scalar(&ch[1]),
            list,
            marks: vec![None; wide],
        });
    }
    let (h, w) = (ranges[0].1.rows(), ranges[0].1.cols());
    // Ranges of different sizes: every cell of the result says so.
    if ranges.iter().any(|r| r.1.rows() != h || r.1.cols() != w) {
        let e = Value::Error(ErrorKind::Value);
        return Ok(Some(Ev::V(Value::array(Array::filled(rows, cols, e)))));
    }
    let len = h * w;
    let words = len.div_ceil(64);
    let kept: usize = pairs.iter().map(|p| p.marks.len()).sum();
    if kept.saturating_mul(words) > MAX_WORDS {
        return Ok(None);
    }
    // The numbers that are added up; an error among the rows that count is the result.
    let mut numbers: Vec<f64> = Vec::new();
    let mut is_number = vec![0u64; words];
    let mut errors: Vec<(usize, ErrorKind)> = Vec::new();
    if first == 1 {
        numbers = vec![0.0; len];
        for (i, v) in aligned_values(ctx, &evs[0], h, w)?.iter().enumerate() {
            match v {
                Value::Number(n) => {
                    numbers[i] = *n;
                    is_number[i / 64] |= 1 << (i % 64);
                }
                Value::Error(e) => errors.push((i, *e)),
                _ => {}
            }
        }
    }
    let mut data = Vec::with_capacity(rows * cols);
    let mut meet = vec![0u64; words];
    for r in 0..rows {
        for c in 0..cols {
            for (n, p) in pairs.iter_mut().enumerate() {
                let (lr, lc) = p.list.as_ref().map_or((0, 0), |l| {
                    (
                        if l.rows() == 1 { 0 } else { r },
                        if l.cols() == 1 { 0 } else { c },
                    )
                });
                let marks = match &p.marks[lc] {
                    Some((at, m)) if *at == lr => Rc::clone(m),
                    _ => {
                        let crit = p.list.as_ref().map_or(&p.one, |l| l.get(lr, lc));
                        let crit = Criterion::new(crit, d1904);
                        ctx.tick(len as u64)?;
                        let mut m = vec![0u64; words];
                        for (i, v) in ranges[p.range].1.data().iter().enumerate() {
                            if crit.matches(v) {
                                m[i / 64] |= 1 << (i % 64);
                            }
                        }
                        let m = Rc::new(m);
                        p.marks[lc] = Some((lr, Rc::clone(&m)));
                        m
                    }
                };
                if n == 0 {
                    meet.copy_from_slice(&marks);
                } else {
                    for (a, b) in meet.iter_mut().zip(marks.iter()) {
                        *a &= b;
                    }
                }
            }
            ctx.tick(words as u64)?;
            data.push(if first == 0 {
                Value::number(f64::from(meet.iter().map(|w| w.count_ones()).sum::<u32>()))
            } else if let Some((_, e)) = errors
                .iter()
                .find(|(i, _)| meet[i / 64] >> (i % 64) & 1 == 1)
            {
                Value::Error(*e)
            } else {
                let (mut sum, mut n) = (0.0, 0u32);
                for (i, (a, b)) in meet.iter().zip(&is_number).enumerate() {
                    let mut bits = a & b;
                    n += bits.count_ones();
                    while bits != 0 {
                        sum += numbers[i * 64 + bits.trailing_zeros() as usize];
                        bits &= bits - 1;
                    }
                }
                ctx.tick(u64::from(n))?;
                match (name, n) {
                    ("AVERAGEIFS", 0) => Value::Error(ErrorKind::Div0),
                    ("AVERAGEIFS", n) => Value::number(sum / f64::from(n)),
                    _ => Value::number(sum),
                }
            });
        }
    }
    Ok(Some(Ev::V(Value::array(Array::new(rows, cols, data)))))
}
