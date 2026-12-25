//! Functions that files from Excel and people from Google Sheets bring along: older statistical names, patterns, lists laid
//! out another way, units and number bases.

use super::stats::{mean, stdev_p, var_p};
use super::{FnSpec, nums};
use crate::eval::{Ev, EvalCtx, R, num, ok};
use crate::fspec;
use crate::limits::MAX_SPILL_CELLS;
use crate::value::{Array, ErrorKind, Value};
use regex::{Regex, RegexBuilder};
use std::cell::RefCell;
use std::collections::HashSet;

/// The table.
pub static SPECS: &[FnSpec] = &[
    fspec!(
        "STDEVP",
        Statistical,
        1,
        255,
        [Range],
        stdev_p,
        "STDEVP(number1, [number2], …)",
        "Population standard deviation (the older name of STDEV.P).",
        "=STDEVP(A1:A10)"
    ),
    fspec!(
        "VARP",
        Statistical,
        1,
        255,
        [Range],
        var_p,
        "VARP(number1, [number2], …)",
        "Population variance (the older name of VAR.P).",
        "=VARP(A1:A10)"
    ),
    fspec!(
        "PERCENTRANK",
        Statistical,
        2,
        3,
        [Range, Value],
        percentrank,
        "PERCENTRANK(array, x, [significance])",
        "Where a value stands among the others, from 0 to 1.",
        "=PERCENTRANK(A1:A10,7)"
    ),
    fspec!(
        "PERCENTRANK.INC",
        Statistical,
        2,
        3,
        [Range, Value],
        percentrank,
        "PERCENTRANK.INC(array, x, [significance])",
        "Where a value stands among the others, from 0 to 1.",
        "=PERCENTRANK.INC(A1:A10,7)"
    ),
    fspec!(
        "FREQUENCY",
        Statistical,
        2,
        2,
        [Range],
        frequency,
        "FREQUENCY(data_array, bins_array)",
        "How many values fall into each bin, and above the last one.",
        "=FREQUENCY(A1:A20,C1:C4)"
    ),
    fspec!(
        "TRIMMEAN",
        Statistical,
        2,
        2,
        [Range, Value],
        trimmean,
        "TRIMMEAN(array, percent)",
        "The mean without the highest and lowest values.",
        "=TRIMMEAN(A1:A20,0.1)"
    ),
    fspec!(
        "HARMEAN",
        Statistical,
        1,
        255,
        [Range],
        harmean,
        "HARMEAN(number1, [number2], …)",
        "Harmonic mean.",
        "=HARMEAN(A1:A10)"
    ),
    fspec!(
        "SKEW",
        Statistical,
        1,
        255,
        [Range],
        skew,
        "SKEW(number1, [number2], …)",
        "How lopsided the values are.",
        "=SKEW(A1:A10)"
    ),
    fspec!(
        "DEVSQ",
        Statistical,
        1,
        255,
        [Range],
        devsq,
        "DEVSQ(number1, [number2], …)",
        "Sum of the squared distances from the mean.",
        "=DEVSQ(A1:A10)"
    ),
    fspec!(
        "AVEDEV",
        Statistical,
        1,
        255,
        [Range],
        avedev,
        "AVEDEV(number1, [number2], …)",
        "Average distance from the mean.",
        "=AVEDEV(A1:A10)"
    ),
    fspec!(
        "COUNTUNIQUE",
        Statistical,
        1,
        255,
        [Range],
        countunique,
        "COUNTUNIQUE(value1, [value2], …)",
        "How many different values there are.",
        "=COUNTUNIQUE(A2:A100)"
    ),
    fspec!(
        "REGEXMATCH",
        Text,
        2,
        2,
        [Value],
        regexmatch,
        "REGEXMATCH(text, regular_expression)",
        "Whether a text matches a pattern.",
        "=REGEXMATCH(A2,\"^INV-[0-9]+$\")"
    ),
    fspec!(
        "REGEXTEST",
        Text,
        2,
        3,
        [Value],
        regexmatch,
        "REGEXTEST(text, pattern, [case_sensitivity])",
        "Whether a text matches a pattern (1 ignores upper and lower case).",
        "=REGEXTEST(A2,\"[0-9]\")"
    ),
    fspec!(
        "REGEXEXTRACT",
        Text,
        2,
        2,
        [Value],
        regexextract,
        "REGEXEXTRACT(text, regular_expression)",
        "The part of a text that matches a pattern (its first group, if it has one).",
        "=REGEXEXTRACT(A2,\"[0-9]+\")"
    ),
    fspec!(
        "REGEXREPLACE",
        Text,
        3,
        3,
        [Value],
        regexreplace,
        "REGEXREPLACE(text, regular_expression, replacement)",
        "Replaces what matches a pattern ($1 is its first group).",
        "=REGEXREPLACE(A2,\"[^0-9]\",\"\")"
    ),
    fspec!(
        "SPLIT",
        Text,
        2,
        4,
        [Value],
        split,
        "SPLIT(text, delimiter, [split_by_each], [remove_empty_text])",
        "Splits a text into cells next to each other.",
        "=SPLIT(\"a,b,c\",\",\")"
    ),
    FnSpec {
        repeat_from: 1,
        ..fspec!(
            "JOIN",
            Text,
            2,
            255,
            [Value, Range],
            join,
            "JOIN(delimiter, value1, [value2], …)",
            "Joins values with a delimiter between them.",
            "=JOIN(\", \",A2:A5)"
        )
    },
    fspec!(
        "ENCODEURL",
        Text,
        1,
        1,
        [Value],
        encodeurl,
        "ENCODEURL(text)",
        "A text written so that it can be part of a web address.",
        "=ENCODEURL(\"a b&c\")"
    ),
    fspec!(
        "TOCOL",
        Dynamic,
        1,
        3,
        [Range, Value],
        tocol,
        "TOCOL(array, [ignore], [scan_by_column])",
        "An array as one column.",
        "=TOCOL(A1:C3)"
    ),
    fspec!(
        "TOROW",
        Dynamic,
        1,
        3,
        [Range, Value],
        torow,
        "TOROW(array, [ignore], [scan_by_column])",
        "An array as one row.",
        "=TOROW(A1:C3)"
    ),
    fspec!(
        "WRAPROWS",
        Dynamic,
        2,
        3,
        [Range, Value],
        wraprows,
        "WRAPROWS(vector, wrap_count, [pad_with])",
        "A list laid out in rows of so many values.",
        "=WRAPROWS(A1:A9,3)"
    ),
    fspec!(
        "WRAPCOLS",
        Dynamic,
        2,
        3,
        [Range, Value],
        wrapcols,
        "WRAPCOLS(vector, wrap_count, [pad_with])",
        "A list laid out in columns of so many values.",
        "=WRAPCOLS(A1:A9,3)"
    ),
    fspec!(
        "EXPAND",
        Dynamic,
        2,
        4,
        [Range, Value],
        expand,
        "EXPAND(array, rows, [columns], [pad_with])",
        "An array made bigger, filled up with a value.",
        "=EXPAND(A1:B2,4,3,0)"
    ),
    fspec!(
        "MMULT",
        Math,
        2,
        2,
        [Range],
        mmult,
        "MMULT(array1, array2)",
        "The matrix product of two arrays.",
        "=MMULT(A1:B2,D1:E2)"
    ),
    fspec!(
        "BASE",
        Math,
        2,
        3,
        [Value],
        base,
        "BASE(number, radix, [min_length])",
        "A number written in another base.",
        "=BASE(255,16)"
    ),
    fspec!(
        "DEC2BIN",
        Math,
        1,
        2,
        [Value],
        dec2bin,
        "DEC2BIN(number, [places])",
        "A number in binary.",
        "=DEC2BIN(9)"
    ),
    fspec!(
        "BIN2DEC",
        Math,
        1,
        1,
        [Value],
        bin2dec,
        "BIN2DEC(number)",
        "A binary number in decimal.",
        "=BIN2DEC(1001)"
    ),
    fspec!(
        "DEC2HEX",
        Math,
        1,
        2,
        [Value],
        dec2hex,
        "DEC2HEX(number, [places])",
        "A number in hexadecimal.",
        "=DEC2HEX(255)"
    ),
    fspec!(
        "HEX2DEC",
        Math,
        1,
        1,
        [Value],
        hex2dec,
        "HEX2DEC(number)",
        "A hexadecimal number in decimal.",
        "=HEX2DEC(\"FF\")"
    ),
    fspec!(
        "ROMAN",
        Math,
        1,
        2,
        [Value],
        roman,
        "ROMAN(number, [form])",
        "A number in Roman numerals.",
        "=ROMAN(2026)"
    ),
    fspec!(
        "CONVERT",
        Math,
        3,
        3,
        [Value],
        convert,
        "CONVERT(number, from_unit, to_unit)",
        "A measure in another unit (m, ft, mi, kg, lbm, l, gal, C, F, hr, …).",
        "=CONVERT(10,\"mi\",\"km\")"
    ),
    fspec!(
        "SHEET",
        Information,
        0,
        1,
        [Range],
        sheet_no,
        "SHEET([value])",
        "The number of a sheet, counted from the left.",
        "=SHEET()"
    ),
    fspec!(
        "FORMULATEXT",
        Information,
        1,
        1,
        [Range],
        formulatext,
        "FORMULATEXT(reference)",
        "The formula of a cell, as text.",
        "=FORMULATEXT(A1)"
    ),
];

