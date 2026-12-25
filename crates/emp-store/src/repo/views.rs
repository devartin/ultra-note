//! Database views (SPEC §8.3, §10.2 `db_views`, §11.3 `db_view_*`): create (blank or from another view), patch,
//! soft delete, reorder. Filters are validated against the schema (depth ≤ 3, operators by type).

use std::collections::BTreeMap;
use std::sync::Arc;

use emp_crypto::TableTag;
use rusqlite::{Connection, params};
use serde_json::Value;

use crate::codec::{Codec, RecordLoc};
use crate::model::ids::new_id;
use crate::model::validate_title;
use crate::query::cells;
use crate::query::config::HasConfig;
use crate::query::filter;
use crate::query::model::{
    CalendarSettings, Filter, FilterOp, GroupBy, Layout, PropType, Property, View, ViewPatch,
    ViewPayload,
};
use crate::repo::databases::{bump, key_among, live_properties, load_db};
use crate::{Result, Store, StoreError};

/// Maximum views per database.
pub const MAX_VIEWS: usize = 100;

fn view_loc(id: &str, rev: i64) -> RecordLoc {
    RecordLoc::row(TableTag::DbViews, id, u64::try_from(rev).unwrap_or(0))
}

struct ViewRow {
    id: String,
    database_id: String,
    sort_key: String,
    rev: i64,
    payload: ViewPayload,
}

fn load_view_row(conn: &Connection, codec: &Codec, id: &str) -> Result<ViewRow> {
    let raw: Option<(String, String, i64, i64, Vec<u8>)> = rusqlite::OptionalExtension::optional(
        conn.prepare_cached(
            "SELECT database_id, sort_key, rev, enc, payload FROM db_views WHERE id = ?1 AND deleted_at IS NULL",
        )?
        .query_row([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))),
    )?;
    let (database_id, sort_key, rev, enc, payload) = raw.ok_or(StoreError::NotFound("view"))?;
    Ok(ViewRow {
        payload: codec.decode(&view_loc(id, rev), enc, &payload)?,
        id: id.to_owned(),
        database_id,
        sort_key,
        rev,
    })
}

/// Live views of a database in tab order.
pub(crate) fn load_views(conn: &Connection, codec: &Codec, db_id: &str) -> Result<Vec<View>> {
    let mut st = conn.prepare_cached(
        "SELECT id, sort_key, rev, enc, payload FROM db_views WHERE database_id = ?1 AND deleted_at IS NULL ORDER BY sort_key, id",
    )?;
    let rows: Vec<(String, String, i64, i64, Vec<u8>)> = st
        .query_map([db_id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })?
        .collect::<rusqlite::Result<_>>()?;
    rows.into_iter()
        .map(|(id, key, rev, enc, payload)| {
            let p: ViewPayload = codec.decode(&view_loc(&id, rev), enc, &payload)?;
            Ok(p.into_view(&id, &key))
        })
        .collect()
}

/// Loads one live view payload (`NOT_FOUND` if missing or of another database).
pub(crate) fn load_view(
    conn: &Connection,
    codec: &Codec,
    db_id: &str,
    id: &str,
) -> Result<ViewPayload> {
    let r = load_view_row(conn, codec, id)?;
    if r.database_id != db_id {
        return Err(StoreError::NotFound("view"));
    }
    Ok(r.payload)
}

pub(crate) fn insert_view(
    tx: &Connection,
    codec: &Codec,
    db_id: &str,
    id: &str,
    sort_key: &str,
    p: &ViewPayload,
) -> Result<()> {
    let e = codec.encode(&view_loc(id, 1), p)?;
    tx.prepare_cached(
        "INSERT INTO db_views (id, database_id, sort_key, deleted_at, rev, enc, payload) VALUES (?1, ?2, ?3, NULL, 1, ?4, ?5)",
    )?
    .execute(params![id, db_id, sort_key, e.enc, e.payload])?;
    Ok(())
}

