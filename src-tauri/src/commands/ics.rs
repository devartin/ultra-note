//! ICS commands and the local-calendar store (SPEC §11.3 `ics_export`, `import_ics`, §17.3).
//!
//! * **Local calendars.** `import_ics({ target: 'calendar' })` keeps a calendar file as a read-only calendar. Its
//!   events are stored, normalised, in the encrypted kv store (`ns = cal.ics`, chunked below the 1 MiB value cap)
//!   and expanded on demand by `calendar_events` (source `ics`), so recurring series work for any range offline.
//! * **Database import.** `import_ics({ target: { databaseId } })` appends one row per event (non-recurring events and
//!   the first instance of a series) and records an app-level undo log for `import_undo`.
//! * **Export.** `ics_export` writes the dated rows of a database (or individual rows) as RFC 5545.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, NaiveDate, NaiveDateTime, Utc};
use emp_integrations::ics::{
    ExportCalendar, IcsCalendar, IcsDateTime, IcsEvent, IcsLimits, Occurrence, expand_event,
    generate_ics, resolve_tzid,
};
use emp_store::dbmodel::{CellValue, DateValue, DbSchema, PropType, RowDto, rich, rich_plain};
use emp_store::model::SearchHitKind;
use emp_store::search::{EventDoc, SearchDoc};
use emp_store::{Store, chrono_tz};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

use crate::error::{ApiError, ApiResult};
use crate::state::{AppState, blocking};
use crate::validate;

/// kv namespace of local calendars.
pub const CAL_NS: &str = "cal.ics";
/// kv key of the calendar index.
pub const INDEX_KEY: &str = "index";
/// kv namespace of app-level import undo logs (rows appended by app-side importers).
pub const UNDO_NS: &str = "app.import-undo";
/// Serialised bytes per stored chunk (below the 1 MiB kv value cap).
pub const CHUNK_BYTES: usize = 768 * 1024;
/// Maximum local calendars.
pub const MAX_CALENDARS: usize = 64;
/// Maximum events exported or imported in one call.
pub const MAX_EVENTS: usize = 50_000;

// ───────────────────────────────────────────────────────────────────────────── stored forms

/// A serialisable [`IcsDateTime`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredDt {
    /// `d` date, `u` UTC, `z` zoned, `f` floating.
    pub k: char,
    /// `YYYY-MM-DD`, RFC 3339 (UTC) or `YYYY-MM-DDTHH:MM:SS` (zoned / floating wall time).
    pub v: String,
    /// TZID of zoned values.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tz: Option<String>,
}

const WALL: &str = "%Y-%m-%dT%H:%M:%S";

impl StoredDt {
    /// From a parsed value.
    #[must_use]
    pub fn from_ics(d: &IcsDateTime) -> Self {
        match d {
            IcsDateTime::Date(x) => Self {
                k: 'd',
                v: x.format("%Y-%m-%d").to_string(),
                tz: None,
            },
            IcsDateTime::Utc(x) => Self {
                k: 'u',
                v: x.to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
                tz: None,
            },
            IcsDateTime::Zoned { local, tzid, .. } => Self {
                k: 'z',
                v: local.format(WALL).to_string(),
                tz: Some(tzid.clone()),
            },
            IcsDateTime::Floating(x) => Self {
                k: 'f',
                v: x.format(WALL).to_string(),
                tz: None,
            },
        }
    }

    /// Back to an [`IcsDateTime`] (`None` for corrupt values).
    #[must_use]
    pub fn to_ics(&self) -> Option<IcsDateTime> {
        Some(match self.k {
            'd' => IcsDateTime::Date(NaiveDate::parse_from_str(&self.v, "%Y-%m-%d").ok()?),
            'u' => IcsDateTime::Utc(
                DateTime::parse_from_rfc3339(&self.v)
                    .ok()?
                    .with_timezone(&Utc),
            ),
            'z' => {
                let tzid = self.tz.clone()?;
                IcsDateTime::Zoned {
                    local: NaiveDateTime::parse_from_str(&self.v, WALL).ok()?,
                    zone: resolve_tzid(&tzid),
                    tzid,
                }
            }
            'f' => IcsDateTime::Floating(NaiveDateTime::parse_from_str(&self.v, WALL).ok()?),
            _ => return None,
        })
    }
}

/// A normalised stored event.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredEvent {
    uid: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    start: StoredDt,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    end: Option<StoredDt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    duration_secs: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rrule: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    rdates: Vec<StoredDt>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    exdates: Vec<StoredDt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    recurrence_id: Option<StoredDt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    location: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    description: Option<String>,
}

impl StoredEvent {
    /// From a parsed event (`None` without `DTSTART` or when cancelled).
    #[must_use]
    pub fn from_ics(e: &IcsEvent) -> Option<Self> {
        if e.status
            .as_deref()
            .is_some_and(|s| s.eq_ignore_ascii_case("CANCELLED"))
        {
            return None;
        }
        Some(Self {
            uid: e.uid.clone(),
            title: e.summary.clone(),
            start: StoredDt::from_ics(e.start.as_ref()?),
            end: e.end.as_ref().map(StoredDt::from_ics),
            duration_secs: e.duration.map(|d| d.num_seconds()),
            rrule: e.rrule.clone(),
            rdates: e.rdates.iter().map(StoredDt::from_ics).collect(),
            exdates: e.exdates.iter().map(StoredDt::from_ics).collect(),
            recurrence_id: e.recurrence_id.as_ref().map(StoredDt::from_ics),
            location: e.location.clone(),
            description: e.description.clone(),
        })
    }

    /// Back to an [`IcsEvent`].
    #[must_use]
    pub fn to_ics(&self) -> Option<IcsEvent> {
        Some(IcsEvent {
            uid: self.uid.clone(),
            summary: self.title.clone(),
            description: self.description.clone(),
            location: self.location.clone(),
            start: Some(self.start.to_ics()?),
            end: self.end.as_ref().and_then(StoredDt::to_ics),
            duration: self.duration_secs.map(chrono::Duration::seconds),
            rrule: self.rrule.clone(),
            rdates: self.rdates.iter().filter_map(StoredDt::to_ics).collect(),
            exdates: self.exdates.iter().filter_map(StoredDt::to_ics).collect(),
            recurrence_id: self.recurrence_id.as_ref().and_then(StoredDt::to_ics),
            ..IcsEvent::default()
        })
    }
}

/// One local calendar of the index.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCalendar {
    /// Id.
    pub id: String,
    /// Name.
    pub name: String,
    /// Block colour.
    pub color: String,
    /// Default zone (`X-WR-TIMEZONE`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_tz: Option<String>,
    /// Stored chunks.
    pub chunks: usize,
    /// Event count.
    pub events: usize,
    /// Imported at.
    pub imported_at: i64,
}