fn grid(rows: usize, cols: usize, data: Vec<Value>) -> R {
    if rows.saturating_mul(cols) > MAX_SPILL_CELLS {
        return Err(ErrorKind::Num);
    }
    ok(Value::array(Array::new(rows, cols, data)))
}

/// A whole number of things, at least `min`.
fn whole(x: f64, min: f64) -> Result<usize, ErrorKind> {
    let n = x.trunc();
    if !(min..=1_048_576.0).contains(&n) {
        return Err(ErrorKind::Value);
    }
    Ok(n as usize)
}

// ───────────────────────────────────────────────────────────── statistics

fn some_nums(ctx: &mut EvalCtx, a: &[Ev]) -> Result<Vec<f64>, ErrorKind> {
    let v = nums(ctx, a)?;
    if v.is_empty() {
        return Err(ErrorKind::Num);
    }
    Ok(v)
}

fn percentrank(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let mut v = some_nums(ctx, &a[..1])?;
    let x = ctx.num(&a[1])?;
    let digits = whole(ctx.opt_num(a, 2, 3.0)?, 1.0).map_err(|_| ErrorKind::Num)?;
    v.sort_by(f64::total_cmp);
    let (lo, hi) = (v[0], v[v.len() - 1]);
    if x < lo || x > hi {
        return Err(ErrorKind::NA);
    }
    if v.len() == 1 {
        return num(1.0);
    }
    let below = v.iter().filter(|n| **n < x).count();
    let steps = (v.len() - 1) as f64;
    let rank = if v[below] == x {
        below as f64 / steps
    } else {
        // Between two values: as far along as it lies between them.
        let (p, q) = (v[below - 1], v[below]);
        let from = v.iter().filter(|n| **n < p).count() as f64;
        let to = below as f64;
        (from + (x - p) / (q - p) * (to - from)) / steps
    };
    let ten = 10f64.powi(digits.min(15) as i32);
    num((rank * ten + 1e-9).floor() / ten)
}

