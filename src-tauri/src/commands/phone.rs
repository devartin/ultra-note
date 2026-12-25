//! Commands that only the phone app has (docs/design/IPHONE.md §5.4). They are listed in
//! [`super::PHONE_COMMANDS`], not in [`super::ALL_COMMANDS`]: a desktop build has neither the handlers nor the
//! permissions.

use emp_crypto::{ExposeSecret, SecretString};
use emp_store::Store;
use emp_store::model::VaultStatus;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use super::Empty;
use super::app::{SavePurpose, sanitize_file_name};
use crate::error::{ApiError, ApiResult, ErrorCode};
use crate::grants::{self, FileGrant, GrantMode, GrantPurpose};
use crate::platform::ios::{self, Biometry};
use crate::share::{self, Outbox};
use crate::state::{AppState, blocking};
use crate::{biometric, validate};

// ───────────────────────────────────────────────────────────────────────────── Face ID, Touch ID

/// `vault_biometric` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiometricStatus {
    /// `face`, `touch`, or `none` when it cannot be used now.
    kind: &'static str,
    /// It opens this workspace.
    enabled: bool,
}

fn vault_id(store: &Store) -> ApiResult<String> {
    store
        .status()?
        .vault_id
        .ok_or_else(|| ApiError::internal("vault id"))
}

fn biometric_status(store: Option<&Store>) -> ApiResult<BiometricStatus> {
    let kind = match ios::biometry() {
        Some(Biometry::Face) => "face",
        Some(Biometry::Touch) => "touch",
        None => "none",
    };
    let on = match store {
        Some(store) => biometric::is_on(&vault_id(store)?),
        None => false,
    };
    Ok(BiometricStatus {
        kind,
        enabled: on && kind != "none",
    })
}

/// `vault_biometric({}) → { kind, enabled }`. Works while locked; never asks for a face.
#[tauri::command]
pub async fn vault_biometric(app: AppHandle, req: Empty) -> ApiResult<BiometricStatus> {
    let _ = req;
    blocking(move || biometric_status(app.state::<AppState>().store_opt().as_ref())).await
}

/// `vault_biometric_set` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BiometricSetReq {
    enabled: bool,
    #[serde(default)]
    password: Option<SecretString>,
}

/// `vault_biometric_set({ enabled, password? }) → { kind, enabled }`: turning it on needs the workspace password, which
/// is checked first (`BAD_PASSWORD`, with the usual backoff).
#[tauri::command]
pub async fn vault_biometric_set(
    app: AppHandle,
    req: BiometricSetReq,
) -> ApiResult<BiometricStatus> {
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let id = vault_id(&store)?;
        if !req.enabled {
            biometric::forget(&id);
            return biometric_status(Some(&store));
        }
        if !store.is_encrypted()? {
            return Err(ApiError::unsupported("Set a password first"));
        }
        if ios::biometry().is_none() {
            return Err(ApiError::unsupported(
                "Set up Face ID or Touch ID in the iPhone’s Settings first",
            ));
        }
        let password = req
            .password
            .filter(|p| !p.expose_secret().is_empty())
            .ok_or_else(|| ApiError::invalid("password", "Enter your password"))?;
        validate::password("password", password.expose_secret())?;
        super::vault::check_memory(&app.state::<AppState>(), &store)?;
        store.reauth(&password)?;
        biometric::remember(&id, password.expose_secret().as_bytes())?;
        tracing::info!("biometric unlock turned on");
        biometric_status(Some(&store))
    })
    .await
}