const COLORS: &[&str] = &[
    "blue", "green", "purple", "orange", "pink", "yellow", "red", "brown", "gray",
];

/// The local calendar index.
pub fn calendars(store: &Store) -> ApiResult<Vec<LocalCalendar>> {
    Ok(store
        .kv_get_any(CAL_NS, INDEX_KEY)?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

fn chunk_key(id: &str, n: usize) -> String {
    format!("events:{id}:{n}")
}

/// Splits serialised events into chunks of at most [`CHUNK_BYTES`].
pub fn chunk_events(events: &[StoredEvent]) -> ApiResult<Vec<Value>> {
    let mut chunks = Vec::new();
    let mut cur: Vec<Value> = Vec::new();
    let mut size = 0usize;
    for e in events {
        let v = serde_json::to_value(e).map_err(|_| ApiError::internal("event json"))?;
        let n = v.to_string().len();
        if n > CHUNK_BYTES {
            continue;
        }
        if size + n > CHUNK_BYTES && !cur.is_empty() {
            chunks.push(Value::Array(std::mem::take(&mut cur)));
            size = 0;
        }
        size += n + 1;
        cur.push(v);
    }
    if !cur.is_empty() {
        chunks.push(Value::Array(cur));
    }
    Ok(chunks)
}

/// Stores `cal` as a local calendar named after `file_name`; returns the number of events kept.
pub fn store_local_calendar(store: &Store, file_name: &str, cal: &IcsCalendar) -> ApiResult<usize> {
    let events: Vec<StoredEvent> = cal
        .events
        .iter()
        .filter_map(StoredEvent::from_ics)
        .take(MAX_EVENTS)
        .collect();
    let mut index = calendars(store)?;
    if index.len() >= MAX_CALENDARS {
        return Err(ApiError::invalid(
            "target",
            format!("At most {MAX_CALENDARS} calendar files can be imported"),
        ));
    }
    let id = emp_store::model::ids::new_id();
    let chunks = chunk_events(&events)?;
    for (i, c) in chunks.iter().enumerate() {
        store.kv_set_any(CAL_NS, &chunk_key(&id, i), c.clone(), None)?;
    }
    let stem = file_name
        .rsplit_once('.')
        .map_or(file_name, |(s, _)| s)
        .trim();
    let name = cal
        .name
        .clone()
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| {
            if stem.is_empty() {
                "Calendar".into()
            } else {
                stem.to_owned()
            }
        });
    index.push(LocalCalendar {
        id,
        name: name.chars().take(validate::MAX_TITLE).collect(),
        color: COLORS[index.len() % COLORS.len()].into(),
        default_tz: cal.default_tz.clone(),
        chunks: chunks.len(),
        events: events.len(),
        imported_at: store.now(),
    });
    store.kv_set_any(CAL_NS, INDEX_KEY, json!(index), None)?;
    super::search::reindex_calendar_events(store);
    Ok(events.len())
}

/// Renames a local calendar.
pub fn rename_local_calendar(store: &Store, id: &str, name: &str) -> ApiResult<bool> {
    let mut index = calendars(store)?;
    let Some(c) = index.iter_mut().find(|c| c.id == id) else {
        return Ok(false);
    };
    c.name = name.trim().chars().take(validate::MAX_TITLE).collect();
    store.kv_set_any(CAL_NS, INDEX_KEY, json!(index), None)?;
    super::search::reindex_calendar_events(store);
    Ok(true)
}

/// Removes a local calendar.
pub fn remove_local_calendar(store: &Store, id: &str) -> ApiResult<bool> {
    let mut index = calendars(store)?;
    let Some(pos) = index.iter().position(|c| c.id == id) else {
        return Ok(false);
    };
    let c = index.remove(pos);
    // Reminders on its events go with it (unless another imported calendar holds the same event).
    let mut uids: BTreeSet<String> = load_events(store, &c)
        .unwrap_or_default()
        .into_iter()
        .map(|e| e.uid)
        .collect();
    for other in &index {
        for e in load_events(store, other).unwrap_or_default() {
            uids.remove(&e.uid);
        }
    }
    for i in 0..c.chunks {
        store.kv_delete(CAL_NS, &chunk_key(&c.id, i))?;
    }
    store.kv_set_any(CAL_NS, INDEX_KEY, json!(index), None)?;
    super::search::reindex_calendar_events(store);
    if let Err(e) = store.reminders_delete_for_events(&uids) {
        tracing::warn!(
            code = e.code(),
            "reminders of a removed calendar were not deleted"
        );
    }
    Ok(true)
}

pub(super) fn load_events(store: &Store, c: &LocalCalendar) -> ApiResult<Vec<StoredEvent>> {
    let mut out = Vec::new();
    for i in 0..c.chunks {
        if let Some(Value::Array(items)) = store.kv_get_any(CAL_NS, &chunk_key(&c.id, i))? {
            out.extend(
                items
                    .into_iter()
                    .filter_map(|v| serde_json::from_value::<StoredEvent>(v).ok()),
            );
        }
    }
    Ok(out)
}

/// The IPC `CalendarEvent` (SPEC §11.3).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEventDto {
    /// Id.
    pub id: String,
    /// `google` | `ics` | `db`.
    pub source: String,
    /// Calendar id.
    pub calendar_id: String,
    /// Title.
    pub title: String,
    /// Start (`YYYY-MM-DD` or RFC 3339).
    pub start: String,
    /// End.
    pub end: String,
    /// All-day.
    pub all_day: bool,
    /// Zone.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tz: Option<String>,
    /// Location.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    /// Description.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Colour.
    pub color: String,
    /// Part of a series.
    pub recurring: bool,
    /// A repeating event of the person's own: `{ rrule, start }`, its rule and its first time.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub series: Option<Value>,
    /// A finished task (only when asked for).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub done: bool,
    /// What a bill costs (`Money`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub amount: Option<Value>,
    /// App route (rows).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<Value>,
}

/// The inclusive last day of an all-day event. iCalendar and Google end all-day events on the day after
/// (`DTEND;VALUE=DATE:20261201` for a Nov 30 event); `CalendarEvent.end` is the last day it covers, like
/// database date ranges.
#[must_use]
pub fn inclusive_all_day_end(start: &str, end: &str) -> String {
    let day = |s: &str| {
        s.get(..10)
            .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
    };
    match (day(start), day(end)) {
        (Some(s), Some(e)) if e > s => (e - chrono::Duration::days(1))
            .format("%Y-%m-%d")
            .to_string(),
        (Some(s), _) => s.format("%Y-%m-%d").to_string(),
        _ => start.to_owned(),
    }
}