fn frequency(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let data = nums(ctx, &a[..1])?;
    let bins = nums(ctx, &a[1..])?;
    let mut order: Vec<usize> = (0..bins.len()).collect();
    order.sort_by(|x, y| bins[*x].total_cmp(&bins[*y]));
    let mut counts = vec![0u64; bins.len() + 1];
    for d in data {
        ctx.tick(1)?;
        // The first bin that holds it; equal bins after the first stay empty, as in Excel.
        let at = order.partition_point(|i| bins[*i] < d);
        counts[order.get(at).copied().unwrap_or(bins.len())] += 1;
    }
    let out: Vec<Value> = counts
        .into_iter()
        .map(|n| Value::number(n as f64))
        .collect();
    grid(out.len(), 1, out)
}

fn trimmean(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let mut v = some_nums(ctx, &a[..1])?;
    let p = ctx.num(&a[1])?;
    if !(0.0..1.0).contains(&p) {
        return Err(ErrorKind::Num);
    }
    v.sort_by(f64::total_cmp);
    let cut = (v.len() as f64 * p / 2.0 + 1e-9).floor() as usize;
    num(mean(&v[cut..v.len() - cut]))
}

fn harmean(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let v = some_nums(ctx, a)?;
    if v.iter().any(|x| *x <= 0.0) {
        return Err(ErrorKind::Num);
    }
    num(v.len() as f64 / v.iter().map(|x| 1.0 / x).sum::<f64>())
}