fn save_view(tx: &Connection, codec: &Codec, r: &ViewRow, p: &ViewPayload) -> Result<()> {
    let rev = r.rev + 1;
    let e = codec.encode(&view_loc(&r.id, rev), p)?;
    tx.prepare_cached("UPDATE db_views SET rev = ?2, enc = ?3, payload = ?4 WHERE id = ?1")?
        .execute(params![r.id, rev, e.enc, e.payload])?;
    Ok(())
}

/// The payload of an IPC view.
pub(crate) fn view_payload(v: &View) -> ViewPayload {
    ViewPayload {
        v: 1,
        name: v.name.clone(),
        icon: v.icon.clone(),
        layout: v.layout,
        filter: v.filter.clone(),
        sorts: v.sorts.clone(),
        group_by: v.group_by.clone(),
        visible_props: v.visible_props.clone(),
        prop_widths: v.prop_widths.clone(),
        wrap: v.wrap.clone(),
        card: v.card.clone(),
        calendar: v.calendar.clone(),
        chart: v.chart.clone(),
        footer_aggs: v.footer_aggs.clone(),
        collapsed_groups: v.collapsed_groups.clone(),
        open_in: v.open_in,
    }
}

fn remap_filter(f: &mut crate::query::model::Filter, map: &BTreeMap<String, String>) {
    use crate::query::model::Filter;
    match f {
        Filter::And { and: k } | Filter::Or { or: k } => {
            k.iter_mut().for_each(|x| remap_filter(x, map))
        }
        Filter::Cond { prop, .. } => {
            if let Some(n) = map.get(prop) {
                prop.clone_from(n);
            }
        }
    }
}

/// Rewrites property ids in a view (database duplication).
pub(crate) fn remap_props(v: &mut ViewPayload, map: &BTreeMap<String, String>) {
    let m = |id: &String| map.get(id).cloned().unwrap_or_else(|| id.clone());
    v.visible_props = v.visible_props.iter().map(m).collect();
    v.prop_widths = v.prop_widths.iter().map(|(k, x)| (m(k), *x)).collect();
    v.wrap = v.wrap.iter().map(|(k, x)| (m(k), *x)).collect();
    v.footer_aggs = v.footer_aggs.iter().map(|(k, x)| (m(k), *x)).collect();
    for s in &mut v.sorts {
        s.prop = m(&s.prop);
    }
    if let Some(g) = &mut v.group_by {
        g.prop = m(&g.prop);
    }
    if let Some(c) = &mut v.calendar {
        c.date_prop = m(&c.date_prop);
    }
    if let Some(f) = &mut v.filter {
        remap_filter(f, map);
    }
    if let Some(c) = &mut v.chart {
        c.x.prop = m(&c.x.prop);
        for y in &mut c.y {
            y.prop = y.prop.as_ref().map(m);
        }
        if let Some(s) = &mut c.series {
            s.prop = m(&s.prop);
        }
    }
}

fn strip_filter(f: crate::query::model::Filter, prop: &str) -> Option<crate::query::model::Filter> {
    use crate::query::model::Filter;
    match f {
        Filter::And { and } => {
            let k: Vec<Filter> = and
                .into_iter()
                .filter_map(|x| strip_filter(x, prop))
                .collect();
            (!k.is_empty()).then_some(Filter::And { and: k })
        }
        Filter::Or { or } => {
            let k: Vec<Filter> = or
                .into_iter()
                .filter_map(|x| strip_filter(x, prop))
                .collect();
            (!k.is_empty()).then_some(Filter::Or { or: k })
        }
        c @ Filter::Cond { .. } => match &c {
            Filter::Cond { prop: p, .. } if p == prop => None,
            _ => Some(c),
        },
    }
}

