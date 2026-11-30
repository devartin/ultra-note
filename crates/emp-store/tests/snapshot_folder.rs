//! Snapshot folder choice and automatic snapshots of unencrypted workspaces (Ultranote 1.0 brief §2.4 "Backups &
//! data"): a chosen folder receives new snapshots; snapshots in the data folder and in folders chosen earlier stay
//! where they are and keep being listed, verified and found (retention only prunes where new snapshots go); an
//! unreachable folder falls back to the vault directory; vault settings validation rejects bad zones; the vault
//! directories on this computer are described without opening them.

mod common;

use common::*;
use emp_crypto::KdfParams;
use emp_store::NoProgress;

#[test]
fn chosen_folder_receives_snapshots_and_lists_with_local_ones() {
    for encrypted in [true, false] {
        let e = env(encrypted);
        e.page(None, "Folder snapshots");
        if !encrypted {
            e.store
                .set_backup_password(Some(pw("backup password 1")))
                .unwrap();
        }
        // One snapshot in the vault directory first.
        let local = e
            .store
            .snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
            .unwrap();
        assert!(e.store.snapshot_folder().unwrap().is_none());

        // Choose a folder: new snapshots go to a per-vault subfolder of it.
        let chosen = tempfile::tempdir().unwrap();
        let dir = e.store.set_snapshot_folder(Some(chosen.path())).unwrap();
        assert!(dir.starts_with(chosen.path()));
        assert!(
            dir.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("Ultranote snapshots ")
        );
        assert_eq!(
            e.store.snapshot_folder().unwrap().as_deref(),
            Some(dir.as_path())
        );
        let (target, in_folder) = e.store.snapshot_target().unwrap();
        assert!(in_folder);
        assert_eq!(target, dir);

        // A day later (retention keeps one snapshot per day).
        e.advance(86_400_000);
        let remote = e
            .store
            .snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
            .unwrap();
        assert!(dir.join(format!("{remote}.empsnap")).is_file());
        let list = e.store.snapshot_list().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, remote);
        assert_eq!(list[0].location, "folder");
        assert_eq!(list[1].id, local);
        assert_eq!(list[1].location, "local");
        // Both verify through the same lookup.
        assert!(e.store.snapshot_verify(&remote, &NoProgress).unwrap());
        assert!(e.store.snapshot_verify(&local, &NoProgress).unwrap());

        // Retention prunes only where new snapshots go: 9 more daily snapshots keep at most 7 daily in the folder,
        // and the one in the data folder stays.
        for _ in 0..9 {
            e.advance(86_400_000);
            e.store
                .snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
                .unwrap();
        }
        let list = e.store.snapshot_list().unwrap();
        let in_folder = list.iter().filter(|s| s.location == "folder").count();
        assert!((7..=8).contains(&in_folder), "{in_folder}");
        assert!(list.iter().any(|s| s.id == local && s.location == "local"));

        // Back to the default location: new snapshots land in the vault directory; the folder's snapshots stay
        // listed (as an earlier folder) and can still be verified and found for a restore.
        let folder_ids: Vec<String> = list
            .iter()
            .filter(|s| s.location == "folder")
            .map(|s| s.id.clone())
            .collect();
        let default_dir = e.store.set_snapshot_folder(None).unwrap();
        assert!(e.store.snapshot_folder().unwrap().is_none());
        assert_eq!(
            e.store.snapshot_earlier_folders().unwrap(),
            vec![dir.clone()]
        );
        let list = e.store.snapshot_list().unwrap();
        for id in &folder_ids {
            let s = list
                .iter()
                .find(|s| &s.id == id)
                .expect("folder snapshot listed");
            assert_eq!(s.location, "earlier");
        }
        assert!(
            e.store
                .snapshot_verify(&folder_ids[0], &NoProgress)
                .unwrap()
        );
        assert!(
            e.store
                .snapshot_path(&folder_ids[0])
                .unwrap()
                .starts_with(&dir)
        );
        e.advance(86_400_000);
        let back = e
            .store
            .snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
            .unwrap();
        assert!(default_dir.join(format!("{back}.empsnap")).is_file());
        // A second snapshot the same day replaces the first one there (daily retention), and nothing else.
        e.advance(60_000);
        let again = e
            .store
            .snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
            .unwrap();
        let list = e.store.snapshot_list().unwrap();
        assert!(list.iter().any(|s| s.id == again));
        assert!(
            list.iter().any(|s| s.id == local),
            "the first local snapshot is a different day"
        );
        assert_eq!(
            list.iter().filter(|s| s.location == "earlier").count(),
            folder_ids.len()
        );

        // A second folder: the first one stays listed too.
        let second = tempfile::tempdir().unwrap();
        let dir2 = e.store.set_snapshot_folder(Some(second.path())).unwrap();
        e.advance(86_400_000);
        let in_second = e
            .store
            .snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
            .unwrap();
        assert!(dir2.join(format!("{in_second}.empsnap")).is_file());
        let list = e.store.snapshot_list().unwrap();
        assert_eq!(list[0].id, in_second);
        assert_eq!(list[0].location, "folder");
        assert!(
            folder_ids
                .iter()
                .all(|id| list.iter().any(|s| &s.id == id && s.location == "earlier"))
        );
        assert!(list.iter().any(|s| s.id == again && s.location == "local"));
        // Choosing the first folder again makes it current, not earlier.
        let dir1 = e.store.set_snapshot_folder(Some(chosen.path())).unwrap();
        assert_eq!(dir1, dir);
        assert_eq!(
            e.store.snapshot_earlier_folders().unwrap(),
            vec![dir2.clone()]
        );
        let list = e.store.snapshot_list().unwrap();
        assert!(
            list.iter()
                .any(|s| s.id == in_second && s.location == "earlier")
        );
        assert!(
            folder_ids
                .iter()
                .all(|id| list.iter().any(|s| &s.id == id && s.location == "folder"))
        );
        // An earlier folder that is gone is skipped, not an error.
        drop(second);
        assert!(e.store.snapshot_list().is_ok());
    }
}