fn skew(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let v = nums(ctx, a)?;
    let n = v.len() as f64;
    if n < 3.0 {
        return Err(ErrorKind::Div0);
    }
    let m = mean(&v);
    let s = (v.iter().map(|x| (x - m).powi(2)).sum::<f64>() / (n - 1.0)).sqrt();
    if s == 0.0 {
        return Err(ErrorKind::Div0);
    }
    let sum: f64 = v.iter().map(|x| ((x - m) / s).powi(3)).sum();
    num(n / ((n - 1.0) * (n - 2.0)) * sum)
}

fn devsq(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let v = some_nums(ctx, a)?;
    let m = mean(&v);
    num(v.iter().map(|x| (x - m).powi(2)).sum())
}

fn avedev(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let v = some_nums(ctx, a)?;
    let m = mean(&v);
    num(v.iter().map(|x| (x - m).abs()).sum::<f64>() / v.len() as f64)
}

fn countunique(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let mut seen: HashSet<String> = HashSet::new();
    for ev in a {
        ctx.for_each_value(ev, &mut |v, _| {
            match v {
                Value::Empty => {}
                Value::Error(e) => return Err(*e),
                Value::Text(t) if t.is_empty() => {}
                // (Text and number of the same look are two things; upper and lower case are too, as in Sheets.)
                Value::Text(t) => {
                    seen.insert(format!("s{t}"));
                }
                v => {
                    seen.insert(format!("n{}", v.display()));
                }
            }
            Ok(())
        })?;
    }
    num(seen.len() as f64)
}

// ───────────────────────────────────────────────────────────── text

thread_local! {
    /// The pattern used last: a column of formulas asks for the same one again and again.
    static LAST: RefCell<Option<(String, Regex)>> = const { RefCell::new(None) };
}

fn pattern(src: &str, any_case: bool) -> Result<Regex, ErrorKind> {
    let key = format!("{}{src}", u8::from(any_case));
    LAST.with(|l| {
        if let Some((k, r)) = &*l.borrow()
            && *k == key
        {
            return Ok(r.clone());
        }
        let r = RegexBuilder::new(src)
            .case_insensitive(any_case)
            .size_limit(1 << 20)
            .build()
            .map_err(|_| ErrorKind::Value)?;
        *l.borrow_mut() = Some((key, r.clone()));
        Ok(r)
    })
}

fn regexmatch(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let t = ctx.text(&a[0])?;
    let p = ctx.text(&a[1])?;
    let any = ctx.opt_num(a, 2, 0.0)? == 1.0;
    ctx.tick(t.len() as u64 / 16 + 1)?;
    ok(pattern(&p, any)?.is_match(&t))
}

fn regexextract(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let t = ctx.text(&a[0])?;
    let p = ctx.text(&a[1])?;
    ctx.tick(t.len() as u64 / 16 + 1)?;
    let r = pattern(&p, false)?;
    let c = r.captures(&t).ok_or(ErrorKind::NA)?;
    let hit = if c.len() > 1 { c.get(1) } else { c.get(0) };
    ok(Value::text(hit.map_or("", |m| m.as_str())))
}