/// The zone that times without one are in: the file's own (`X-WR-TIMEZONE`), else the person's (Settings). 9:00
/// without a zone means nine o'clock where they are, never nine in UTC (many school and club files are written so).
pub(super) fn zone_of(store: &Store, default_tz: Option<&str>) -> Option<chrono_tz::Tz> {
    default_tz
        .and_then(|t| t.parse().ok())
        .or_else(|| store.vault_settings().ok()?.timezone.parse().ok())
}

/// Events of every local calendar in `range`.
pub fn local_events(
    store: &Store,
    range: &super::google::EventRange,
    limit: usize,
) -> ApiResult<Vec<CalendarEventDto>> {
    let limits = IcsLimits::default();
    // Expansion works in UTC, where a day starts and ends elsewhere: a day more on each side, then the exact range.
    let day = chrono::Duration::days(1);
    let (from, to) = (range.start - day, range.end + day);
    let mut out = Vec::new();
    for c in calendars(store)? {
        let zone = zone_of(store, c.default_tz.as_deref());
        let stored = load_events(store, &c)?;
        // Overrides (RECURRENCE-ID) replace their instance of the series.
        let overrides: Vec<(String, DateTime<Utc>)> = stored
            .iter()
            .filter_map(|e| {
                Some((
                    e.uid.clone(),
                    e.recurrence_id.as_ref()?.to_ics()?.to_utc(zone),
                ))
            })
            .collect();
        for se in &stored {
            let Some(ev) = se.to_ics() else { continue };
            let exp = expand_event(&ev, from, to, &limits);
            for o in exp.occurrences {
                if ev.recurrence_id.is_none()
                    && ev.is_recurring()
                    && overrides
                        .iter()
                        .any(|(u, t)| u == &ev.uid && *t == o.start.to_utc(zone))
                {
                    continue;
                }
                let d = o.to_dto(&ev, &c.id, &c.color, zone);
                let end = if d.all_day {
                    inclusive_all_day_end(&d.start, &d.end)
                } else {
                    d.end
                };
                if !range.covers(&d.start, &end, d.all_day) {
                    continue;
                }
                out.push(CalendarEventDto {
                    id: d.id,
                    source: d.source,
                    calendar_id: d.calendar_id,
                    title: d.title,
                    start: d.start,
                    end,
                    all_day: d.all_day,
                    tz: d.tz,
                    location: d.location,
                    description: d.description,
                    color: d.color,
                    recurring: d.recurring,
                    done: false,
                    series: None,
                    amount: None,
                    link: None,
                });
                if out.len() >= limit {
                    return Ok(out);
                }
            }
        }
    }
    Ok(out)
}

// ───────────────────────────────────────────────────────────────────────────── rows ↔ events

/// Names of an event's location property (the Calendar's own "Events" database has "Location").
pub const LOCATION_NAMES: &[&str] = &["location", "where", "place"];
/// Names of an event's notes property (the Calendar's own "Events" database has "Notes").
pub const NOTES_NAMES: &[&str] = &["notes", "description", "details"];

/// The first date property of a schema (or `prefer` when it is a date property).
#[must_use]
pub fn date_prop(schema: &DbSchema, prefer: Option<&str>) -> Option<String> {
    if let Some(p) = prefer.and_then(|id| schema.property(id))
        && p.kind == PropType::Date
    {
        return Some(p.id.clone());
    }
    schema
        .properties
        .iter()
        .find(|p| p.kind == PropType::Date)
        .map(|p| p.id.clone())
}

/// The first text property named like one of `names` (case-insensitive), e.g. an event's "Location".
pub(crate) fn text_prop(schema: &DbSchema, names: &[&str]) -> Option<String> {
    schema
        .properties
        .iter()
        .find(|p| p.kind == PropType::Text && names.iter().any(|n| p.name.eq_ignore_ascii_case(n)))
        .map(|p| p.id.clone())
}

/// `DateValue` of an occurrence of `ev`; `zone`: where times without a zone are ([`zone_of`]).
#[must_use]
pub fn date_value(
    start: &IcsDateTime,
    end: Option<&IcsDateTime>,
    zone: Option<chrono_tz::Tz>,
) -> DateValue {
    if let IcsDateTime::Date(s) = start {
        // ICS all-day ends are exclusive; database date ranges are inclusive.
        let end = match end {
            Some(IcsDateTime::Date(e)) if *e > *s + chrono::Duration::days(1) => Some(
                (*e - chrono::Duration::days(1))
                    .format("%Y-%m-%d")
                    .to_string(),
            ),
            _ => None,
        };
        return DateValue {
            start: s.format("%Y-%m-%d").to_string(),
            end,
            time: false,
            tz: None,
        };
    }
    DateValue {
        start: start.to_ipc_string(zone),
        end: end
            .filter(|e| e.to_utc(zone) > start.to_utc(zone))
            .map(|e| e.to_ipc_string(zone)),
        time: true,
        tz: start.tzid().filter(|t| t.contains('/')).map(str::to_owned),
    }
}

/// Appends one row per event of `cal` to `database_id`; returns `(rows, importId)` (app-level undo log).
pub fn import_into_database(
    store: &Store,
    database_id: &str,
    cal: &IcsCalendar,
) -> ApiResult<(usize, String)> {
    let schema = store.db_get_schema(database_id)?;
    let date = date_prop(&schema, None).ok_or_else(|| {
        ApiError::invalid("target.databaseId", "This database has no date property")
    })?;
    let title = schema.database.primary_prop_id.clone();
    let desc = text_prop(&schema, NOTES_NAMES);
    let loc = text_prop(&schema, LOCATION_NAMES);
    let zone = zone_of(store, cal.default_tz.as_deref());
    let mut rows = Vec::new();
    for e in cal.events.iter().take(MAX_EVENTS) {
        if e.recurrence_id.is_some()
            || e.status
                .as_deref()
                .is_some_and(|s| s.eq_ignore_ascii_case("CANCELLED"))
        {
            continue;
        }
        let Some(start) = &e.start else { continue };
        let end = e.effective_end();
        let mut values = BTreeMap::new();
        values.insert(
            title.clone(),
            CellValue::Text {
                v: rich(e.summary.as_deref().unwrap_or("(No title)")),
            },
        );
        values.insert(
            date.clone(),
            CellValue::Date {
                v: Some(date_value(start, end.as_ref(), zone)),
            },
        );
        if let (Some(p), Some(d)) = (&desc, &e.description) {
            values.insert(p.clone(), CellValue::Text { v: rich(d) });
        }
        if let (Some(p), Some(l)) = (&loc, &e.location) {
            values.insert(p.clone(), CellValue::Text { v: rich(l) });
        }
        rows.push(values);
    }
    let mut ids = Vec::new();
    for chunk in rows.chunks(1_000) {
        ids.extend(store.db_rows_insert_bulk(database_id, chunk.to_vec(), None)?);
    }
    let import_id = emp_store::model::ids::new_id();
    save_row_undo(store, &import_id, &ids)?;
    Ok((ids.len(), import_id))
}