#[test]
fn a_restored_copy_never_writes_to_or_prunes_the_original_folder() {
    let e = env(true);
    e.page(None, "Original");
    let chosen = tempfile::tempdir().unwrap();
    let dir = e.store.set_snapshot_folder(Some(chosen.path())).unwrap();
    let first = e
        .store
        .snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
        .unwrap();
    // Restore that snapshot into a new vault directory, as the app does (`vaults/restored-<ms>`).
    let target = e.dir.path().join("vaults").join("restored-1790000000001");
    let dk = emp_store::FileDeviceKeyStore::new(e.dir.path().join("device.key"));
    emp_store::backup::restore::restore_backup(
        &e.store.snapshot_path(&first).unwrap(),
        &target,
        &emp_store::backup::restore::RestoreCredentials {
            password: Some(pw(PASSWORD)),
            ..Default::default()
        },
        &dk,
        T0,
        &NoProgress,
    )
    .unwrap();
    let copy = emp_store::Store::open(&target, e.opts()).unwrap();
    copy.unlock(&pw(PASSWORD)).unwrap();
    // Same vault id, but the original's folder is not the copy's: listed as earlier, new snapshots go elsewhere.
    assert!(copy.snapshot_folder().unwrap().is_none());
    let listed = copy.snapshot_list().unwrap();
    assert!(
        listed
            .iter()
            .any(|s| s.id == first && s.location == "earlier")
    );
    e.advance(60_000);
    let own = copy
        .snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
        .unwrap();
    assert!(
        target
            .join("snapshots")
            .join(format!("{own}.empsnap"))
            .is_file()
    );
    assert!(
        dir.join(format!("{first}.empsnap")).is_file(),
        "the copy pruned the original's backup"
    );
    // Choosing the same folder gives the copy a subfolder of its own.
    let copy_dir = copy.set_snapshot_folder(Some(chosen.path())).unwrap();
    assert_ne!(copy_dir, dir);
    assert!(
        copy_dir
            .to_string_lossy()
            .ends_with("restored-1790000000001")
    );
    e.advance(60_000);
    copy.snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
        .unwrap();
    assert!(dir.join(format!("{first}.empsnap")).is_file());
    assert!(
        copy.snapshot_list()
            .unwrap()
            .iter()
            .any(|s| s.id == first && s.location == "earlier")
    );
    // The original keeps its own folder.
    assert_eq!(
        e.store.snapshot_folder().unwrap().as_deref(),
        Some(dir.as_path())
    );
    copy.close().unwrap();
    let info = emp_store::backup::vaults::describe(&target).unwrap();
    assert_eq!(info.restored_at, Some(1_790_000_000_001));
    assert!(info.encrypted);
}

