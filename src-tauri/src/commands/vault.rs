//! Vault and security commands (SPEC §11.3 "Vault and security", §9.9–§9.10).

use std::sync::LazyLock;

use emp_crypto::password::{CommonPasswords, PolicyViolation};
use emp_crypto::{ExposeSecret, KdfParams, SecretString};
use emp_store::model::{AutoLock, VaultProfile, VaultStatus};
use emp_store::{CreateOptions, Store};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, Webview};

use super::{Empty, job_sink};
use crate::autolock::LockReason;
use crate::error::{ApiError, ApiResult, ErrorCode};
use crate::jobs::JobRef;
use crate::state::{AppState, blocking};
use crate::validate;

/// Name of the workspace created with a new vault.
pub const FIRST_WORKSPACE: &str = "Personal";

fn check_password_len(field: &str, pw: &SecretString) -> ApiResult<()> {
    validate::password(field, pw.expose_secret())
}

/// Human message for the first violated password rule.
#[must_use]
pub fn violation_message(v: &PolicyViolation) -> String {
    match v {
        PolicyViolation::TooShort { min } => format!("Use at least {min} characters"),
        PolicyViolation::TooLong { max_bytes } => {
            format!("Passwords are limited to {max_bytes} bytes")
        }
        PolicyViolation::TooWeak { .. } => {
            "This password is too easy to guess. Add more words or characters".into()
        }
        PolicyViolation::Common => "This password is too common".into(),
    }
}

/// The embedded common-password Bloom filter (SPEC §9.10, `resources/common-passwords.bloom`).
///
/// Built from the NCSC "100k most used passwords" list (Have I Been Pwned top 100,000; SecLists
/// `Passwords/Common-Credentials/100k-most-used-passwords-NCSC.txt`) with
/// `cargo run -p emp-crypto --example build_common_passwords_bloom -- <list> src-tauri/resources/common-passwords.bloom 1e-6`
/// (99,839 entries, k = 20, false-positive rate 1e-6, about 350 KiB). It is compiled into the binary, so it cannot
/// be swapped or go missing next to an installed app.
static COMMON_PASSWORDS_BLOOM: &[u8] = include_bytes!("../../resources/common-passwords.bloom");

static COMMON_PASSWORDS: LazyLock<Option<CommonPasswords>> =
    LazyLock::new(
        || match CommonPasswords::from_bytes(COMMON_PASSWORDS_BLOOM) {
            Ok(f) => Some(f),
            Err(_) => {
                tracing::error!(
                    "the common-password filter is unreadable; relying on zxcvbn's list"
                );
                None
            }
        },
    );

/// The common-password filter used by `password_strength` and the new-password policy.
#[must_use]
pub fn common_passwords() -> Option<&'static CommonPasswords> {
    COMMON_PASSWORDS.as_ref()
}

/// Enforces the §9.10 password policy on a new password.
pub fn check_new_password(field: &str, pw: &SecretString) -> ApiResult<()> {
    check_password_len(field, pw)?;
    let report = emp_crypto::password::check_new_password(pw, &[], common_passwords());
    match report.violations.first() {
        None => Ok(()),
        Some(v) => Err(ApiError::invalid(field, violation_message(v))),
    }
}

/// Standard-profile parameters for this device: the calibration when available, else the fixed preset.
fn standard_kdf(state: &AppState) -> KdfParams {
    state
        .calibration()
        .map(|c| c.params)
        .filter(|p| p.validate().is_ok())
        .unwrap_or_else(uncalibrated_kdf)
}

#[cfg(desktop)]
fn uncalibrated_kdf() -> KdfParams {
    KdfParams::STANDARD
}

#[cfg(mobile)]
fn uncalibrated_kdf() -> KdfParams {
    phone_kdf(crate::platform::physical_memory())
}

/// The Standard profile on a phone that was not calibrated: the preset, or on a phone with less than 4 GB of memory
/// the largest calibration step within a sixteenth of it (§9.3), with more passes so that a guess costs as much
/// work. Phones report a little less than their advertised memory, hence the rounding up. A workspace made elsewhere
/// always opens with its own parameters, whatever this says ([`check_memory`]).
#[must_use]
pub fn phone_kdf(physical_memory: Option<u64>) -> KdfParams {
    const GIB: u64 = 1 << 30;
    let standard = KdfParams::STANDARD;
    let cap_kib = match physical_memory.map(|b| b.div_ceil(GIB)) {
        Some(gib) if gib < 4 => gib * GIB / 16 / 1024,
        _ => return standard,
    };
    let m_kib = emp_crypto::kdf::CALIBRATION_STEPS_KIB
        .into_iter()
        .find(|m| u64::from(*m) <= cap_kib)
        .unwrap_or(KdfParams::FLOOR.m_kib);
    KdfParams {
        m_kib,
        t: (standard.m_kib * standard.t).div_ceil(m_kib),
        p: standard.p,
    }
}