fn regexreplace(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let t = ctx.text(&a[0])?;
    let p = ctx.text(&a[1])?;
    let by = ctx.text(&a[2])?;
    ctx.tick(t.len() as u64 / 8 + 1)?;
    // `$1a` is the first group and an "a", not a group called "1a".
    let mut to = String::new();
    let mut rest = by.as_str();
    while let Some(i) = rest.find('$') {
        to.push_str(&rest[..i]);
        rest = &rest[i + 1..];
        let n = rest.len() - rest.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        if n == 0 {
            to.push_str("$$");
        } else {
            to.push_str(&format!("${{{}}}", &rest[..n]));
            rest = &rest[n..];
        }
    }
    to.push_str(rest);
    let out = pattern(&p, false)?
        .replace_all(&t, to.as_str())
        .into_owned();
    if out.len() > crate::limits::MAX_TEXT_LEN * 4 {
        return Err(ErrorKind::Value);
    }
    ok(Value::text(out))
}

/// A piece of a split text: numbers are numbers again, as Sheets reads them.
fn piece(s: &str) -> Value {
    match s.trim().parse::<f64>() {
        Ok(n)
            if n.is_finite()
                && s.trim()
                    .starts_with(|c: char| c.is_ascii_digit() || "-.".contains(c)) =>
        {
            Value::number(n)
        }
        _ => Value::text(s),
    }
}

fn split(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let t = ctx.text(&a[0])?;
    let d = ctx.text(&a[1])?;
    let each = ctx.opt_bool(a, 2, true)?;
    let drop_empty = ctx.opt_bool(a, 3, true)?;
    if d.is_empty() || t.is_empty() {
        return Err(ErrorKind::Value);
    }
    let parts: Vec<&str> = if each {
        t.split(|c| d.contains(c)).collect()
    } else {
        t.split(d.as_str()).collect()
    };
    let out: Vec<Value> = parts
        .into_iter()
        .filter(|p| !(drop_empty && p.is_empty()))
        .map(piece)
        .collect();
    if out.is_empty() {
        return Err(ErrorKind::NA);
    }
    grid(1, out.len(), out)
}

fn join(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let d = ctx.text(&a[0])?;
    let mut parts: Vec<String> = Vec::new();
    for ev in &a[1..] {
        // Empty cells keep their place, so that the parts still line up.
        for v in ctx.to_array(ev)?.data() {
            parts.push(v.coerce_text()?);
        }
    }
    let out = parts.join(&d);
    if out.chars().count() > crate::limits::MAX_TEXT_LEN {
        return Err(ErrorKind::Value);
    }
    ok(Value::text(out))
}

fn encodeurl(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let mut out = String::new();
    for b in ctx.text(&a[0])?.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    ok(Value::text(out))
}

// ───────────────────────────────────────────────────────────── arrays

fn list_of(ctx: &mut EvalCtx, a: &[Ev]) -> Result<Vec<Value>, ErrorKind> {
    let arr = ctx.to_array(&a[0])?;
    let ignore = ctx.opt_num(a, 1, 0.0)?;
    let by_col = ctx.opt_bool(a, 2, false)?;
    let keep = |v: &Value| match ignore as i64 {
        1 => !v.is_empty(),
        2 => !matches!(v, Value::Error(_)),
        3 => !v.is_empty() && !matches!(v, Value::Error(_)),
        _ => true,
    };
    let mut out = Vec::with_capacity(arr.len());
    let (outer, inner) = if by_col {
        (arr.cols(), arr.rows())
    } else {
        (arr.rows(), arr.cols())
    };
    for i in 0..outer {
        for j in 0..inner {
            let v = if by_col { arr.get(j, i) } else { arr.get(i, j) };
            if keep(v) {
                out.push(v.clone());
            }
        }
    }
    if out.is_empty() {
        return Err(ErrorKind::Calc);
    }
    Ok(out)
}

fn tocol(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let v = list_of(ctx, a)?;
    grid(v.len(), 1, v)
}

fn torow(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let v = list_of(ctx, a)?;
    grid(1, v.len(), v)
}

fn pad_of(ctx: &mut EvalCtx, a: &[Ev], i: usize) -> Value {
    match a.get(i) {
        None | Some(Ev::Missing) => Value::Error(ErrorKind::NA),
        Some(ev) => ctx.scalar(ev),
    }
}

