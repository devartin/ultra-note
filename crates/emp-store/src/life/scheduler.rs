//! The reminder scheduler: decides when to wake up and fires due reminders (SPEC §11.3 "Reminders and jobs",
//! §11.4 `reminder:due`). It holds no thread of its own; the app calls [`Scheduler::tick`] from its timer and
//! sleeps until [`Scheduler::next_wake`]. After firing, recurring app reminders are re-armed for their next
//! occurrence ([`Store::lifeapp_rearm_reminders`]), so a daily ritual keeps firing every day.

use crate::model::Ts;
use crate::repo::reminders::Reminder;
use crate::{Result, Store};

/// Longest sleep between ticks (catches clock changes and reminders created by other windows).
pub const MAX_SLEEP_MS: i64 = 60_000;
/// Reminders older than this when the app wakes are still delivered, but grouped as "missed".
pub const MISSED_AFTER_MS: i64 = 15 * 60_000;

/// One fired reminder.
#[derive(Clone, Debug, PartialEq)]
pub struct Fired {
    /// The reminder.
    pub reminder: Reminder,
    /// Fired late (the app was closed or asleep).
    pub missed: bool,
}

/// Reminder scheduling over a store.
#[derive(Debug, Clone)]
pub struct Scheduler {
    store: Store,
}

impl Scheduler {
    /// A scheduler for `store`.
    #[must_use]
    pub fn new(store: Store) -> Self {
        Self { store }
    }

    /// Fires every due reminder: marks it fired and returns it (the caller emits `reminder:due` and an OS
    /// notification). Returns nothing while the vault is locked.
    pub fn tick(&self) -> Result<Vec<Fired>> {
        if !self.store.is_unlocked() {
            return Ok(Vec::new());
        }
        let now = self.store.now();
        let due = self.store.reminders_due(now)?;
        if due.is_empty() {
            return Ok(Vec::new());
        }
        let ids: Vec<String> = due.iter().map(|r| r.id.clone()).collect();
        self.store.reminders_mark_fired(&ids, now)?;
        // Recurring app reminders (rituals, bills) move on to their next occurrence; the rest stay fired. A failure
        // here only delays that until the next tick that fires something; the due reminders still go out.
        let _ = self.store.lifeapp_rearm_reminders();
        Ok(due
            .into_iter()
            .map(|r| Fired {
                missed: now - r.fire_at > MISSED_AFTER_MS,
                reminder: r,
            })
            .collect())
    }

    /// When to tick next (unix ms): the next reminder, but at most [`MAX_SLEEP_MS`] from now.
    pub fn next_wake(&self) -> Result<Ts> {
        let now = self.store.now();
        let cap = now + MAX_SLEEP_MS;
        Ok(match self.store.reminder_next_at()? {
            Some(t) => t.clamp(now, cap),
            None => cap,
        })
    }

    /// When to tick next (unix ms) after a [`Scheduler::tick`] that started at `ticked_at` and fired nothing: the
    /// first unfired reminder due *after* that tick, at most [`MAX_SLEEP_MS`] from now.
    ///
    /// Unfired reminders due at or before `ticked_at` were seen by that tick and left alone on purpose (their page or
    /// row is in Trash: they fire once it is restored, which the [`MAX_SLEEP_MS`] cap or the restore's own wake
    /// catches). [`Scheduler::next_wake`] would return "now" for them, and a caller that sleeps until then would
    /// wake over and over without anything to do.
    pub fn next_wake_after(&self, ticked_at: Ts) -> Result<Ts> {
        let now = self.store.now();
        let cap = now + MAX_SLEEP_MS;
        let next = self.store.read(|c| {
            Ok(c.prepare_cached(
                "SELECT min(fire_at) FROM reminders WHERE fired_at IS NULL AND fire_at > ?1",
            )?
            .query_row([ticked_at], |r| r.get::<_, Option<i64>>(0))?)
        })?;
        Ok(match next {
            Some(t) => t.clamp(now, cap),
            None => cap,
        })
    }
}