/// Memory to leave for the rest of the app while a key is derived.
pub const KDF_HEADROOM: u64 = 96 * 1024 * 1024;

/// Whether `params` fit in `available` bytes (`None`: the system does not say, so try).
#[must_use]
pub fn kdf_fits(params: &KdfParams, available: Option<u64>) -> bool {
    available.is_none_or(|a| params.memory_bytes().saturating_add(KDF_HEADROOM) <= a)
}

/// Fails before the password of `store` is checked with more memory than iOS allows the app, which would end the app
/// without a word. Workspaces made on a computer with the High setting need 1 GB.
#[cfg(mobile)]
pub fn check_memory(state: &AppState, store: &Store) -> ApiResult<()> {
    check_kdf_memory(&current_kdf(state, store))
}

#[cfg(mobile)]
fn check_kdf_memory(params: &KdfParams) -> ApiResult<()> {
    if kdf_fits(params, crate::platform::ios::available_memory()) {
        return Ok(());
    }
    Err(ApiError::unsupported(format!(
        "This password needs {} MB of memory to check, more than this iPhone can spare right now. Close other apps \
         and try again",
        params.memory_bytes() / (1024 * 1024)
    )))
}

/// The parameters of the current password keyslot (kept on password changes), or the Standard profile.
fn current_kdf(state: &AppState, store: &Store) -> KdfParams {
    store
        .status()
        .ok()
        .and_then(|s| s.kdf)
        .map(|k| KdfParams {
            m_kib: k.m_kib,
            t: k.t,
            p: k.p,
        })
        .filter(|p| p.validate().is_ok())
        .unwrap_or_else(|| standard_kdf(state))
}

/// The app-level fields of a status the store made: `keychainAvailable` and `lockTriggers` (as [`AppState::status`]).
fn with_keychain(state: &AppState, mut s: VaultStatus) -> VaultStatus {
    state.fill_status(&mut s);
    s
}

/// `vault_status({}) → VaultStatus`.
#[tauri::command]
pub async fn vault_status(app: AppHandle, req: Empty) -> ApiResult<VaultStatus> {
    let _ = req;
    blocking(move || app.state::<AppState>().status()).await
}

/// `vault_open_retry` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenRetryReq {
    /// Replace a key the system does not hand out: pages stay, saved API keys and sign-ins go.
    #[serde(default)]
    reset_key: bool,
}

/// `vault_open_retry({ resetKey? }) → VaultStatus`: tries again to open the workspace whose state is `unavailable`.
#[tauri::command]
pub async fn vault_open_retry(app: AppHandle, req: OpenRetryReq) -> ApiResult<VaultStatus> {
    blocking(move || {
        let state = app.state::<AppState>();
        let _guard = state.begin_unlock()?;
        state.retry_open(req.reset_key);
        state.status()
    })
    .await
}

/// `vault_create` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VaultCreateReq {
    #[serde(default)]
    password: Option<SecretString>,
    profile: VaultProfile,
    auto_lock: AutoLock,
    /// Make a new workspace although the one on this computer could not be opened (it stays where it is).
    #[serde(default)]
    start_new: bool,
}

/// `vault_create` result.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultCreated {
    status: VaultStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    recovery_words: Option<Vec<String>>,
}

/// `vault_create({ password?, profile, autoLock })`: password omitted = unencrypted vault.
#[tauri::command]
pub async fn vault_create(app: AppHandle, req: VaultCreateReq) -> ApiResult<VaultCreated> {
    req.auto_lock.validate()?;
    let password = req.password.filter(|p| !p.expose_secret().is_empty());
    if let Some(pw) = &password {
        check_new_password("password", pw)?;
    }
    blocking(move || {
        let state = app.state::<AppState>();
        match state.open_failure() {
            // Never a second workspace over one that only failed to open, unless that is what the person chose.
            Some(_) if req.start_new => {}
            Some(_) => {
                return Err(ApiError::unsupported(
                    "There is already a workspace on this computer, but it couldn’t be opened",
                ));
            }
            None if state.store_opt().is_some() => {
                return Err(ApiError::invalid("password", "Ultranote is already set up"));
            }
            None => {}
        }
        let _guard = state.begin_unlock()?;
        let kdf = match req.profile {
            VaultProfile::Standard => standard_kdf(&state),
            VaultProfile::High => KdfParams::HIGH,
        };
        #[cfg(mobile)]
        if password.is_some() {
            check_kdf_memory(&kdf)?;
        }
        let created = Store::create(
            &state.paths.data_dir,
            CreateOptions {
                password,
                kdf,
                auto_lock: req.auto_lock,
                workspace_name: Some(FIRST_WORKSPACE.to_owned()),
            },
            {
                // A new vault starts with the Getting Started tour (§6.2), as the mock's vault_create does.
                let mut o = state.store_options();
                o.starter_tour = true;
                o
            },
        )?;
        let store = created.store;
        state.install_store(store.clone())?;
        state.migrate_pending_device_settings(&store);
        state.after_unlock(&store);
        tracing::info!(
            encrypted = created.recovery_words.is_some(),
            "vault created"
        );
        Ok(VaultCreated {
            status: state.status()?,
            recovery_words: created.recovery_words.map(|w| w.to_vec()),
        })
    })
    .await
}

