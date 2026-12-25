//! Unlocking an encrypted workspace with Face ID or Touch ID (docs/design/IPHONE.md N4). Phone builds only.
//!
//! The secret that opens the workspace is a keychain item that iOS itself guards:
//! * `biometryCurrentSet`: the Secure Enclave releases it only after a live match, and forgets it when a face or finger
//!   is added or removed;
//! * `WhenPasscodeSetThisDeviceOnly`: it never leaves this iPhone (no backup, no iCloud Keychain) and is gone when the
//!   passcode is turned off.
//!
//! So there is no yes-or-no answer in this process that could be faked, and nothing about it is in the workspace or its
//! backups. A second, unguarded item only records that biometric unlock is on, because looking at the guarded one
//! would ask for a face.
//!
//! **The secret is the workspace password.** The store can only be opened with a password or the recovery words. Once
//! it can be opened with a wrapped key ([IPHONE.md N4] asks for that; it needs a small addition to `emp-store`), only
//! what [`remember`] is given changes, and unlocking no longer waits for the key derivation.

use security_framework::access_control::{ProtectionMode, SecAccessControl};
use security_framework::passwords::{
    AccessControlOptions, PasswordOptions, delete_generic_password, get_generic_password,
    set_generic_password, set_generic_password_options,
};
use zeroize::Zeroizing;

use crate::error::{ApiError, ApiResult, ErrorCode};
use crate::keychain::SERVICE;
use crate::platform::ios::{BiometricError, read_with_biometrics};

const ERR_ITEM_NOT_FOUND: i32 = -25_300;

fn secret_account(vault_id: &str) -> String {
    format!("biometric-secret/{vault_id}")
}

fn marker_account(vault_id: &str) -> String {
    format!("biometric-on/{vault_id}")
}

/// Whether biometric unlock is on for this workspace. Never prompts.
#[must_use]
pub fn is_on(vault_id: &str) -> bool {
    get_generic_password(SERVICE, &marker_account(vault_id)).is_ok()
}

/// Puts `secret` behind Face ID or Touch ID, replacing an earlier one. Does not prompt.
pub fn remember(vault_id: &str, secret: &[u8]) -> ApiResult<()> {
    // Adding over an existing item would be an update, which needs a match first.
    forget(vault_id);
    let guard = SecAccessControl::create_with_protection(
        Some(ProtectionMode::AccessibleWhenPasscodeSetThisDeviceOnly),
        AccessControlOptions::BIOMETRY_CURRENT_SET.bits(),
    )
    .map_err(|e| failed("guard", e.code()))?;
    let mut item = PasswordOptions::new_generic_password(SERVICE, &secret_account(vault_id));
    item.set_access_control(guard);
    set_generic_password_options(secret, item).map_err(|e| failed("save", e.code()))?;
    set_generic_password(SERVICE, &marker_account(vault_id), b"1").map_err(|e| {
        forget(vault_id);
        failed("mark", e.code())
    })
}

/// Asks for a face or finger and returns the secret. Blocks until the person answers: call it from the blocking pool.
pub fn recall(vault_id: &str) -> ApiResult<Zeroizing<Vec<u8>>> {
    match read_with_biometrics(SERVICE, &secret_account(vault_id), "Open your workspace") {
        Ok(secret) => Ok(Zeroizing::new(secret)),
        Err(BiometricError::Cancelled) => Err(ApiError::new(ErrorCode::Cancelled, "Cancelled")),
        Err(BiometricError::UsePassword) => Err(ApiError::new(
            ErrorCode::AuthRequired,
            "Enter your password",
        )),
        Err(BiometricError::Gone) => {
            // iOS has thrown the secret away.
            forget(vault_id);
            Err(changed())
        }
        Err(BiometricError::Failed(code)) => Err(failed("read", code)),
    }
}

/// Turns biometric unlock off for this workspace. Never prompts.
pub fn forget(vault_id: &str) {
    for account in [secret_account(vault_id), marker_account(vault_id)] {
        if let Err(e) = delete_generic_password(SERVICE, &account)
            && e.code() != ERR_ITEM_NOT_FOUND
        {
            tracing::warn!(code = e.code(), "a biometric keychain item was not removed");
        }
    }
}

/// The error for a secret that no longer opens the workspace.
#[must_use]
pub fn changed() -> ApiError {
    ApiError::new(
        ErrorCode::AuthRequired,
        "Use your password this time, then turn this on again in Settings",
    )
}

fn failed(step: &'static str, code: i32) -> ApiError {
    tracing::warn!(step, code, "biometric keychain call failed");
    ApiError::new(ErrorCode::Io, "The iPhone’s keychain didn’t answer")
}