/// Records rows appended by an app-side importer for `import_undo`.
pub fn save_row_undo(store: &Store, import_id: &str, row_ids: &[String]) -> ApiResult<()> {
    // Chunk large logs: each value stays below the kv cap (36-byte ids).
    for (i, c) in row_ids.chunks(20_000).enumerate() {
        store.kv_set_any(UNDO_NS, &format!("{import_id}:{i}"), json!(c), None)?;
    }
    store.kv_set_any(
        UNDO_NS,
        import_id,
        json!({ "chunks": row_ids.len().div_ceil(20_000) }),
        None,
    )?;
    Ok(())
}

/// Undoes an app-side import; `None` when `import_id` has no app-level log.
pub fn undo_rows(store: &Store, import_id: &str) -> ApiResult<Option<usize>> {
    let Some(head) = store.kv_get_any(UNDO_NS, import_id)? else {
        return Ok(None);
    };
    let chunks = head.get("chunks").and_then(Value::as_u64).unwrap_or(0) as usize;
    let mut n = 0;
    for i in 0..chunks {
        let key = format!("{import_id}:{i}");
        if let Some(v) = store.kv_get_any(UNDO_NS, &key)? {
            let ids: Vec<String> = serde_json::from_value(v).unwrap_or_default();
            for c in ids.chunks(1_000) {
                match store.db_rows_purge(c) {
                    Ok(()) => n += c.len(),
                    Err(emp_store::StoreError::NotFound(_)) => {}
                    Err(e) => return Err(e.into()),
                }
            }
        }
        store.kv_delete(UNDO_NS, &key)?;
    }
    store.kv_delete(UNDO_NS, import_id)?;
    Ok(Some(n))
}

pub(super) fn parse_ipc_dt(s: &str) -> Option<IcsDateTime> {
    if s.len() == 10 {
        return NaiveDate::parse_from_str(s, "%Y-%m-%d")
            .ok()
            .map(IcsDateTime::Date);
    }
    DateTime::parse_from_rfc3339(s)
        .ok()
        .map(|d| IcsDateTime::Utc(d.with_timezone(&Utc)))
}

/// The plain text of a text cell (`None` when empty).
fn cell_text(row: &RowDto, prop: Option<&str>) -> Option<String> {
    match row.values.get(prop?)? {
        CellValue::Text { v } => Some(rich_plain(v)).filter(|t| !t.trim().is_empty()),
        _ => None,
    }
}

/// The row properties an exported event carries besides its title and date.
#[derive(Clone, Copy, Debug, Default)]
pub struct EventProps<'a> {
    /// Text property exported as `LOCATION`.
    pub location: Option<&'a str>,
    /// Text property exported as `DESCRIPTION`.
    pub notes: Option<&'a str>,
    /// The rule of a repeating event (the first recurrence property), exported as `RRULE`.
    pub repeat: Option<&'a str>,
    /// The days a repeating event leaves out (the text property "Skipped days"), exported as `EXDATE`.
    pub skipped: Option<&'a str>,
    /// The zone a repeating event keeps its clock time in when it is exported (UTC without one).
    pub zone: Option<chrono_tz::Tz>,
}

/// The name of the text property that holds the days a repeating event leaves out (the page writes it).
pub const SKIPPED_NAME: &str = "Skipped days";

/// How a row of a person's own calendar repeats.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Series {
    /// The rule as it is stored.
    pub rrule: String,
    /// The same without its end.
    rule: String,
    /// The last day it can fall on.
    until: Option<NaiveDate>,
    /// Days left out: deleted, or changed into an event of their own.
    skipped: BTreeSet<NaiveDate>,
}

/// Most days one repeating event is drawn on at once.
const MAX_SERIES_DAYS: usize = 1_000;