/// `vault_unlock` / `vault_reauth` / `vault_strengthen_kdf` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PasswordReq {
    password: SecretString,
}

/// `vault_unlock({ password }) → VaultStatus`: `BAD_PASSWORD` | `RATE_LIMITED { retryAfterMs }`.
#[tauri::command]
pub async fn vault_unlock(app: AppHandle, req: PasswordReq) -> ApiResult<VaultStatus> {
    check_password_len("password", &req.password)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.store()?;
        let _guard = state.begin_unlock()?;
        if store.is_unlocked() {
            return state.status();
        }
        let at = std::time::Instant::now();
        let encrypted = store.is_encrypted()?;
        #[cfg(mobile)]
        if encrypted {
            check_memory(&state, &store)?;
        }
        let status = if encrypted {
            store.unlock(&req.password)?
        } else {
            store.unlock_device()?
        };
        drop(req);
        let after_at = std::time::Instant::now();
        state.after_unlock(&store);
        let status = with_keychain(&state, status);
        // Timings only, for the perf spec's unlock breakdown (r5-perf-unlock): key derivation, store opening, the
        // app's own follow-up, and the whole command.
        let (kdf_ms, open_ms) = if encrypted {
            Store::last_unlock_timings()
        } else {
            (0, 0)
        };
        tracing::info!(
            kdf_ms,
            open_ms,
            after_ms = after_at.elapsed().as_millis() as u64,
            total_ms = at.elapsed().as_millis() as u64,
            "vault unlocked"
        );
        Ok(status)
    })
    .await
}

/// `vault_unlock_recovery` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UnlockRecoveryReq {
    words: Vec<String>,
    new_password: SecretString,
}

/// `vault_unlock_recovery({ words, newPassword }) → VaultStatus`.
#[tauri::command]
pub async fn vault_unlock_recovery(
    app: AppHandle,
    req: UnlockRecoveryReq,
) -> ApiResult<VaultStatus> {
    let words = zeroize::Zeroizing::new(req.words);
    if words.len() != emp_crypto::recovery::WORD_COUNT {
        return Err(ApiError::invalid("words", "the recovery key has 24 words"));
    }
    for w in words.iter() {
        validate::bounded("words", w, 32)?;
    }
    check_new_password("newPassword", &req.new_password)?;
    let new_password = req.new_password;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.store()?;
        let _guard = state.begin_unlock()?;
        let was_unlocked = store.is_unlocked();
        let kdf = current_kdf(&state, &store);
        #[cfg(mobile)]
        check_kdf_memory(&kdf)?;
        let status = store.unlock_recovery(&words, &new_password, kdf)?;
        #[cfg(mobile)]
        super::phone::password_changed(&store, Some(&new_password));
        if !was_unlocked {
            state.after_unlock(&store);
        }
        Ok(with_keychain(&state, status))
    })
    .await
}

/// `vault_lock` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LockReq {
    #[serde(default)]
    reason: Option<ManualReason>,
}

/// The only reason the UI may give.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ManualReason {
    /// Manual lock.
    Manual,
}

/// How long a manual lock waits after `vault:will-lock` before dropping the keys. The app's own lock command flushes
/// every pending save *before* it calls `vault_lock` (`src/stores/vault.ts`, `lock`), so this is only a
/// backstop for saves started elsewhere (another view's debounce firing on the event). The saves arrive as ordinary
/// commands and `lock_now` waits for commands in flight. Automatic locks use the longer
/// [`crate::state::WILL_LOCK_GRACE`].
pub const MANUAL_LOCK_GRACE: std::time::Duration = std::time::Duration::from_millis(300);

/// Set while a manual lock is in its grace period, so a second Ctrl+Shift+L (or a click on the lock indicator)
/// during it neither emits `vault:will-lock` again nor starts a second lock.
static MANUAL_LOCK_PENDING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// Clears [`MANUAL_LOCK_PENDING`] however the lock ends.
struct ManualLockPending;

impl ManualLockPending {
    /// `None` when a manual lock is already under way.
    fn begin() -> Option<Self> {
        (!MANUAL_LOCK_PENDING.swap(true, std::sync::atomic::Ordering::SeqCst)).then_some(Self)
    }
}