/// Shows a property created outside a view (the other side of a two-way relation, a column added by an import) in
/// the database's table views, after the columns already shown.
pub(crate) fn show_in_table_views(
    tx: &Connection,
    codec: &Codec,
    db_id: &str,
    prop: &str,
) -> Result<()> {
    let ids: Vec<String> = load_views(tx, codec, db_id)?
        .into_iter()
        .filter(|v| v.layout == crate::query::model::Layout::Table)
        .map(|v| v.id)
        .collect();
    for id in ids {
        let r = load_view_row(tx, codec, &id)?;
        if r.payload.visible_props.iter().any(|x| x == prop) {
            continue;
        }
        let mut p = r.payload.clone();
        p.visible_props.push(prop.to_owned());
        save_view(tx, codec, &r, &p)?;
    }
    Ok(())
}

/// Removes every reference to a deleted property from the database's views.
pub(crate) fn forget_property(
    tx: &Connection,
    codec: &Codec,
    db_id: &str,
    prop: &str,
) -> Result<()> {
    let ids: Vec<String> = load_views(tx, codec, db_id)?
        .into_iter()
        .map(|v| v.id)
        .collect();
    for id in ids {
        let r = load_view_row(tx, codec, &id)?;
        let mut p = r.payload.clone();
        p.visible_props.retain(|x| x != prop);
        p.prop_widths.remove(prop);
        p.wrap.remove(prop);
        p.footer_aggs.remove(prop);
        p.sorts.retain(|s| s.prop != prop);
        if p.group_by.as_ref().is_some_and(|g| g.prop == prop) {
            p.group_by = None;
        }
        p.filter = p.filter.take().and_then(|f| strip_filter(f, prop));
        if p != r.payload {
            save_view(tx, codec, &r, &p)?;
        }
    }
    Ok(())
}

/// A view filter before and after a column changed type (kept in the conversion's version, so undoing it puts the
/// filter back).
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub(crate) struct FilterChange {
    before: Option<Filter>,
    after: Option<Filter>,
}

/// Rewrites the filters on a column that changes type so that they keep meaning the same rows: a condition on an
/// option becomes one on its name (`Stage is not Lost`), and back. Conditions the new type can't express go. Returns
/// what changed, by view.
pub(crate) fn convert_property_filters(
    tx: &Connection,
    codec: &Codec,
    db_id: &str,
    from: &Property,
    to: &Property,
) -> Result<BTreeMap<String, FilterChange>> {
    rewrite_filters(tx, codec, db_id, |_, f| convert_filter(f, from, to, 0))
}

/// Undoes [`convert_property_filters`]: a filter that is still as the conversion left it gets its old form back, one
/// edited since is converted like any other.
pub(crate) fn restore_property_filters(
    tx: &Connection,
    codec: &Codec,
    db_id: &str,
    from: &Property,
    to: &Property,
    changes: &BTreeMap<String, FilterChange>,
) -> Result<BTreeMap<String, FilterChange>> {
    rewrite_filters(tx, codec, db_id, |view, f| match changes.get(view) {
        Some(c) if c.after == f => c.before.clone(),
        _ => convert_filter(f, from, to, 0),
    })
}

fn rewrite_filters(
    tx: &Connection,
    codec: &Codec,
    db_id: &str,
    next: impl Fn(&str, Option<Filter>) -> Option<Filter>,
) -> Result<BTreeMap<String, FilterChange>> {
    let mut out = BTreeMap::new();
    for v in load_views(tx, codec, db_id)? {
        let after = next(&v.id, v.filter.clone());
        if after == v.filter {
            continue;
        }
        let r = load_view_row(tx, codec, &v.id)?;
        let mut p = r.payload.clone();
        p.filter.clone_from(&after);
        save_view(tx, codec, &r, &p)?;
        out.insert(
            v.id,
            FilterChange {
                before: v.filter,
                after,
            },
        );
    }
    Ok(out)
}