impl Series {
    /// The series of a row; `None` when it does not repeat.
    #[must_use]
    pub fn of(row: &RowDto, props: EventProps<'_>) -> Option<Self> {
        let Some(CellValue::Recurrence { v: Some(rv) }) = row.values.get(props.repeat?) else {
            return None;
        };
        let rrule = rv.rrule.trim().trim_start_matches("RRULE:").to_owned();
        let mut until = None;
        let rule = rrule
            .split(';')
            .filter(|part| {
                let Some((k, v)) = part.split_once('=') else {
                    return false;
                };
                if !k.trim().eq_ignore_ascii_case("UNTIL") {
                    return true;
                }
                until = v
                    .trim()
                    .get(..8)
                    .and_then(|d| NaiveDate::parse_from_str(d, "%Y%m%d").ok());
                false
            })
            .collect::<Vec<_>>()
            .join(";");
        let skipped = cell_text(row, props.skipped)
            .unwrap_or_default()
            .split(|c: char| !(c.is_ascii_digit() || c == '-'))
            .filter_map(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
            .collect();
        Some(Self {
            rrule,
            rule,
            until,
            skipped,
        })
    }

    /// Its days in `[from, to]`: the first one (`base`), then those of the rule. A rule that can't be read is one event.
    #[must_use]
    pub fn days(&self, base: NaiveDate, from: NaiveDate, to: NaiveDate) -> Vec<NaiveDate> {
        let last = self.until.map_or(to, |u| u.min(to));
        let mut out = Vec::new();
        if base >= from && base <= to {
            out.push(base);
        }
        let start = from.max(base.succ_opt().unwrap_or(base));
        if start <= last
            && let Ok(rule) =
                emp_store::life::recurrence::Rule::parse(&self.rule, &base.to_string(), None)
        {
            let end = last.and_hms_opt(23, 59, 59).unwrap_or_default();
            out.extend(
                rule.between(start.and_time(chrono::NaiveTime::MIN), end)
                    .into_iter()
                    .map(|d| d.date())
                    .take(MAX_SERIES_DAYS),
            );
        }
        out.retain(|d| !self.skipped.contains(d));
        out
    }
}

impl<'a> EventProps<'a> {
    /// The location and notes properties of `schema` (by name, see [`LOCATION_NAMES`] / [`NOTES_NAMES`]).
    #[must_use]
    pub fn of(schema: &'a DbSchema) -> Self {
        let find = |names: &[&str]| {
            schema
                .properties
                .iter()
                .find(|p| {
                    p.kind == PropType::Text && names.iter().any(|n| p.name.eq_ignore_ascii_case(n))
                })
                .map(|p| p.id.as_str())
        };
        Self {
            location: find(LOCATION_NAMES),
            notes: find(NOTES_NAMES),
            repeat: schema
                .properties
                .iter()
                .find(|p| p.kind == PropType::Recurrence)
                .map(|p| p.id.as_str()),
            skipped: find(&[SKIPPED_NAME]),
            zone: None,
        }
    }
}

impl Series {
    /// The `RRULE` and `EXDATE`s of an event that starts at `start` in `zone`: an end is the last moment of its day there,
    /// and a day left out is written as the time the event would have started.
    fn exported(
        &self,
        start: &IcsDateTime,
        zone: Option<chrono_tz::Tz>,
    ) -> (Option<String>, Vec<IcsDateTime>) {
        let tz = zone.unwrap_or(chrono_tz::Tz::UTC);
        let instant = |t: NaiveDateTime| {
            use chrono::TimeZone as _;
            tz.from_local_datetime(&t)
                .earliest()
                .map_or_else(|| t.and_utc(), |t| t.with_timezone(&Utc))
        };
        let end = self.until.map(|u| {
            if start.is_date() {
                return u.format(";UNTIL=%Y%m%d").to_string();
            }
            let last = instant(u.and_hms_opt(23, 59, 59).unwrap_or_default());
            last.format(";UNTIL=%Y%m%dT%H%M%SZ").to_string()
        });
        let left_out = self
            .skipped
            .iter()
            .map(|day| match (start, zone) {
                (IcsDateTime::Utc(at), Some(z)) => {
                    let tzid = z.name().to_owned();
                    IcsDateTime::Zoned {
                        local: day.and_time(at.with_timezone(&z).time()),
                        zone: resolve_tzid(&tzid),
                        tzid,
                    }
                }
                (IcsDateTime::Utc(at), None) => IcsDateTime::Utc(day.and_time(at.time()).and_utc()),
                _ => IcsDateTime::Date(*day),
            })
            .collect();
        (
            Some(format!("{}{}", self.rule, end.unwrap_or_default())),
            left_out,
        )
    }
}

/// An [`IcsEvent`] for a row with a date value (`None` without a date).
#[must_use]
pub fn row_event(
    row: &RowDto,
    title_prop: &str,
    date: &str,
    props: EventProps<'_>,
    vault: &str,
) -> Option<IcsEvent> {
    let CellValue::Date { v: Some(d) } = row.values.get(date)? else {
        return None;
    };
    let series = Series::of(row, props);
    // A repeating event keeps its clock time across a change of the clocks: its times are written in a zone, not in UTC.
    let zone =
        d.tz.as_deref()
            .and_then(|z| z.parse().ok())
            .or(props.zone)
            .filter(|_| series.is_some());
    let placed = |t: IcsDateTime| match (&t, zone) {
        (IcsDateTime::Utc(at), Some(z)) => {
            let tzid = z.name().to_owned();
            IcsDateTime::Zoned {
                local: at.with_timezone(&z).naive_local(),
                zone: resolve_tzid(&tzid),
                tzid,
            }
        }
        _ => t,
    };
    let start = parse_ipc_dt(&d.start)?;
    let (rrule, exdates) = series
        .as_ref()
        .map(|s| s.exported(&start, zone))
        .unwrap_or_default();
    let end = match (&start, d.end.as_deref().and_then(parse_ipc_dt)) {
        (IcsDateTime::Date(_), Some(IcsDateTime::Date(e))) => {
            Some(IcsDateTime::Date(e + chrono::Duration::days(1)))
        }
        (IcsDateTime::Date(s), _) => Some(IcsDateTime::Date(*s + chrono::Duration::days(1))),
        (_, Some(e)) => Some(e),
        (s, None) => Some(s.add(chrono::Duration::hours(1))),
    };
    let title = match row.values.get(title_prop) {
        Some(CellValue::Text { v }) => rich_plain(v),
        _ => String::new(),
    };
    Some(IcsEvent {
        uid: format!("{}@{vault}.emp", row.id),
        summary: Some(if title.trim().is_empty() {
            "Untitled".into()
        } else {
            title
        }),
        start: Some(placed(start)),
        end: end.map(placed),
        rrule,
        exdates,
        location: cell_text(row, props.location),
        description: cell_text(row, props.notes),
        last_modified: DateTime::from_timestamp_millis(row.updated_at),
        ..IcsEvent::default()
    })
}

/// `ics_export.source`.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum IcsSource {
    /// Every dated row of a database.
    #[serde(rename_all = "camelCase")]
    Database {
        /// Database.
        database_id: String,
        /// Date property.
        date_prop: String,
    },
    /// Individual rows (row pages).
    #[serde(rename_all = "camelCase")]
    Pages {
        /// Row ids.
        page_ids: Vec<String>,
    },
}

/// `ics_export` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct IcsExportReq {
    source: IcsSource,
    grant_id: String,
}

/// `ics_export` result.
#[derive(Debug, Serialize)]
pub struct IcsExportDto {
    events: usize,
}

fn export_calendar(store: &Store, source: &IcsSource) -> ApiResult<ExportCalendar> {
    let vault = store.vault_id().to_string();
    let vault: String = vault
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(16)
        .collect();
    let mut cal = ExportCalendar {
        dtstamp: Utc::now(),
        ..ExportCalendar::default()
    };
    match source {
        IcsSource::Database {
            database_id,
            date_prop: dp,
        } => {
            let schema = store.db_get_schema(database_id)?;
            let date = date_prop(&schema, Some(dp))
                .filter(|d| d == dp)
                .ok_or_else(|| ApiError::invalid("source.dateProp", "not a date property"))?;
            cal.name = Some(schema.database.title.clone());
            let props = EventProps {
                zone: zone_of(store, None),
                ..EventProps::of(&schema)
            };
            for row in super::db::all_rows(store, database_id, None)? {
                if let Some(e) =
                    row_event(&row, &schema.database.primary_prop_id, &date, props, &vault)
                {
                    cal.events.push(e);
                }
                if cal.events.len() >= MAX_EVENTS {
                    break;
                }
            }
        }
        IcsSource::Pages { page_ids } => {
            let mut schemas: BTreeMap<String, DbSchema> = BTreeMap::new();
            for id in page_ids {
                let got = store.db_row_get(id)?;
                if !schemas.contains_key(&got.database_id) {
                    schemas.insert(
                        got.database_id.clone(),
                        store.db_get_schema(&got.database_id)?,
                    );
                }
                let Some(schema) = schemas.get(&got.database_id) else {
                    continue;
                };
                if let Some(date) = date_prop(schema, None)
                    && let Some(e) = row_event(
                        &got.row,
                        &schema.database.primary_prop_id,
                        &date,
                        EventProps {
                            zone: zone_of(store, None),
                            ..EventProps::of(schema)
                        },
                        &vault,
                    )
                {
                    cal.events.push(e);
                }
            }
        }
    }
    Ok(cal)
}