fn wrap(ctx: &mut EvalCtx, a: &[Ev], rows: bool) -> R {
    let arr = ctx.to_array(&a[0])?;
    if arr.rows() > 1 && arr.cols() > 1 {
        return Err(ErrorKind::Value);
    }
    let n = whole(ctx.num(&a[1])?, 1.0).map_err(|_| ErrorKind::Num)?;
    let pad = pad_of(ctx, a, 2);
    let lines = arr.len().div_ceil(n);
    if lines.saturating_mul(n) > MAX_SPILL_CELLS {
        return Err(ErrorKind::Num);
    }
    let at = |i: usize| arr.data().get(i).cloned().unwrap_or_else(|| pad.clone());
    if rows {
        grid(lines, n, (0..lines * n).map(at).collect())
    } else {
        let data = (0..n)
            .flat_map(|r| (0..lines).map(move |c| c * n + r))
            .map(at)
            .collect();
        grid(n, lines, data)
    }
}

fn wraprows(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    wrap(ctx, a, true)
}

fn wrapcols(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    wrap(ctx, a, false)
}

fn expand(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let arr = ctx.to_array(&a[0])?;
    let rows = whole(ctx.opt_num(a, 1, arr.rows() as f64)?, 1.0)?;
    let cols = whole(ctx.opt_num(a, 2, arr.cols() as f64)?, 1.0)?;
    let pad = pad_of(ctx, a, 3);
    if rows < arr.rows() || cols < arr.cols() {
        return Err(ErrorKind::Value);
    }
    if rows.saturating_mul(cols) > MAX_SPILL_CELLS {
        return Err(ErrorKind::Num);
    }
    let mut out = Vec::with_capacity(rows * cols);
    for r in 0..rows {
        for c in 0..cols {
            out.push(if r < arr.rows() && c < arr.cols() {
                arr.get(r, c).clone()
            } else {
                pad.clone()
            });
        }
    }
    grid(rows, cols, out)
}

fn mmult(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let read = |ctx: &mut EvalCtx, ev: &Ev| -> Result<(usize, usize, Vec<f64>), ErrorKind> {
        let arr = ctx.to_array(ev)?;
        let data = arr
            .data()
            .iter()
            .map(|v| match v {
                Value::Number(n) => Ok(*n),
                Value::Error(e) => Err(*e),
                _ => Err(ErrorKind::Value),
            })
            .collect::<Result<_, _>>()?;
        Ok((arr.rows(), arr.cols(), data))
    };
    let (n, k, x) = read(ctx, &a[0])?;
    let (k2, m, y) = read(ctx, &a[1])?;
    if k != k2 || n.saturating_mul(m) > MAX_SPILL_CELLS {
        return Err(ErrorKind::Value);
    }
    ctx.tick((n as u64).saturating_mul(k as u64).saturating_mul(m as u64))?;
    let mut out = Vec::with_capacity(n * m);
    for r in 0..n {
        for c in 0..m {
            let s: f64 = (0..k).map(|i| x[r * k + i] * y[i * m + c]).sum();
            out.push(Value::number(s));
        }
    }
    grid(n, m, out)
}

// ───────────────────────────────────────────────────────────── numbers

fn digits(mut n: u64, radix: u64) -> String {
    let mut out = Vec::new();
    loop {
        out.push(char::from_digit((n % radix) as u32, radix as u32).unwrap_or('0'));
        n /= radix;
        if n == 0 {
            break;
        }
    }
    out.iter().rev().collect::<String>().to_uppercase()
}

fn base(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let n = ctx.num(&a[0])?.trunc();
    let radix = ctx.num(&a[1])?.trunc();
    let min = ctx.opt_num(a, 2, 0.0)?.trunc();
    if !(0.0..9_007_199_254_740_992.0).contains(&n)
        || !(2.0..=36.0).contains(&radix)
        || !(0.0..=255.0).contains(&min)
    {
        return Err(ErrorKind::Num);
    }
    ok(Value::text(format!(
        "{:0>1$}",
        digits(n as u64, radix as u64),
        min as usize
    )))
}

