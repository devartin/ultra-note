//! The Mac's menu bar: Tauri's standard menus (they carry Cut, Copy, Paste, Hide, Quit) plus the app's own commands,
//! where Mac users look for them. An item sends the palette command of its id to the page (`menu:command`), which runs it
//! as the palette does. The page handles the keys itself, so the items show none: one key would otherwise act twice.

use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, Wry};

use crate::events;
use crate::state::AppState;

/// Palette command and text, by menu. The first menu is the app's own.
pub const ITEMS: &[(&str, &[(&str, &str)])] = &[
    (
        "",
        &[
            ("settings.open", "Settings…"),
            ("vault.lock", "Lock Ultranote"),
        ],
    ),
    (
        "File",
        &[
            ("page.new", "New Document"),
            ("sheet.new", "New Spreadsheet"),
            ("project.new", "New Project"),
            ("import.open", "Import…"),
        ],
    ),
    (
        "View",
        &[
            ("sidebar.toggle", "Hide or Show Sidebar"),
            ("zoom.in", "Zoom In"),
            ("zoom.out", "Zoom Out"),
            ("zoom.reset", "Actual Size"),
        ],
    ),
    (
        "Go",
        &[
            ("palette.pages", "Find a Page…"),
            ("go.home", "Home"),
            ("go.calendar", "Calendar"),
            ("nav.back", "Back"),
            ("nav.forward", "Forward"),
        ],
    ),
    ("Help", &[("shortcuts.open", "Keyboard Shortcuts")]),
];

/// Adds the items to the standard menu and shows it.
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let menu = Menu::default(app)?;
    let items = |list: &[(&str, &str)]| -> tauri::Result<Vec<MenuItem<Wry>>> {
        list.iter()
            .map(|(id, text)| MenuItem::with_id(app, *id, *text, true, None::<&str>))
            .collect()
    };
    let line = PredefinedMenuItem::separator(app)?;
    let mut menus: Vec<Submenu<Wry>> = menu
        .items()?
        .iter()
        .filter_map(|m| m.as_submenu().cloned())
        .collect();
    if !menus.is_empty() {
        // The app's menu begins with About and a line.
        let own = menus.remove(0);
        let made = items(ITEMS[0].1)?;
        let mut refs: Vec<&dyn IsMenuItem<Wry>> = made.iter().map(|i| i as _).collect();
        refs.push(&line);
        own.insert_items(&refs, 2)?;
    }
    for (name, list) in &ITEMS[1..] {
        let made = items(list)?;
        let mut refs: Vec<&dyn IsMenuItem<Wry>> = made.iter().map(|i| i as _).collect();
        match menus.iter().find(|m| m.text().is_ok_and(|t| t == *name)) {
            Some(m) => {
                if !m.items()?.is_empty() {
                    refs.push(&line);
                }
                m.insert_items(&refs, 0)?;
            }
            None => {
                let at = menu.items()?.len().saturating_sub(2);
                menu.insert(&Submenu::with_items(app, *name, true, &refs)?, at)?;
            }
        }
    }
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        let id = event.id().as_ref();
        if ITEMS
            .iter()
            .any(|(_, list)| list.iter().any(|(i, _)| *i == id))
        {
            // The window may be closed (it is hidden then): the command shows in it.
            crate::focus_main(app);
            app.state::<AppState>()
                .events
                .emit(events::MENU_COMMAND, serde_json::json!({ "id": id }));
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_item_is_a_command_of_the_page() {
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/app/commands.ts");
        let Ok(ts) = std::fs::read_to_string(root) else {
            return;
        };
        for (id, text) in ITEMS.iter().flat_map(|(_, list)| list.iter()) {
            assert!(
                ts.contains(&format!("id: '{id}'")),
                "{text}: no command {id}"
            );
        }
    }
}