impl Drop for ManualLockPending {
    fn drop(&mut self) {
        MANUAL_LOCK_PENDING.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

/// `vault_lock({ reason?: 'manual' })`.
#[tauri::command]
pub async fn vault_lock(app: AppHandle, req: LockReq) -> ApiResult<()> {
    let _ = req.reason;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.store()?;
        if !store.is_encrypted()? {
            return Err(ApiError::unsupported(
                "Turn on encryption to lock Ultranote",
            ));
        }
        // A second press while the first lock is still flushing: that lock covers it.
        let Some(_pending) = ManualLockPending::begin() else {
            return Ok(());
        };
        if store.is_unlocked() {
            // Text typed just before Ctrl+Shift+L is still in the editor's autosave debounce: let the UI flush it.
            state.events.emit(
                crate::events::VAULT_WILL_LOCK,
                crate::events::LockPayload {
                    reason: LockReason::Manual,
                },
            );
            std::thread::sleep(MANUAL_LOCK_GRACE);
        }
        state.lock_now(LockReason::Manual, false)
    })
    .await
}

/// `vault_recovery_save_file` request: the 24 words the UI is showing (from `vault_create`,
/// `vault_enable_encryption`, `vault_recovery_view` or `vault_recovery_regenerate`).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecoverySaveReq {
    words: Vec<String>,
}

/// `vault_recovery_save_file` result: `saved: false` when the person closed the dialog.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoverySaved {
    saved: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_name: Option<String>,
}

/// Default file name of a saved recovery key.
pub const RECOVERY_FILE_NAME: &str = "Ultranote Recovery Key.txt";

/// The text file a recovery key is saved as: the words in a numbered 4 × 6 grid and a warning.
#[must_use]
pub fn recovery_file_text(words: &[String], created: &str) -> String {
    let mut grid = String::new();
    for row in words.chunks(4).enumerate() {
        let (r, chunk) = row;
        let mut line = String::new();
        for (c, w) in chunk.iter().enumerate() {
            let cell = format!("{:>2}. {}", r * 4 + c + 1, w);
            line.push_str(&format!("{cell:<18}"));
        }
        grid.push_str(line.trim_end());
        grid.push('\n');
    }
    format!(
        "Ultranote recovery key\n\n{grid}\nCreated {created}.\n\nIf you forget your password, choose \"Use recovery key\" on the lock screen and enter these 24 words.\nStore this somewhere safe. If you lose both your password and this key, your data can’t be recovered.\n"
    )
}

/// Checks that `words` is a complete, valid recovery key (24 words with a correct checksum) and returns its
/// canonical spelling, so only a real key can be written through `vault_recovery_save_file`. It does not compare
/// the words with this workspace's key (that copy is gone once the key is confirmed, and saving a second copy after
/// confirming must still work); the browser mock checks the same shape (`mock/commands/recoveryFile.ts`).
fn check_recovery_words(words: &[String]) -> ApiResult<emp_crypto::recovery::RecoveryWords> {
    if words.len() != emp_crypto::recovery::WORD_COUNT {
        return Err(ApiError::invalid("words", "the recovery key has 24 words"));
    }
    for w in words {
        validate::bounded("words", w, 32)?;
    }
    let key = emp_crypto::RecoveryKey::from_words(words)
        .map_err(|_| ApiError::invalid("words", "this isn’t a recovery key"))?;
    key.words()
        .map_err(|_| ApiError::invalid("words", "this isn’t a recovery key"))
}

/// `vault_recovery_save_file({ words }) → { saved, fileName? }`: asks where to save the recovery key with the
/// native save dialog and writes it there as a text file (owner-only permissions on Unix). The webview cannot
/// download files (downloads are denied, §9.13), so this is the only way the key reaches a file. On a phone the file
/// goes to the share sheet instead; `saved` is `false` when it was closed without choosing anything.
#[tauri::command]
pub async fn vault_recovery_save_file(
    app: AppHandle,
    req: RecoverySaveReq,
) -> ApiResult<RecoverySaved> {
    let typed = zeroize::Zeroizing::new(req.words);
    let words = check_recovery_words(&typed)?;
    drop(typed);
    app.state::<AppState>().session()?;
    save_recovery_file(app, words).await
}

fn recovery_text(words: &[String]) -> zeroize::Zeroizing<String> {
    let created = chrono::Local::now().format("%B %-d, %Y").to_string();
    zeroize::Zeroizing::new(recovery_file_text(words, &created))
}

#[cfg(mobile)]
async fn save_recovery_file(
    app: AppHandle,
    words: emp_crypto::recovery::RecoveryWords,
) -> ApiResult<RecoverySaved> {
    use crate::share;
    let path = blocking(move || {
        let path = share::Outbox::prepare(&share::temp_root(), RECOVERY_FILE_NAME)?;
        write_private(&path, recovery_text(&words).as_bytes())?;
        Ok(path)
    })
    .await?;
    let saved = share::offer(&app, vec![path], true).await?;
    Ok(RecoverySaved {
        saved,
        file_name: saved.then(|| RECOVERY_FILE_NAME.to_owned()),
    })
}