fn convert_filter(
    f: Option<Filter>,
    from: &Property,
    to: &Property,
    depth: usize,
) -> Option<Filter> {
    let group = |kids: Vec<Filter>| -> Vec<Filter> {
        kids.into_iter()
            .filter_map(|k| convert_filter(Some(k), from, to, depth + 1))
            .collect()
    };
    match f? {
        Filter::And { and } => {
            let and = group(and);
            (!and.is_empty()).then_some(Filter::And { and })
        }
        Filter::Or { or } => {
            let or = group(or);
            (!or.is_empty()).then_some(Filter::Or { or })
        }
        Filter::Cond { prop, op, value } if prop == from.id => {
            convert_condition(from, to, op, value, depth)
        }
        other => Some(other),
    }
}

/// One condition on a column of type `from` as a condition on it as `to`.
fn convert_condition(
    from: &Property,
    to: &Property,
    op: FilterOp,
    value: Option<Value>,
    depth: usize,
) -> Option<Filter> {
    use FilterOp as O;
    use filter::Class;
    let (was, now) = (filter::class_of(from.kind), filter::class_of(to.kind));
    let cond = |op: O, value: Option<Value>| {
        filter::ops_for(now)
            .contains(&op)
            .then(|| Filter::cond(&to.id, op, value))
    };
    // A rule still being written, or one about being empty, says the same of any type.
    if filter::incomplete(op, value.as_ref()) || matches!(op, O::Empty | O::NotEmpty) {
        return cond(op, value);
    }
    let choice = |c: Class| matches!(c, Class::Select | Class::Multi);
    if was == now && !choice(was) {
        return cond(op, value);
    }
    // What the condition compares with, as the text a person sees.
    let options = from.select_options();
    let texts: Vec<String> = match (op, &value) {
        (O::Checked, _) => vec!["Yes".into()],
        (O::Unchecked, _) => vec!["No".into()],
        (O::GroupEq, Some(Value::String(g))) => options
            .iter()
            .filter(|o| {
                o.group
                    .and_then(|x| serde_json::to_value(x).ok())
                    .is_some_and(|x| x == *g)
            })
            .map(|o| o.name.clone())
            .collect(),
        (_, Some(v)) => filter::str_list(Some(v))
            .into_iter()
            .chain(v.as_f64().map(cells::fmt_num))
            .chain(v.as_bool().map(|b| if b { "Yes" } else { "No" }.to_owned()))
            .map(|x| match options.iter().find(|o| o.id == x) {
                Some(o) => o.name.clone(),
                None => x,
            })
            .collect(),
        _ => Vec::new(),
    };
    let negative = matches!(op, O::Neq | O::NoneOf | O::NotContains);
    if choice(now) {
        // By name: a condition between choice types finds its options again (they keep their ids).
        if matches!(
            op,
            O::Contains | O::NotContains | O::StartsWith | O::EndsWith
        ) && !choice(was)
        {
            return None;
        }
        let ids: Vec<Value> = texts
            .iter()
            .filter_map(|t| {
                (to.select_options().iter())
                    .find(|o| o.name.trim().eq_ignore_ascii_case(t.trim()))
                    .map(|o| Value::String(o.id.clone()))
            })
            .collect();
        return match (ids.len(), now) {
            (0, _) => None,
            (_, Class::Multi) if op == O::AllOf => cond(op, Some(ids.into())),
            (1, Class::Select) if op != O::AllOf => cond(
                if negative { O::Neq } else { O::Eq },
                ids.into_iter().next(),
            ),
            _ if op == O::AllOf => None,
            _ => cond(
                if negative { O::NoneOf } else { O::AnyOf },
                Some(ids.into()),
            ),
        };
    }
    // Tags read "Red, Blue" as text: a condition on one of them looks inside it.
    let one = match (was, negative) {
        (Class::Multi, false) => O::Contains,
        (Class::Multi, true) => O::NotContains,
        (_, true) => O::Neq,
        (_, false) => O::Eq,
    };
    // `contains`, `before`, `more than`: only between types that share them, with a value the new type reads.
    let one = match op {
        O::Eq
        | O::Neq
        | O::AnyOf
        | O::NoneOf
        | O::AllOf
        | O::GroupEq
        | O::Checked
        | O::Unchecked => one,
        _ if choice(was) => one,
        _ => op,
    };
    let mut conds: Vec<Filter> = Vec::new();
    for t in texts {
        let c = match now {
            Class::Text => cond(one, Some(Value::String(t))),
            Class::Number => cells::parse_number(&t).and_then(|n| cond(one, Some(n.into()))),
            Class::Date => cells::parse_date_text(&t).and_then(|d| cond(one, Some(d.start.into()))),
            Class::Check => match (cells::parse_bool(&t)?, one) {
                (true, O::Eq) | (false, O::Neq) => cond(O::Checked, None),
                (false, O::Eq) | (true, O::Neq) => cond(O::Unchecked, None),
                _ => None,
            },
            _ => None,
        };
        // One alternative lost would let too few rows through (or too many): the whole condition goes.
        conds.push(c?);
    }
    match conds.len() {
        0 => None,
        1 => conds.pop(),
        _ if depth >= filter::MAX_FILTER_DEPTH => None,
        _ if negative || op == O::AllOf => Some(Filter::And { and: conds }),
        _ => Some(Filter::Or { or: conds }),
    }
}