/// `DEC2…`: ten digits at most, negative numbers as two's complement in ten digits.
fn from_dec(ctx: &mut EvalCtx, a: &[Ev], radix: u64) -> R {
    let n = ctx.num(&a[0])?.trunc();
    let places = ctx.opt_num(a, 1, 0.0)?.trunc();
    let all = (radix as f64).powi(10);
    if n < -all / 2.0 || n >= all / 2.0 || !(0.0..=10.0).contains(&places) {
        return Err(ErrorKind::Num);
    }
    if n < 0.0 {
        return ok(Value::text(digits((all + n) as u64, radix)));
    }
    let t = digits(n as u64, radix);
    if places > 0.0 && t.len() > places as usize {
        return Err(ErrorKind::Num);
    }
    ok(Value::text(format!("{t:0>0$}", places as usize)))
}

fn to_dec(ctx: &mut EvalCtx, a: &[Ev], radix: u32) -> R {
    let t = ctx.text(&a[0])?;
    let t = t.trim();
    if t.len() > 10 {
        return Err(ErrorKind::Num);
    }
    if t.is_empty() {
        return num(0.0);
    }
    let n = i64::from_str_radix(t, radix).map_err(|_| ErrorKind::Num)?;
    let all = i64::from(radix).pow(10);
    if n < 0 {
        return Err(ErrorKind::Num);
    }
    num(if n >= all / 2 { n - all } else { n } as f64)
}

fn dec2bin(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    from_dec(ctx, a, 2)
}
fn dec2hex(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    from_dec(ctx, a, 16)
}
fn bin2dec(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    to_dec(ctx, a, 2)
}
fn hex2dec(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    to_dec(ctx, a, 16)
}

fn roman(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let n = ctx.num(&a[0])?.trunc();
    if !(0.0..=3999.0).contains(&n) {
        return Err(ErrorKind::Value);
    }
    let mut n = n as u32;
    let mut out = String::new();
    for (v, s) in [
        (1000, "M"),
        (900, "CM"),
        (500, "D"),
        (400, "CD"),
        (100, "C"),
        (90, "XC"),
        (50, "L"),
        (40, "XL"),
        (10, "X"),
        (9, "IX"),
        (5, "V"),
        (4, "IV"),
        (1, "I"),
    ] {
        while n >= v {
            out.push_str(s);
            n -= v;
        }
    }
    ok(Value::text(out))
}

/// Unit, what it measures, how many of the base unit it is. Written as Excel writes them, with a few that people type.
const UNITS: &[(&str, u8, f64)] = &[
    ("m", 0, 1.0),
    ("km", 0, 1000.0),
    ("cm", 0, 0.01),
    ("mm", 0, 0.001),
    ("um", 0, 1e-06),
    ("nm", 0, 1e-09),
    ("in", 0, 0.0254),
    ("ft", 0, 0.3048),
    ("yd", 0, 0.9144),
    ("mi", 0, 1609.344),
    ("Nmi", 0, 1852.0),
    ("ly", 0, 9460730472580800.0),
    ("g", 1, 1.0),
    ("kg", 1, 1000.0),
    ("mg", 1, 0.001),
    ("lbm", 1, 453.59237),
    ("ozm", 1, 28.349523125),
    ("stone", 1, 6350.29318),
    ("ton", 1, 907184.74),
    ("t", 1, 1000000.0),
    ("l", 2, 1.0),
    ("L", 2, 1.0),
    ("lt", 2, 1.0),
    ("ml", 2, 0.001),
    ("cl", 2, 0.01),
    ("dl", 2, 0.1),
    ("gal", 2, 3.785411784),
    ("uk_gal", 2, 4.54609),
    ("qt", 2, 0.946352946),
    ("pt", 2, 0.473176473),
    ("cup", 2, 0.2365882365),
    ("oz", 2, 0.0295735295625),
    ("tbs", 2, 0.01478676478125),
    ("tsp", 2, 0.00492892159375),
    ("m3", 2, 1000.0),
    ("ft3", 2, 28.316846592),
    ("sec", 3, 1.0),
    ("s", 3, 1.0),
    ("ms", 3, 0.001),
    ("mn", 3, 60.0),
    ("min", 3, 60.0),
    ("hr", 3, 3600.0),
    ("day", 3, 86400.0),
    ("d", 3, 86400.0),
    ("yr", 3, 31557600.0),
    ("m2", 4, 1.0),
    ("km2", 4, 1000000.0),
    ("cm2", 4, 0.0001),
    ("ha", 4, 10000.0),
    ("ar", 4, 100.0),
    ("uk_acre", 4, 4046.8564224),
    ("us_acre", 4, 4046.872609874252),
    ("ft2", 4, 0.09290304),
    ("in2", 4, 0.00064516),
    ("yd2", 4, 0.83612736),
    ("mi2", 4, 2589988.110336),
    ("J", 5, 1.0),
    ("kJ", 5, 1000.0),
    ("cal", 5, 4.1868),
    ("kcal", 5, 4186.8),
    ("Wh", 5, 3600.0),
    ("kWh", 5, 3600000.0),
    ("BTU", 5, 1055.05585262),
    ("W", 6, 1.0),
    ("kW", 6, 1000.0),
    ("MW", 6, 1000000.0),
    ("HP", 6, 745.6998715822702),
    ("m/s", 7, 1.0),
    ("m/hr", 7, 0.0002777777777777778),
    ("km/h", 7, 0.2777777777777778),
    ("km/hr", 7, 0.2777777777777778),
    ("mph", 7, 0.44704),
    ("kn", 7, 0.5144444444444445),
    ("Pa", 8, 1.0),
    ("hPa", 8, 100.0),
    ("kPa", 8, 1000.0),
    ("bar", 8, 100000.0),
    ("atm", 8, 101325.0),
    ("mmHg", 8, 133.322),
    ("psi", 8, 6894.757293168361),
    ("bit", 9, 1.0),
    ("byte", 9, 8.0),
    ("kB", 9, 8000.0),
    ("MB", 9, 8000000.0),
    ("GB", 9, 8000000000.0),
    ("TB", 9, 8000000000000.0),
    ("kibyte", 9, 8192.0),
    ("Mibyte", 9, 8388608.0),
    ("Gibyte", 9, 8589934592.0),
];