#[cfg(desktop)]
async fn save_recovery_file(
    app: AppHandle,
    words: emp_crypto::recovery::RecoveryWords,
) -> ApiResult<RecoverySaved> {
    let handle = app.clone();
    blocking(move || {
        use tauri_plugin_dialog::DialogExt;
        let mut b = handle
            .dialog()
            .file()
            .add_filter("Text", &["txt"])
            .set_file_name(RECOVERY_FILE_NAME)
            .set_title("Save your recovery key");
        if let Some(w) = handle.get_webview_window(crate::events::MAIN_WINDOW) {
            b = b.set_parent(&w);
        }
        let Some(fp) = b.blocking_save_file() else {
            return Ok(RecoverySaved {
                saved: false,
                file_name: None,
            });
        };
        let path = fp
            .into_path()
            .map_err(|_| ApiError::invalid("path", "unsupported location"))?;
        let path = crate::grants::canonicalize_for(&path, crate::grants::GrantMode::Write)?;
        write_private(&path, recovery_text(&words).as_bytes())?;
        tracing::info!("recovery key saved to a file");
        Ok(RecoverySaved {
            saved: true,
            file_name: path.file_name().map(|n| n.to_string_lossy().into_owned()),
        })
    })
    .await
}

/// Writes `bytes` to `path`, readable only by the owner on Unix.
fn write_private(path: &std::path::Path, bytes: &[u8]) -> ApiResult<()> {
    use std::io::Write;
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts
        .open(path)
        .map_err(|_| ApiError::new(ErrorCode::Io, "Couldn’t save the file there"))?;
    f.write_all(bytes)
        .and_then(|()| f.sync_all())
        .map_err(|_| ApiError::new(ErrorCode::Io, "Couldn’t save the file there"))?;
    Ok(())
}

/// `vault_activity_ping({})`: the UI saw input (sent at most every 30 s).
#[tauri::command]
pub async fn vault_activity_ping(state: State<'_, AppState>, req: Empty) -> ApiResult<()> {
    let _ = req;
    if state.store_opt().is_some_and(|s| s.is_unlocked()) {
        state.activity.touch(std::time::Instant::now());
    }
    Ok(())
}

/// `vault_reauth` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reauth {
    valid_until: i64,
}

/// `vault_reauth({ password }) → { validUntil }`: opens the 5-minute re-auth window.
#[tauri::command]
pub async fn vault_reauth(app: AppHandle, req: PasswordReq) -> ApiResult<Reauth> {
    check_password_len("password", &req.password)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        #[cfg(mobile)]
        if store.is_encrypted()? {
            check_memory(&state, &store)?;
        }
        let valid_until = store.reauth(&req.password)?;
        Ok(Reauth { valid_until })
    })
    .await
}

/// `vault_set_auto_lock(AutoLock) → VaultStatus`: (reauth) when `idleMinutes` is `null`.
#[tauri::command]
pub async fn vault_set_auto_lock(app: AppHandle, req: AutoLock) -> ApiResult<VaultStatus> {
    req.validate()?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        let status = store.set_auto_lock(req.clone())?;
        state.set_auto_lock_cache(req);
        // The ticker sleeps until the next auto-lock deadline: the new settings may move it sooner.
        crate::background::wake();
        Ok(with_keychain(&state, status))
    })
    .await
}

/// `vault_benchmark_kdf` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KdfBenchmark {
    #[serde(rename = "mKiB")]
    m_kib: u32,
    t: u32,
    p: u32,
    ms: u64,
}

/// `vault_benchmark_kdf({}) → { mKiB, t, p, ms }`: calibrates the Standard profile on this device (§9.3).
#[tauri::command]
pub async fn vault_benchmark_kdf(app: AppHandle, req: Empty) -> ApiResult<KdfBenchmark> {
    let _ = req;
    blocking(move || {
        // On a phone the installed memory bounds the result (§9.3), rounded up as in `phone_kdf`.
        #[cfg(mobile)]
        let memory = crate::platform::physical_memory().map(|b| b.next_multiple_of(1 << 30));
        #[cfg(desktop)]
        let memory = None;
        let c = emp_crypto::kdf::calibrate(memory)?;
        app.state::<AppState>().set_calibration(c);
        Ok(KdfBenchmark {
            m_kib: c.params.m_kib,
            t: c.params.t,
            p: c.params.p,
            ms: c.estimated_ms,
        })
    })
    .await
}

/// `vault_strengthen_kdf({ password }) → VaultStatus`: re-wraps the DEK with the Standard profile for this device.
#[tauri::command]
pub async fn vault_strengthen_kdf(app: AppHandle, req: PasswordReq) -> ApiResult<VaultStatus> {
    check_password_len("password", &req.password)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        let target = standard_kdf(&state);
        let current = current_kdf(&state, &store);
        let kdf = if current.is_weaker_than(&target) {
            target
        } else {
            current
        };
        #[cfg(mobile)]
        check_kdf_memory(&kdf)?;
        let status = store.strengthen_kdf(&req.password, kdf)?;
        Ok(with_keychain(&state, status))
    })
    .await
}