/// What a layout needs to show something, taken from the database's columns: a board groups by a status, select or
/// checkbox, a calendar places rows by a date, a chart counts or adds up something. What the view has already stays.
fn fill_layout(p: &mut ViewPayload, props: &[Property]) {
    let first = |kinds: &[PropType]| {
        kinds
            .iter()
            .find_map(|k| props.iter().find(|x| x.kind == *k && !x.hidden))
            .or_else(|| {
                kinds
                    .iter()
                    .find_map(|k| props.iter().find(|x| x.kind == *k))
            })
    };
    match p.layout {
        Layout::Board => {
            let grouped =
                (p.group_by.as_ref()).is_some_and(|g| props.iter().any(|x| x.id == g.prop));
            if !grouped
                && let Some(x) = first(&[PropType::Status, PropType::Select, PropType::Checkbox])
            {
                p.group_by = Some(GroupBy {
                    prop: x.id.clone(),
                    date_bucket: None,
                    by_status_group: None,
                    hide_empty: None,
                    order: None,
                });
            }
        }
        Layout::Calendar => {
            let dated = p.calendar.as_ref().is_some_and(|c| {
                props
                    .iter()
                    .any(|x| x.id == c.date_prop && filter::class_of(x.kind) == filter::Class::Date)
            });
            if !dated && let Some(x) = first(&[PropType::Date]) {
                p.calendar = Some(CalendarSettings {
                    date_prop: x.id.clone(),
                    show_weekends: p.calendar.as_ref().is_none_or(|c| c.show_weekends),
                });
            }
        }
        _ => {}
    }
}

fn validate_view(p: &ViewPayload, props: &[crate::query::model::Property]) -> Result<()> {
    validate_title(&p.name)?;
    if p.name.trim().is_empty() {
        return Err(StoreError::invalid_field(
            "name",
            "view names cannot be empty",
        ));
    }
    if let Some(f) = &p.filter {
        filter::validate(f, props)?;
    }
    if p.sorts.len() > 20 {
        return Err(StoreError::TooLarge("sorts"));
    }
    let known = |id: &str| {
        props.iter().any(|x| x.id == id) || matches!(id, "$created" | "$updated" | "$manual")
    };
    for s in &p.sorts {
        if !known(&s.prop) {
            return Err(StoreError::invalid_field("sorts", "unknown property"));
        }
    }
    if let Some(g) = &p.group_by {
        let pr = props
            .iter()
            .find(|x| x.id == g.prop)
            .ok_or_else(|| StoreError::invalid_field("groupBy", "unknown property"))?;
        if matches!(pr.kind, PropType::Files | PropType::Secret) {
            return Err(StoreError::invalid_field(
                "groupBy",
                "this property cannot be grouped",
            ));
        }
    }
    if p.prop_widths
        .values()
        .any(|w| !w.is_finite() || *w < 0.0 || *w > 10_000.0)
    {
        return Err(StoreError::invalid_field("propWidths", "invalid width"));
    }
    Ok(())
}