/// `ics_export({ source: { databaseId, dateProp } | { pageIds }, grantId }) → { events }`: writes an `.ics` file to
/// an export grant. Rows without a date are skipped.
#[tauri::command]
pub async fn ics_export(app: AppHandle, req: IcsExportReq) -> ApiResult<IcsExportDto> {
    validate::grant_id("grantId", &req.grant_id)?;
    match &req.source {
        IcsSource::Database {
            database_id,
            date_prop,
        } => {
            validate::id("source.databaseId", database_id)?;
            validate::id("source.dateProp", date_prop)?;
        }
        IcsSource::Pages { page_ids } => validate::ids("source.pageIds", page_ids, false)?,
    }
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        // SPEC §9.10: the .ics file is not encrypted, so an encrypted workspace asks for the password first, as page,
        // database and spreadsheet exports do (fix3 r3-x-icsreauth). Checked before the save grant is used.
        super::export::require_export_reauth(&store)?;
        let cal = export_calendar(&store, &req.source)?;
        let text = generate_ics(&cal)?;
        let target = super::import::take_export_target(&state, &req.grant_id)?;
        super::import::write_atomic(&target, text.as_bytes())?;
        Ok(IcsExportDto {
            events: cal.events.len(),
        })
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── imported calendars (1.0)

/// `ics_calendar_list` item: an imported calendar file.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCalendarDto {
    /// Id (the `calendarId` of its events).
    pub id: String,
    /// Name (`X-WR-CALNAME`, else the file name).
    pub name: String,
    /// Block colour of its events.
    pub color: String,
    /// Stored events (a repeating series counts once).
    pub events: usize,
    /// Imported at.
    pub imported_at: i64,
}

/// `ics_calendar_list({}) → { id, name, color, events, importedAt }[]`: the calendars imported from `.ics` files.
#[tauri::command]
pub async fn ics_calendar_list(
    app: AppHandle,
    req: super::Empty,
) -> ApiResult<Vec<LocalCalendarDto>> {
    let _ = req;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        Ok(calendars(&store)?
            .into_iter()
            .map(|c| LocalCalendarDto {
                id: c.id,
                name: c.name,
                color: c.color,
                events: c.events,
                imported_at: c.imported_at,
            })
            .collect())
    })
    .await
}

/// `ics_calendar_rename` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CalendarRenameReq {
    id: String,
    name: String,
}

/// `ics_calendar_rename({ id, name }) → void`.
#[tauri::command]
pub async fn ics_calendar_rename(app: AppHandle, req: CalendarRenameReq) -> ApiResult<()> {
    validate::id("id", &req.id)?;
    validate::bounded("name", &req.name, validate::MAX_TITLE)?;
    if req.name.trim().is_empty() {
        return Err(ApiError::invalid("name", "Give the calendar a name"));
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        if rename_local_calendar(&store, &req.id, &req.name)? {
            Ok(())
        } else {
            Err(ApiError::not_found("calendar"))
        }
    })
    .await
}

/// An `{ id }` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CalendarIdReq {
    id: String,
}