/// `vault_change_password` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChangePasswordReq {
    old_password: SecretString,
    new_password: SecretString,
}

/// `vault_change_password({ oldPassword, newPassword }) → VaultStatus`.
#[tauri::command]
pub async fn vault_change_password(
    app: AppHandle,
    req: ChangePasswordReq,
) -> ApiResult<VaultStatus> {
    check_password_len("oldPassword", &req.old_password)?;
    check_new_password("newPassword", &req.new_password)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        let kdf = current_kdf(&state, &store);
        #[cfg(mobile)]
        check_kdf_memory(&kdf)?;
        let status = store.change_password(&req.old_password, &req.new_password, kdf)?;
        #[cfg(mobile)]
        super::phone::password_changed(&store, Some(&req.new_password));
        Ok(with_keychain(&state, status))
    })
    .await
}

/// `vault_enable_encryption` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EnableEncryptionReq {
    password: SecretString,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// `vault_enable_encryption` job result.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryWordsDto {
    words: Vec<String>,
}

/// `vault_enable_encryption({ password, onEvent })` (job) ⇒ `{ recoveryWords }`.
#[tauri::command]
pub async fn vault_enable_encryption(
    webview: Webview,
    state: State<'_, AppState>,
    req: EnableEncryptionReq,
) -> ApiResult<JobRef> {
    check_new_password("password", &req.password)?;
    let store = state.session()?;
    if store.is_encrypted()? {
        return Err(ApiError::invalid("password", "Encryption is already on"));
    }
    let kdf = standard_kdf(&state);
    #[cfg(mobile)]
    check_kdf_memory(&kdf)?;
    let sink = job_sink(&webview, &req.on_event);
    let password = req.password;
    let now = store.now();
    Ok(state
        .jobs
        .spawn("vault_enable_encryption", false, now, sink, move |ctx| {
            let words = store.enable_encryption(&password, kdf, ctx)?;
            Ok(serde_json::json!({ "recoveryWords": words.to_vec() }))
        }))
}

/// `vault_disable_encryption` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DisableEncryptionReq {
    password: SecretString,
    confirm: String,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// `vault_disable_encryption({ password, confirm: 'DECRYPT', onEvent })` (reauth)(job) ⇒ `void`.
#[tauri::command]
pub async fn vault_disable_encryption(
    webview: Webview,
    state: State<'_, AppState>,
    req: DisableEncryptionReq,
) -> ApiResult<JobRef> {
    check_password_len("password", &req.password)?;
    if req.confirm != "DECRYPT" {
        return Err(ApiError::invalid("confirm", "type DECRYPT to confirm"));
    }
    let store = state.require_reauth()?;
    if !store.is_encrypted()? {
        return Err(ApiError::invalid("password", "Encryption is already off"));
    }
    let sink = job_sink(&webview, &req.on_event);
    let password = req.password;
    let now = store.now();
    Ok(state
        .jobs
        .spawn("vault_disable_encryption", false, now, sink, move |ctx| {
            store.disable_encryption(&password, ctx)?;
            #[cfg(mobile)]
            super::phone::password_changed(&store, None);
            Ok(())
        }))
}

/// `vault_recovery_view({})` (reauth) → `{ words }`: only while the key is unconfirmed.
#[tauri::command]
pub async fn vault_recovery_view(app: AppHandle, req: Empty) -> ApiResult<RecoveryWordsDto> {
    let _ = req;
    blocking(move || {
        let store = app.state::<AppState>().require_reauth()?;
        let words = store.recovery_view()?;
        Ok(RecoveryWordsDto {
            words: words.to_vec(),
        })
    })
    .await
}

/// `vault_recovery_regenerate({})` (reauth) → `{ words }`.
#[tauri::command]
pub async fn vault_recovery_regenerate(app: AppHandle, req: Empty) -> ApiResult<RecoveryWordsDto> {
    let _ = req;
    blocking(move || {
        let store = app.state::<AppState>().require_reauth()?;
        let words = store.recovery_regenerate()?;
        Ok(RecoveryWordsDto {
            words: words.to_vec(),
        })
    })
    .await
}

/// `vault_recovery_confirm` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecoveryConfirmReq {
    positions: Vec<u32>,
    words: Vec<String>,
}

/// `vault_recovery_confirm` result.
#[derive(Debug, Serialize)]
pub struct Confirmed {
    confirmed: bool,
}