fn convert(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let n = ctx.num(&a[0])?;
    let (from, to) = (ctx.text(&a[1])?, ctx.text(&a[2])?);
    let (from, to) = (from.trim(), to.trim());
    let degree = |u: &str| match u {
        "C" | "cel" => Some('C'),
        "F" | "fah" => Some('F'),
        "K" | "kel" => Some('K'),
        _ => None,
    };
    if let (Some(f), Some(t)) = (degree(from), degree(to)) {
        let c = match f {
            'F' => (n - 32.0) * 5.0 / 9.0,
            'K' => n - 273.15,
            _ => n,
        };
        // (25 °C is 298.15 K, not 298.15 and a trace.)
        let out = match t {
            'F' => c * 9.0 / 5.0 + 32.0,
            'K' => c + 273.15,
            _ => c,
        };
        return num((out * 1e10).round() / 1e10);
    }
    let find = |u: &str| UNITS.iter().find(|x| x.0 == u);
    match (find(from), find(to)) {
        (Some(f), Some(t)) if f.1 == t.1 => num(n * f.2 / t.2),
        _ => Err(ErrorKind::NA),
    }
}

// ───────────────────────────────────────────────────────────── information

fn sheet_no(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    let id = match a.first() {
        None | Some(Ev::Missing) => ctx.sheet,
        Some(Ev::R(r)) => r.sheet,
        Some(ev) => {
            let name = ctx.text(ev)?;
            ctx.grid.sheet_by_name(&name).ok_or(ErrorKind::NA)?
        }
    };
    num(ctx.grid.sheet_position(id).ok_or(ErrorKind::NA)? as f64 + 1.0)
}

fn formulatext(ctx: &mut EvalCtx, a: &[Ev]) -> R {
    match &a[0] {
        Ev::R(r) => match ctx.grid.formula_at(r.sheet, r.r0, r.c0) {
            Some(t) => ok(Value::text(t)),
            None => Err(ErrorKind::NA),
        },
        Ev::V(Value::Error(e)) => Err(*e),
        _ => Err(ErrorKind::Value),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_unit_is_there_once() {
        let names: HashSet<&str> = UNITS.iter().map(|u| u.0).collect();
        assert_eq!(names.len(), UNITS.len());
    }
}