/// `vault_unlock_biometric({}) → VaultStatus`: iOS asks for a face or finger. `CANCELLED` when the person backs out,
/// `AUTH_REQUIRED` when the password has to be typed.
#[tauri::command]
pub async fn vault_unlock_biometric(app: AppHandle, req: Empty) -> ApiResult<VaultStatus> {
    let _ = req;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.store()?;
        if store.is_unlocked() {
            return state.status();
        }
        let id = vault_id(&store)?;
        if !biometric::is_on(&id) {
            return Err(ApiError::unsupported("Biometric unlock is off"));
        }
        let _guard = state.begin_unlock()?;
        super::vault::check_memory(&state, &store)?;
        let secret = biometric::recall(&id)?;
        let password = std::str::from_utf8(&secret)
            .map(|s| SecretString::from(s.to_owned()))
            .map_err(|_| {
                biometric::forget(&id);
                biometric::changed()
            })?;
        drop(secret);
        if let Err(e) = store.unlock(&password) {
            let e = ApiError::from(e);
            // The password was changed without this item being told (it is, by every command that changes it).
            if e.code == ErrorCode::BadPassword {
                biometric::forget(&id);
                return Err(biometric::changed());
            }
            return Err(e);
        }
        state.after_unlock(&store);
        tracing::info!("vault unlocked with biometrics");
        state.status()
    })
    .await
}

/// The workspace password is now `password` (`None`: there is none any more). Keeps biometric unlock working after a
/// change, and turns it off when it no longer has a purpose.
pub fn password_changed(store: &Store, password: Option<&SecretString>) {
    let Ok(id) = vault_id(store) else {
        return;
    };
    if !biometric::is_on(&id) {
        return;
    }
    match password {
        Some(p) => {
            if let Err(e) = biometric::remember(&id, p.expose_secret().as_bytes()) {
                tracing::warn!(
                    code = e.code.as_str(),
                    "biometric unlock is off after a password change"
                );
            }
        }
        None => biometric::forget(&id),
    }
}

// ───────────────────────────────────────────────────────────────────────────── haptics

/// `phone_haptic` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HapticReq {
    kind: ios::Haptic,
}

/// `phone_haptic({ kind: 'press' | 'tick' | 'success' | 'warning' })`.
#[tauri::command]
pub async fn phone_haptic(app: AppHandle, req: HapticReq) -> ApiResult<()> {
    app.run_on_main_thread(move || ios::haptic(req.kind))?;
    Ok(())
}

// ───────────────────────────────────────────────────────────────────────────── sharing files

/// `phone_export_grant` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExportGrantReq {
    purpose: SavePurpose,
    suggested_name: String,
}

/// `phone_export_grant({ purpose: 'backup' | 'export', suggestedName }) → FileGrant`: where an export or backup command
/// may write. Pass the same `grantId` to `phone_share` when that command has finished.
#[tauri::command]
pub async fn phone_export_grant(app: AppHandle, req: ExportGrantReq) -> ApiResult<FileGrant> {
    validate::title("suggestedName", &req.suggested_name)?;
    blocking(move || {
        let state = app.state::<AppState>();
        state.session()?;
        let name = sanitize_file_name(&req.suggested_name);
        let path = Outbox::prepare(&share::temp_root(), &name)?;
        let path = grants::canonicalize_for(&path, GrantMode::Write)?;
        let grant = state.grants.issue(
            path.clone(),
            GrantPurpose::from(req.purpose),
            GrantMode::Write,
        )?;
        state.outbox.track(&grant.grant_id, path);
        Ok(grant)
    })
    .await
}

/// `phone_share` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShareReq {
    grant_id: String,
}

/// `phone_share` result.
#[derive(Debug, Serialize)]
pub struct Shared {
    shared: bool,
}

/// `phone_share({ grantId }) → { shared }`: offers a finished export to the share sheet and deletes it when the sheet
/// closes. `shared` is `false` when the person closed the sheet without choosing anything; export again to retry.
#[tauri::command]
pub async fn phone_share(app: AppHandle, req: ShareReq) -> ApiResult<Shared> {
    validate::grant_id("grantId", &req.grant_id)?;
    let file = {
        let state = app.state::<AppState>();
        state.session()?;
        state.outbox.take(&req.grant_id)?
    };
    let shared = share::offer(&app, vec![file], true).await?;
    Ok(Shared { shared })
}