/// `vault_recovery_confirm({ positions, words }) → { confirmed }` (3 words at 0-based positions).
#[tauri::command]
pub async fn vault_recovery_confirm(
    app: AppHandle,
    req: RecoveryConfirmReq,
) -> ApiResult<Confirmed> {
    let n = emp_crypto::recovery::CHALLENGE_WORDS;
    if req.positions.len() != n || req.words.len() != n {
        return Err(ApiError::invalid("words", format!("enter {n} words")));
    }
    if req
        .positions
        .iter()
        .any(|p| *p as usize >= emp_crypto::recovery::WORD_COUNT)
    {
        return Err(ApiError::invalid("positions", "position out of range"));
    }
    for w in &req.words {
        validate::bounded("words", w, 32)?;
    }
    let positions: Vec<usize> = req.positions.iter().map(|p| *p as usize).collect();
    let words = zeroize::Zeroizing::new(req.words);
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        let confirmed = store.recovery_confirm(&positions, &words)?;
        if confirmed {
            state.emit_status();
        }
        Ok(Confirmed { confirmed })
    })
    .await
}

/// A request holding only `onEvent`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct JobOnlyReq {
    /// The job channel.
    pub on_event: tauri::ipc::JavaScriptChannelId,
}

/// `vault_integrity_check({ onEvent })` (job) ⇒ `{ ok, damaged, msetMismatch }`.
#[tauri::command]
pub async fn vault_integrity_check(
    webview: Webview,
    state: State<'_, AppState>,
    req: JobOnlyReq,
) -> ApiResult<JobRef> {
    let store = state.session()?;
    let sink = job_sink(&webview, &req.on_event);
    let now = store.now();
    let app = webview.app_handle().clone();
    Ok(state
        .jobs
        .spawn("vault_integrity_check", true, now, sink, move |ctx| {
            let report = store.integrity_check(ctx)?;
            app.state::<AppState>().emit_status();
            Ok(report)
        }))
}

/// `vault_integrity_reseal({})` (reauth).
#[tauri::command]
pub async fn vault_integrity_reseal(app: AppHandle, req: Empty) -> ApiResult<()> {
    let _ = req;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.require_reauth()?;
        store.integrity_reseal()?;
        state.emit_status();
        Ok(())
    })
    .await
}

/// A `{ limit }` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LimitReq {
    limit: u32,
}

/// `security_log({ limit }) → { at, event }[]`.
#[tauri::command]
pub async fn security_log(
    app: AppHandle,
    req: LimitReq,
) -> ApiResult<Vec<emp_store::model::SecurityLogEntry>> {
    let limit = validate::limit("limit", req.limit, validate::MAX_LIST)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        Ok(store.security_log(limit)?)
    })
    .await
}

/// `password_strength({ password }) → { score, crackTime, warning?, suggestions, common }`.
#[tauri::command]
pub async fn password_strength(
    req: PasswordReq,
) -> ApiResult<emp_crypto::password::PasswordStrength> {
    check_password_len("password", &req.password)?;
    blocking(move || {
        emp_crypto::password::password_strength(&req.password, &[], common_passwords()).map_err(
            |e| {
                let mut err = ApiError::from(e);
                if err.code == ErrorCode::TooLarge {
                    err = err.with_field("password");
                }
                err
            },
        )
    })
    .await
}

/// `password_generate` result.
#[derive(Serialize)]
pub struct Generated {
    passphrase: String,
    bits: f64,
}