#[test]
fn vault_directories_are_described_without_opening_them() {
    for encrypted in [true, false] {
        let e = env(encrypted);
        e.page(None, "Described");
        let info = emp_store::backup::vaults::describe(&e.vault_dir()).unwrap();
        assert_eq!(info.encrypted, encrypted);
        assert_eq!(info.created_day.as_deref().map(str::len), Some(10));
        assert!(info.restored_at.is_none());
        assert!(info.modified_at.is_some());
        let missing = e.dir.path().join("vaults").join("restored-1790000000000");
        assert!(emp_store::backup::vaults::describe(&missing).is_err());
    }
}

#[test]
fn unreachable_folder_falls_back_and_bad_folders_are_refused() {
    let e = env(true);
    e.page(None, "Fallback");
    let chosen = tempfile::tempdir().unwrap();
    let mount = chosen.path().join("nas");
    std::fs::create_dir(&mount).unwrap();
    e.store.set_snapshot_folder(Some(&mount)).unwrap();
    // The share goes away: snapshots continue in the vault directory.
    std::fs::remove_dir_all(&mount).unwrap();
    let (target, in_folder) = e.store.snapshot_target().unwrap();
    assert!(!in_folder);
    let id = e
        .store
        .snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
        .unwrap();
    assert!(target.join(format!("{id}.empsnap")).is_file());
    assert_eq!(e.store.snapshot_list().unwrap().len(), 1);

    // A missing or relative folder is refused.
    assert_eq!(
        e.store
            .set_snapshot_folder(Some(&chosen.path().join("missing")))
            .unwrap_err()
            .code(),
        "INVALID"
    );
    assert!(
        e.store
            .set_snapshot_folder(Some(std::path::Path::new("relative/dir")))
            .is_err()
    );
}

#[test]
fn plaintext_snapshots_need_and_use_the_backup_password() {
    let e = env(false);
    e.page(None, "Plain");
    assert!(!e.store.has_backup_password().unwrap());
    assert_eq!(
        e.store
            .snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
            .unwrap_err()
            .code(),
        "UNSUPPORTED"
    );
    // Too short.
    assert!(e.store.set_backup_password(Some(pw("short"))).is_err());
    e.store
        .set_backup_password(Some(pw("a long backup password")))
        .unwrap();
    assert!(e.store.has_backup_password().unwrap());
    let id = e
        .store
        .snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
        .unwrap();
    assert!(e.store.snapshot_verify(&id, &NoProgress).unwrap());
    // Clearing it stops automatic snapshots again.
    e.store.set_backup_password(None).unwrap();
    assert!(!e.store.has_backup_password().unwrap());
    assert!(
        e.store
            .snapshot_now(KdfParams::INSECURE_TEST, &NoProgress)
            .is_err()
    );
}

#[test]
fn vault_settings_reject_unknown_time_zones() {
    let e = env(false);
    let ok = e
        .store
        .settings_set_vault(
            &serde_json::json!({ "timezone": "Europe/Lisbon", "locale": "pt-PT", "weekStart": 1 }),
        )
        .unwrap();
    assert_eq!(ok.timezone, "Europe/Lisbon");
    assert!(!ok.region_is_untouched());
    let err = e
        .store
        .settings_set_vault(&serde_json::json!({ "timezone": "Nowhere/Land" }))
        .unwrap_err();
    assert_eq!(err.code(), "INVALID");
    assert_eq!(e.store.vault_settings().unwrap().timezone, "Europe/Lisbon");
    // Device defaults: graphite.
    assert_eq!(e.store.device_settings().unwrap().accent, "graphite");
}