impl Store {
    /// Shows a property in the database's table views (see [`show_in_table_views`]).
    pub(crate) fn db_show_in_table_views(&self, db_id: &str, prop: &str) -> Result<()> {
        let s = self.session()?;
        let (db, prop) = (db_id.to_owned(), prop.to_owned());
        self.write(move |tx| {
            show_in_table_views(tx, &s.codec, &db, &prop)?;
            bump(tx, &db, true, false)
        })?;
        Ok(())
    }

    /// `db_view_create`: a new view (copied from `from_view_id` when given), ready to show rows ([`fill_layout`]).
    pub fn db_view_create(
        &self,
        database_id: &str,
        name: &str,
        layout: Layout,
        from_view_id: Option<&str>,
    ) -> Result<View> {
        let s = self.session()?;
        let sess = Arc::clone(&s);
        let (db, name, from) = (
            database_id.to_owned(),
            name.to_owned(),
            from_view_id.map(str::to_owned),
        );
        let view = self.write(move |tx| {
            let codec = &sess.codec;
            load_db(tx, codec, &db)?;
            let props = live_properties(tx, codec, &db)?;
            let existing = load_views(tx, codec, &db)?;
            if existing.len() >= MAX_VIEWS {
                return Err(StoreError::TooLarge("views"));
            }
            let mut p = match &from {
                Some(f) => {
                    let mut p = load_view(tx, codec, &db, f)?;
                    p.name.clone_from(&name);
                    p.layout = layout;
                    p
                }
                None => {
                    // Tables show every column; lists, cards and calendars stay readable with the title and the
                    // first few properties (the rest are one click away in Properties).
                    let limit = if layout == Layout::Table {
                        usize::MAX
                    } else {
                        4
                    };
                    ViewPayload::new(
                        &name,
                        layout,
                        props
                            .iter()
                            .filter(|p| !p.hidden)
                            .take(limit)
                            .map(|p| p.id.clone())
                            .collect(),
                    )
                }
            };
            fill_layout(&mut p, &props);
            validate_view(&p, &props)?;
            let sibs: Vec<(String, String)> = existing
                .iter()
                .map(|v| (v.id.clone(), v.sort_key.clone()))
                .collect();
            let key = key_among(&sibs, from.as_deref(), None, None)
                .or_else(|_| key_among(&sibs, None, None, None))?;
            let id = new_id();
            insert_view(tx, codec, &db, &id, &key, &p)?;
            bump(tx, &db, true, false)?;
            Ok(p.into_view(&id, &key))
        })?;
        self.db_changed(database_id);
        Ok(view)
    }

    /// `db_view_update`. A view that changes layout gets what the new one needs ([`fill_layout`]).
    pub fn db_view_update(&self, id: &str, patch: ViewPatch) -> Result<View> {
        let s = self.session()?;
        let sess = Arc::clone(&s);
        let id_owned = id.to_owned();
        let (view, db) = self.write(move |tx| {
            let codec = &sess.codec;
            let r = load_view_row(tx, codec, &id_owned)?;
            let mut p = r.payload.clone();
            let (grouped, dated) = (patch.group_by.is_some(), patch.calendar.is_some());
            macro_rules! set {
                ($($f:ident),*) => { $( if let Some(x) = patch.$f { p.$f = x; } )* };
            }
            set!(
                name,
                icon,
                layout,
                filter,
                sorts,
                group_by,
                visible_props,
                prop_widths,
                wrap,
                card,
                calendar,
                chart,
                footer_aggs,
                collapsed_groups,
                open_in
            );
            let props = live_properties(tx, codec, &r.database_id)?;
            if p.layout != r.payload.layout {
                // The patch's own choice wins, `null` included.
                let (group_by, calendar) = (p.group_by.clone(), p.calendar.clone());
                fill_layout(&mut p, &props);
                if grouped {
                    p.group_by = group_by;
                }
                if dated {
                    p.calendar = calendar;
                }
            }
            validate_view(&p, &props)?;
            save_view(tx, codec, &r, &p)?;
            bump(tx, &r.database_id, true, false)?;
            Ok((p.into_view(&r.id, &r.sort_key), r.database_id))
        })?;
        self.db_changed(&db);
        Ok(view)
    }

