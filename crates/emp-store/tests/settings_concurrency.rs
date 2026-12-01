//! Settings patches sent at the same time all land (Ultranote 1.0 brief §2.4: every setting persists). The app sends
//! each change as its own `settings_set_*` call, and Tauri runs them on separate threads: picking a theme and then an
//! accent in quick succession used to read the same old settings twice, so the later write dropped the other change.

mod common;

use std::thread;

use common::*;
use serde_json::json;

#[test]
fn concurrent_device_patches_all_land() {
    let e = env(false);
    let accents = ["iris", "ocean", "jade", "amber", "ruby", "orchid"];
    for round in 0..6 {
        let theme = if round % 2 == 0 { "dark" } else { "light" };
        let accent = accents[round % accents.len()];
        let size = if round % 2 == 0 { "l" } else { "s" };
        let patches = [
            json!({ "theme": theme }),
            json!({ "accent": accent }),
            json!({ "textSize": size }),
        ];
        thread::scope(|sc| {
            for p in &patches {
                let store = e.store.clone();
                sc.spawn(move || store.settings_set_device(p).unwrap());
            }
        });
        let d = e.store.device_settings().unwrap();
        assert_eq!(
            (d.theme.as_str(), d.accent.as_str(), d.text_size.as_str()),
            (theme, accent, size),
            "round {round}"
        );
    }
}

#[test]
fn concurrent_vault_patches_all_land() {
    for encrypted in [false, true] {
        let e = env(encrypted);
        for round in 0..6 {
            let name = format!("Name {round}");
            let currency = if round % 2 == 0 { "EUR" } else { "GBP" };
            let week = if round % 2 == 0 { 1 } else { 0 };
            let patches = [
                json!({ "profileName": name }),
                json!({ "baseCurrency": currency }),
                json!({ "weekStart": week }),
                json!({ "snapshots": { "keepDaily": 3 + round } }),
            ];
            thread::scope(|sc| {
                for p in &patches {
                    let store = e.store.clone();
                    sc.spawn(move || store.settings_set_vault(p).unwrap());
                }
            });
            let v = e.store.vault_settings().unwrap();
            assert_eq!(v.profile_name, name, "round {round}");
            assert_eq!(v.base_currency, currency, "round {round}");
            assert_eq!(v.week_start, week, "round {round}");
            assert_eq!(v.snapshots.keep_daily as usize, 3 + round, "round {round}");
        }
    }
}