/// `ics_calendar_remove({ id }) → void`: deletes an imported calendar and its events.
#[tauri::command]
pub async fn ics_calendar_remove(app: AppHandle, req: CalendarIdReq) -> ApiResult<()> {
    validate::id("id", &req.id)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        if remove_local_calendar(&store, &req.id)? {
            Ok(())
        } else {
            Err(ApiError::not_found("calendar"))
        }
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── search (1.0)

/// Search documents of the imported calendars: one hidden document per calendar (the path of its events) and one
/// per event, with its location and notes as body text. A repeating series is one document at its next occurrence
/// (else its last one); its id is the occurrence's `CalendarEvent.id`, so the Calendar can open it.
pub fn search_docs(
    store: &Store,
    now: DateTime<Utc>,
    limit: usize,
    cals: &mut Vec<SearchDoc>,
    out: &mut Vec<EventDoc>,
) -> ApiResult<()> {
    let limits = IcsLimits::default();
    for c in calendars(store)? {
        let zone = zone_of(store, c.default_tz.as_deref());
        cals.push(calendar_doc(&c.id, &c.name));
        for se in load_events(store, &c)? {
            if out.len() >= limit {
                return Ok(());
            }
            if se.recurrence_id.is_some() {
                continue;
            }
            let Some(ev) = se.to_ics() else { continue };
            let occ = if ev.is_recurring() {
                let exp = expand_event(
                    &ev,
                    now - chrono::Duration::days(366),
                    now + chrono::Duration::days(366),
                    &limits,
                );
                let next = exp
                    .occurrences
                    .iter()
                    .find(|o| o.start.to_utc(zone) >= now)
                    .or_else(|| exp.occurrences.last())
                    .cloned();
                match next {
                    Some(o) => o,
                    None => continue,
                }
            } else {
                let (Some(start), Some(end)) = (ev.start.clone(), ev.effective_end()) else {
                    continue;
                };
                Occurrence { start, end }
            };
            let d = occ.to_dto(&ev, &c.id, &c.color, zone);
            out.push(event_doc(
                &c.id,
                &d.id,
                &d.title,
                [d.location.as_deref(), d.description.as_deref()],
                occ.start.to_utc(zone).timestamp_millis(),
                d.start,
            ));
        }
    }
    Ok(())
}

/// The hidden search document of a calendar (its events' path).
#[must_use]
pub fn calendar_doc(calendar_id: &str, name: &str) -> SearchDoc {
    SearchDoc {
        id: format!("cal:{calendar_id}"),
        kind: SearchHitKind::Event,
        title: name.to_owned(),
        icon: None,
        parent_id: None,
        db_id: None,
        updated_at: 0,
        blocks: Vec::new(),
        hidden: true,
    }
}

/// The search document of one event: id `ev:<calendarId>|<eventId>`, body = location and notes.
#[must_use]
pub fn event_doc(
    calendar_id: &str,
    event_id: &str,
    title: &str,
    body: [Option<&str>; 2],
    start_ms: i64,
    start: String,
) -> EventDoc {
    EventDoc {
        doc: SearchDoc {
            id: format!("ev:{calendar_id}|{event_id}"),
            kind: SearchHitKind::Event,
            title: title.to_owned(),
            icon: None,
            parent_id: Some(format!("cal:{calendar_id}")),
            db_id: None,
            updated_at: start_ms,
            blocks: body
                .into_iter()
                .flatten()
                .filter(|t| !t.trim().is_empty())
                .map(|t| (String::new(), t.chars().take(4_000).collect()))
                .collect(),
            hidden: false,
        },
        start,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use emp_integrations::ics::parse_ics;

    const SAMPLE: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//t//EN\r\nX-WR-CALNAME:Team\r\n\
BEGIN:VEVENT\r\nUID:a@x\r\nSUMMARY:Standup\r\nDTSTART:20260105T090000Z\r\nDTEND:20260105T091500Z\r\n\
RRULE:FREQ=DAILY;COUNT=5\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:b@x\r\nSUMMARY:Holiday\r\nDTSTART;VALUE=DATE:20260110\r\nDTEND;VALUE=DATE:20260112\r\nEND:VEVENT\r\n\
END:VCALENDAR\r\n";

    #[test]
    fn stored_events_round_trip() {
        let cal = parse_ics(SAMPLE.as_bytes(), &IcsLimits::default()).unwrap();
        for e in &cal.events {
            let s = StoredEvent::from_ics(e).unwrap();
            let v = serde_json::to_value(&s).unwrap();
            let back: StoredEvent = serde_json::from_value(v).unwrap();
            let ev = back.to_ics().unwrap();
            assert_eq!(ev.uid, e.uid);
            assert_eq!(ev.start, e.start);
            assert_eq!(ev.end, e.end);
            assert_eq!(ev.rrule, e.rrule);
        }
    }

    #[test]
    fn zoned_values_round_trip() {
        let d = IcsDateTime::Zoned {
            local: NaiveDateTime::parse_from_str("2026-03-01T10:00:00", WALL).unwrap(),
            tzid: "Europe/Berlin".into(),
            zone: resolve_tzid("Europe/Berlin"),
        };
        assert_eq!(StoredDt::from_ics(&d).to_ics(), Some(d));
        assert!(
            StoredDt {
                k: 'x',
                v: String::new(),
                tz: None
            }
            .to_ics()
            .is_none()
        );
    }

    #[test]
    fn chunks_stay_below_the_cap() {
        let e = StoredEvent {
            uid: "u".into(),
            title: Some("x".repeat(10_000)),
            start: StoredDt {
                k: 'd',
                v: "2026-01-01".into(),
                tz: None,
            },
            end: None,
            duration_secs: None,
            rrule: None,
            rdates: vec![],
            exdates: vec![],
            recurrence_id: None,
            location: None,
            description: None,
        };
        let events = vec![e; 200];
        let chunks = chunk_events(&events).unwrap();
        assert!(chunks.len() >= 3);
        for c in &chunks {
            assert!(c.to_string().len() <= CHUNK_BYTES + 16);
        }
        let total: usize = chunks.iter().map(|c| c.as_array().unwrap().len()).sum();
        assert_eq!(total, 200);
    }

    #[test]
    fn all_day_ranges_become_inclusive() {
        let s = IcsDateTime::Date(NaiveDate::from_ymd_opt(2026, 1, 10).unwrap());
        let e = IcsDateTime::Date(NaiveDate::from_ymd_opt(2026, 1, 12).unwrap());
        let v = date_value(&s, Some(&e), None);
        assert_eq!(v.start, "2026-01-10");
        assert_eq!(v.end.as_deref(), Some("2026-01-11"));
        assert!(!v.time);
        let one = IcsDateTime::Date(NaiveDate::from_ymd_opt(2026, 1, 11).unwrap());
        assert_eq!(date_value(&s, Some(&one), None).end, None);
    }

    #[test]
    fn rows_become_events() {
        let mut values = BTreeMap::new();
        values.insert("t".to_owned(), CellValue::Text { v: rich("Dentist") });
        values.insert(
            "d".to_owned(),
            CellValue::Date {
                v: Some(DateValue {
                    start: "2026-02-03".into(),
                    end: None,
                    time: false,
                    tz: None,
                }),
            },
        );
        let row = RowDto {
            id: "r1".into(),
            rev: 1,
            sort_key: "a".into(),
            created_at: 0,
            updated_at: 0,
            values,
            has_body: false,
            icon: None,
            sample: None,
        };
        let e = row_event(&row, "t", "d", EventProps::default(), "v").unwrap();
        assert_eq!(e.summary.as_deref(), Some("Dentist"));
        assert_eq!(e.uid, "r1@v.emp");
        assert_eq!(
            e.end,
            Some(IcsDateTime::Date(
                NaiveDate::from_ymd_opt(2026, 2, 4).unwrap()
            ))
        );
        let ics = generate_ics(&ExportCalendar {
            events: vec![e],
            dtstamp: Utc::now(),
            ..ExportCalendar::default()
        })
        .unwrap();
        assert!(ics.contains("SUMMARY:Dentist"));
        assert!(row_event(&row, "t", "missing", EventProps::default(), "v").is_none());
    }

    fn january_2026() -> super::super::google::EventRange {
        let day = |d: u32| NaiveDate::from_ymd_opt(2026, 1, d).unwrap();
        super::super::google::EventRange::days(day(1), day(31), chrono_tz::Tz::UTC)
    }

    #[test]
    fn local_calendars_expand_and_database_imports_undo() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let cal = parse_ics(SAMPLE.as_bytes(), &IcsLimits::default()).unwrap();
        assert_eq!(store_local_calendar(&store, "team.ics", &cal).unwrap(), 2);
        let january = january_2026();
        let ev = local_events(&store, &january, 100).unwrap();
        assert_eq!(ev.iter().filter(|e| e.title == "Standup").count(), 5);
        assert_eq!(calendars(&store).unwrap()[0].name, "Team");

        let ws = store.workspace_list().unwrap().remove(0).id;
        let db = store
            .db_create(
                emp_store::dbmodel::DbCreate::new(&ws, None, "Events").with_properties(vec![
                    emp_store::dbmodel::PropertySpec::new("When", PropType::Date),
                ]),
            )
            .unwrap();
        let (n, import_id) = import_into_database(&store, &db.page.id, &cal).unwrap();
        assert_eq!(n, 2);
        assert_eq!(
            super::super::db::all_rows(&store, &db.page.id, None)
                .unwrap()
                .len(),
            2
        );
        assert_eq!(undo_rows(&store, &import_id).unwrap(), Some(2));
        assert!(
            super::super::db::all_rows(&store, &db.page.id, None)
                .unwrap()
                .is_empty()
        );
        assert_eq!(undo_rows(&store, "nope").unwrap(), None);
        assert!(remove_local_calendar(&store, &calendars(&store).unwrap()[0].id).unwrap());
    }

    #[test]
    fn times_without_a_zone_are_the_persons_own() {
        // Found on 2026-12-24: a 9:00 class without a zone showed at 4 AM in New York (nine in UTC).
        let (_dir, store) = super::super::finance::test_support::temp_store();
        store
            .settings_set_vault(&serde_json::json!({ "timezone": "America/New_York" }))
            .unwrap();
        let file = |zone: &str| {
            format!(
                "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//t//EN\r\n{zone}BEGIN:VEVENT\r\nUID:a@x\r\nSUMMARY:Class\r\nDTSTART:20260105T090000\r\nDTEND:20260105T100000\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
            )
        };
        let start_of = |text: &str| {
            let cal = parse_ics(text.as_bytes(), &IcsLimits::default()).unwrap();
            store_local_calendar(&store, "class.ics", &cal).unwrap();
            let at = |s: &str| DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc);
            let ev = local_events(&store, &january_2026(), 10).unwrap().remove(0);
            for c in calendars(&store).unwrap() {
                remove_local_calendar(&store, &c.id).unwrap();
            }
            at(&ev.start)
        };
        assert_eq!(
            start_of(&file("")).to_rfc3339(),
            "2026-01-05T14:00:00+00:00"
        );
        // The file's own zone still wins.
        assert_eq!(
            start_of(&file("X-WR-TIMEZONE:Europe/Berlin\r\n")).to_rfc3339(),
            "2026-01-05T08:00:00+00:00"
        );
    }

    #[test]
    fn all_day_ends_are_the_last_day_covered() {
        // EE-11: DTEND;VALUE=DATE is exclusive; CalendarEvent.end is the last day the event covers.
        assert_eq!(
            inclusive_all_day_end("2026-11-30", "2026-12-01"),
            "2026-11-30"
        );
        assert_eq!(
            inclusive_all_day_end("2026-01-10", "2026-01-12"),
            "2026-01-11"
        );
        assert_eq!(
            inclusive_all_day_end("2026-01-10", "2026-01-10"),
            "2026-01-10"
        );
        assert_eq!(inclusive_all_day_end("2026-01-10", ""), "2026-01-10");
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let cal = parse_ics(SAMPLE.as_bytes(), &IcsLimits::default()).unwrap();
        store_local_calendar(&store, "team.ics", &cal).unwrap();
        let january = january_2026();
        let holiday = local_events(&store, &january, 100)
            .unwrap()
            .into_iter()
            .find(|e| e.title == "Holiday")
            .unwrap();
        assert!(holiday.all_day);
        assert_eq!(
            (holiday.start.as_str(), holiday.end.as_str()),
            ("2026-01-10", "2026-01-11")
        );
    }

    #[test]
    fn exported_rows_keep_location_and_notes() {
        // EE-09: the Events database's Location and Notes become LOCATION and DESCRIPTION.
        let mut values = BTreeMap::new();
        values.insert("t".to_owned(), CellValue::Text { v: rich("Dentist") });
        values.insert(
            "d".to_owned(),
            CellValue::Date {
                v: Some(DateValue {
                    start: "2026-11-27T14:00:00Z".into(),
                    end: Some("2026-11-27T15:00:00Z".into()),
                    time: true,
                    tz: None,
                }),
            },
        );
        values.insert(
            "l".to_owned(),
            CellValue::Text {
                v: rich("Main St 5"),
            },
        );
        values.insert(
            "n".to_owned(),
            CellValue::Text {
                v: rich("Bring card"),
            },
        );
        let row = RowDto {
            id: "r1".into(),
            rev: 1,
            sort_key: "a".into(),
            created_at: 0,
            updated_at: 0,
            values,
            has_body: false,
            icon: None,
            sample: None,
        };
        let props = EventProps {
            location: Some("l"),
            notes: Some("n"),
            ..EventProps::default()
        };
        let e = row_event(&row, "t", "d", props, "v").unwrap();
        let ics = generate_ics(&ExportCalendar {
            events: vec![e],
            dtstamp: Utc::now(),
            ..ExportCalendar::default()
        })
        .unwrap();
        assert!(ics.contains("LOCATION:Main St 5"), "{ics}");
        assert!(ics.contains("DESCRIPTION:Bring card"), "{ics}");
    }

    #[test]
    fn imported_calendars_rename_and_index_for_search() {
        // EE-10 and EE-25: an imported calendar keeps its name, can be renamed, and its events are searchable once
        // (a series at one instance) with the calendar as their path.
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let cal = parse_ics(SAMPLE.as_bytes(), &IcsLimits::default()).unwrap();
        store_local_calendar(&store, "team.ics", &cal).unwrap();
        let id = calendars(&store).unwrap()[0].id.clone();
        assert!(rename_local_calendar(&store, &id, "  Work team ").unwrap());
        assert_eq!(calendars(&store).unwrap()[0].name, "Work team");
        assert!(!rename_local_calendar(&store, "missing", "x").unwrap());
        let now = DateTime::parse_from_rfc3339("2026-01-06T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let (mut cals, mut events) = (Vec::new(), Vec::new());
        search_docs(&store, now, 100, &mut cals, &mut events).unwrap();
        assert_eq!(cals.len(), 1);
        assert_eq!(cals[0].title, "Work team");
        assert!(cals[0].hidden);
        let standup: Vec<_> = events.iter().filter(|e| e.doc.title == "Standup").collect();
        assert_eq!(standup.len(), 1);
        // The next instance after "now" (Jan 7 09:00 UTC), with an id the Calendar knows.
        assert!(
            standup[0].start.starts_with("2026-01-07"),
            "{}",
            standup[0].start
        );
        assert!(standup[0].doc.id.starts_with(&format!("ev:{id}|a@x#")));
        assert_eq!(
            standup[0].doc.parent_id.as_deref(),
            Some(format!("cal:{id}").as_str())
        );
        // The store indexes them (once the page index is ready) and finds them by word.
        assert!(
            store
                .wait_index_ready(std::time::Duration::from_secs(5))
                .unwrap()
        );
        super::super::search::reindex_calendar_events(&store);
        let hits = store.search_query("standup", None, 10, 1).unwrap().hits;
        let hit = hits.iter().find(|h| h.title == "Standup").unwrap();
        assert_eq!(hit.kind, SearchHitKind::Event);
        assert_eq!(hit.path, vec!["Work team".to_string()]);
        assert!(hit.start.is_some());
        assert!(remove_local_calendar(&store, &id).unwrap());
        assert!(
            store
                .search_query("standup", None, 10, 2)
                .unwrap()
                .hits
                .iter()
                .all(|h| h.kind != SearchHitKind::Event)
        );
    }
}