/// `password_generate({}) → { passphrase, bits }`: 5 EFF long-list words, random separator.
#[tauri::command]
pub async fn password_generate(req: Empty) -> ApiResult<Generated> {
    let _ = req;
    let g = emp_crypto::password::generate_passphrase()?;
    Ok(Generated {
        passphrase: g.passphrase.to_string(),
        bits: (g.bits * 10.0).round() / 10.0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_phone_gets_the_standard_work_factor_within_its_memory() {
        const GIB: u64 = 1 << 30;
        let standard = KdfParams::STANDARD;
        // 4 GB and up (an iPhone reports a little less than it is sold with), or unknown: the preset itself.
        for memory in [None, Some(8 * GIB), Some(4 * GIB), Some(3_900_000_000)] {
            assert_eq!(phone_kdf(memory), standard, "{memory:?}");
        }
        // Less memory, more passes: never less work than Standard, always accepted on every device.
        for (gib, m_kib, t) in [(3, 196_608, 4), (2, 131_072, 6), (1, 65_536, 12)] {
            let p = phone_kdf(Some(gib * GIB - GIB / 8));
            assert_eq!((p.m_kib, p.t, p.p), (m_kib, t, 4), "{gib} GB");
            assert!(p.validate().is_ok());
            assert!(p.memory_bytes() <= gib * GIB / 16);
            assert!(u64::from(p.m_kib) * u64::from(p.t) >= 262_144 * 3);
        }
    }

    #[test]
    fn a_key_derivation_that_would_end_the_app_is_refused() {
        const MIB: u64 = 1 << 20;
        // A workspace made with High on a computer, on a phone that lets the app use 1 GB, 1.4 GB.
        assert!(!kdf_fits(&KdfParams::HIGH, Some(1024 * MIB)));
        assert!(kdf_fits(&KdfParams::HIGH, Some(1400 * MIB)));
        assert!(kdf_fits(&KdfParams::STANDARD, Some(400 * MIB)));
        assert!(!kdf_fits(&KdfParams::STANDARD, Some(300 * MIB)));
        // The simulator (and any system that does not say) just tries.
        assert!(kdf_fits(&KdfParams::HIGH, None));
    }

    #[test]
    fn a_second_manual_lock_during_the_grace_is_absorbed() {
        let first = ManualLockPending::begin().expect("no lock under way");
        assert!(
            ManualLockPending::begin().is_none(),
            "a second press while the first lock flushes must not lock (or emit will-lock) again"
        );
        drop(first);
        assert!(ManualLockPending::begin().is_some());
    }

    #[test]
    fn rejects_weak_new_passwords() {
        let weak: SecretString = "password".to_owned().into();
        let e = check_new_password("password", &weak).unwrap_err();
        assert_eq!(e.code, ErrorCode::Invalid);
        assert_eq!(e.details.unwrap().field.as_deref(), Some("password"));
        let strong: SecretString = "plinth-ocelot-marzipan-quaver-87".to_owned().into();
        assert!(check_new_password("password", &strong).is_ok());
        let empty: SecretString = String::new().into();
        assert!(check_password_len("password", &empty).is_err());
    }

    #[test]
    fn common_password_filter_is_embedded() {
        let f = common_passwords().expect("bloom filter parses");
        for pw in ["123456", "password", "qwerty", "iloveyou", "Password1"] {
            assert!(f.contains(pw), "{pw}");
        }
        assert!(!f.contains("plinth-ocelot-marzipan-quaver-87"));
        // A list entry of 10+ characters is reported as common and rejected by the policy.
        let listed: SecretString = "1q2w3e4r5t6y".to_owned().into();
        assert!(f.contains("1q2w3e4r5t6y"));
        let e = check_new_password("password", &listed).unwrap_err();
        assert_eq!(e.code, ErrorCode::Invalid);
        let s = emp_crypto::password::password_strength(&listed, &[], common_passwords()).unwrap();
        assert!(s.common);
    }

    #[test]
    fn violation_messages_are_friendly() {
        assert_eq!(
            violation_message(&PolicyViolation::TooShort { min: 10 }),
            "Use at least 10 characters"
        );
        assert!(violation_message(&PolicyViolation::Common).contains("common"));
    }

    #[test]
    fn create_request_shape() {
        let r: VaultCreateReq = serde_json::from_value(serde_json::json!({
            "profile": "standard",
            "autoLock": { "idleMinutes": 15, "onSleep": true, "onScreenLock": true, "onBlurMinutes": null, "maxSessionHours": null }
        }))
        .unwrap();
        assert!(r.password.is_none());
        assert!(
            serde_json::from_value::<VaultCreateReq>(serde_json::json!({
                "profile": "standard", "autoLock": {}, "extra": 1
            }))
            .is_err()
        );
    }

    #[test]
    fn recovery_file_accepts_only_a_real_key() {
        let key = emp_crypto::RecoveryKey::generate().unwrap();
        let words: Vec<String> = key.words().unwrap().to_vec();
        let checked = check_recovery_words(&words).unwrap();
        assert_eq!(checked.as_slice(), words.as_slice());
        // Upper case is accepted and written in the canonical spelling.
        let upper: Vec<String> = words.iter().map(|w| w.to_uppercase()).collect();
        assert_eq!(
            check_recovery_words(&upper).unwrap().as_slice(),
            words.as_slice()
        );
        // Wrong count, unknown words and a bad checksum are refused.
        assert!(check_recovery_words(&words[..23]).is_err());
        let mut junk = words.clone();
        junk[3] = "notaword".into();
        assert!(check_recovery_words(&junk).is_err());
        let arbitrary: Vec<String> = (0..24).map(|_| "abandon".to_owned()).collect();
        assert!(check_recovery_words(&arbitrary).is_err());
    }

    #[test]
    fn recovery_file_lists_every_word_in_order() {
        let words: Vec<String> = (1..=24).map(|i| format!("w{i}")).collect();
        let text = recovery_file_text(&words, "November 27, 2026");
        assert!(text.starts_with("Ultranote recovery key\n\n 1. w1"));
        assert_eq!(text.lines().filter(|l| l.contains(". w")).count(), 6);
        let mut last = 0;
        for w in &words {
            let at = text
                .find(&format!(". {w} "))
                .or_else(|| text.find(&format!(". {w}\n")))
                .unwrap();
            assert!(at > last);
            last = at;
        }
        assert!(text.contains("Created November 27, 2026."));
        assert!(text.contains("can’t be recovered"));
    }

    #[test]
    fn lock_request_accepts_only_manual() {
        assert!(serde_json::from_value::<LockReq>(serde_json::json!({})).is_ok());
        assert!(
            serde_json::from_value::<LockReq>(serde_json::json!({ "reason": "manual" })).is_ok()
        );
        assert!(
            serde_json::from_value::<LockReq>(serde_json::json!({ "reason": "idle" })).is_err()
        );
    }
}