    /// `db_view_delete` (a database keeps at least one view).
    pub fn db_view_delete(&self, id: &str) -> Result<()> {
        let s = self.session()?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let id_owned = id.to_owned();
        let db = self.write(move |tx| {
            let codec = &sess.codec;
            let r = load_view_row(tx, codec, &id_owned)?;
            if load_views(tx, codec, &r.database_id)?.len() <= 1 {
                return Err(StoreError::invalid("a database needs at least one view"));
            }
            tx.prepare_cached("UPDATE db_views SET deleted_at = ?2 WHERE id = ?1")?
                .execute(params![r.id, now])?;
            bump(tx, &r.database_id, true, false)?;
            Ok(r.database_id)
        })?;
        self.db_changed(&db);
        Ok(())
    }

    /// `db_view_restore`: puts back a view that [`Self::db_view_delete`] took away, at its old place among the tabs
    /// and with its old id, so blocks that show it find it again. Properties deleted meanwhile are left out of it.
    pub fn db_view_restore(&self, id: &str) -> Result<View> {
        let s = self.session()?;
        let sess = Arc::clone(&s);
        let id_owned = id.to_owned();
        let (view, db) = self.write(move |tx| {
            let codec = &sess.codec;
            tx.prepare_cached("UPDATE db_views SET deleted_at = NULL WHERE id = ?1")?
                .execute([&id_owned])?;
            let r = load_view_row(tx, codec, &id_owned)?;
            load_db(tx, codec, &r.database_id)?;
            if load_views(tx, codec, &r.database_id)?.len() > MAX_VIEWS {
                return Err(StoreError::TooLarge("views"));
            }
            let props = live_properties(tx, codec, &r.database_id)?;
            let known = |p: &str| p.starts_with('$') || props.iter().any(|x| x.id == p);
            let mut p = r.payload.clone();
            p.visible_props.retain(|x| known(x));
            p.sorts.retain(|x| known(&x.prop));
            p.group_by = p.group_by.take().filter(|g| known(&g.prop));
            p.filter = p
                .filter
                .take()
                .filter(|f| filter::validate(f, &props).is_ok());
            if p != r.payload {
                save_view(tx, codec, &r, &p)?;
            }
            bump(tx, &r.database_id, true, false)?;
            Ok((p.into_view(&r.id, &r.sort_key), r.database_id))
        })?;
        self.db_changed(&db);
        Ok(view)
    }

    /// `db_view_reorder`.
    pub fn db_view_reorder(
        &self,
        id: &str,
        before_id: Option<&str>,
        after_id: Option<&str>,
    ) -> Result<View> {
        let s = self.session()?;
        let sess = Arc::clone(&s);
        let (id_owned, before, after) = (
            id.to_owned(),
            before_id.map(str::to_owned),
            after_id.map(str::to_owned),
        );
        let (view, db) = self.write(move |tx| {
            let codec = &sess.codec;
            let r = load_view_row(tx, codec, &id_owned)?;
            let sibs: Vec<(String, String)> = load_views(tx, codec, &r.database_id)?
                .into_iter()
                .map(|v| (v.id, v.sort_key))
                .collect();
            let key = key_among(&sibs, after.as_deref(), before.as_deref(), Some(&r.id))?;
            tx.prepare_cached("UPDATE db_views SET sort_key = ?2 WHERE id = ?1")?
                .execute(params![r.id, key])?;
            bump(tx, &r.database_id, true, false)?;
            Ok((r.payload.into_view(&r.id, &key), r.database_id))
        })?;
        self.db_changed(&db);
        Ok(view)
    }
}
