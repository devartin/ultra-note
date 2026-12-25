//! Device-key storage in the OS keychain (SPEC §9.2).
//!
//! The device key of an unencrypted vault lives in the OS keychain under service `com.devartin.ultranote` (the
//! bundle identifier), account `device-key/<vault_id hex>`. When no keychain is available (headless Linux without
//! a Secret Service, a locked keychain…) the key falls back to `<data>/device.key` (mode 0600) and Security Center
//! warns that API keys are obfuscated, not protected.
//!
//! On an iPhone the item has the default class, `kSecAttrAccessibleWhenUnlocked`: it moves to a new iPhone with a
//! direct transfer or an encrypted computer backup, together with the workspace it opens. An iCloud backup restored to
//! a *different* iPhone brings the workspace but not the key (Apple ties those keychain items to the old device).
//!
//! "There is no key" and "the system did not say" are different answers: the first lets the app make a new key
//! (`Store::recover_device_key`), the second ([`StoreError::DeviceKeyUnavailable`]) must not replace anything.

use std::sync::Arc;

use emp_crypto::{DeviceKey, VaultId};
use emp_store::{DeviceKeyStore, FileDeviceKeyStore, Result as StoreResult, StoreError};

/// Keychain service name.
pub const SERVICE: &str = "com.devartin.ultranote";

/// The keychain account for a vault's device key.
#[must_use]
pub fn account_for(vault_id: &VaultId) -> String {
    format!("device-key/{}", vault_id.to_hex())
}

/// Device-key store backed by the OS keychain, with a file fallback.
pub struct KeychainDeviceKeyStore {
    keychain: bool,
    file: FileDeviceKeyStore,
}

impl KeychainDeviceKeyStore {
    /// Probes the keychain; uses `fallback` when it is unavailable.
    #[must_use]
    pub fn new(fallback: FileDeviceKeyStore) -> Arc<Self> {
        let keychain = probe();
        if !keychain {
            tracing::warn!("no OS keychain available; device keys fall back to device.key");
        }
        Arc::new(Self {
            keychain,
            file: fallback,
        })
    }

    /// Whether the OS keychain is in use (`VaultStatus.keychainAvailable`, `app_info.features`).
    #[must_use]
    pub fn keychain_available(&self) -> bool {
        self.keychain
    }
}

fn entry(vault_id: &VaultId) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, &account_for(vault_id))
}

fn probe() -> bool {
    let Ok(e) = keyring::Entry::new(SERVICE, "probe") else {
        return false;
    };
    matches!(e.get_secret(), Ok(_) | Err(keyring::Error::NoEntry))
}

/// What a keychain that gave no key means: `Ok(None)` only when it says there is none. A key saved while there was no
/// keychain is in the file, so without a keychain and without a file nobody knows whether a key exists.
fn missing_or_refused(probed: bool, e: &keyring::Error) -> StoreResult<Option<DeviceKey>> {
    if matches!(e, keyring::Error::NoEntry) {
        return Ok(None);
    }
    tracing::warn!(probed, kind = %keychain_error_kind(e), "the keychain did not hand out the device key");
    Err(StoreError::DeviceKeyUnavailable)
}

fn kc_err(e: &keyring::Error) -> StoreError {
    tracing::warn!(kind = %keychain_error_kind(e), "keychain error");
    StoreError::Io(std::io::Error::other("keychain unavailable"))
}

fn keychain_error_kind(e: &keyring::Error) -> &'static str {
    match e {
        keyring::Error::PlatformFailure(_) => "platform_failure",
        keyring::Error::NoStorageAccess(_) => "no_storage_access",
        keyring::Error::NoEntry => "no_entry",
        keyring::Error::BadEncoding(_) => "bad_encoding",
        keyring::Error::TooLong(..) => "too_long",
        keyring::Error::Invalid(..) => "invalid",
        keyring::Error::Ambiguous(_) => "ambiguous",
        _ => "other",
    }
}

impl DeviceKeyStore for KeychainDeviceKeyStore {
    fn load(&self, vault_id: &VaultId) -> StoreResult<Option<DeviceKey>> {
        // The file first: `save` writes it only when the keychain refused, and removes it when the keychain took the
        // key, so a key in the file is always the newest one.
        if let Some(key) = self.file.load(vault_id)? {
            return Ok(Some(key));
        }
        // Asked again even when the probe at start failed: a keychain that was locked then may be open now.
        match entry(vault_id).and_then(|e| e.get_secret()) {
            Ok(bytes) => {
                let bytes = zeroize::Zeroizing::new(bytes);
                Ok(Some(DeviceKey::from_bytes(&bytes)?))
            }
            Err(e) => missing_or_refused(self.keychain, &e),
        }
    }

    fn save(&self, vault_id: &VaultId, key: &DeviceKey) -> StoreResult<()> {
        if self.keychain {
            match entry(vault_id).and_then(|e| e.set_secret(key.expose_secret())) {
                Ok(()) => {
                    // Never keep a second copy on disk once the keychain holds it.
                    let _ = self.file.delete(vault_id);
                    return Ok(());
                }
                Err(e) => {
                    let _ = kc_err(&e);
                }
            }
        }
        self.file.save(vault_id, key)
    }

    fn delete(&self, vault_id: &VaultId) -> StoreResult<()> {
        if self.keychain {
            match entry(vault_id).and_then(|e| e.delete_credential()) {
                Ok(()) | Err(keyring::Error::NoEntry) => {}
                Err(e) => return Err(kc_err(&e)),
            }
        }
        self.file.delete(vault_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_names_follow_spec() {
        let id = VaultId::generate().unwrap();
        let a = account_for(&id);
        assert!(a.starts_with("device-key/"));
        assert_eq!(a.len(), "device-key/".len() + 32);
    }

    #[test]
    fn a_refusal_is_not_a_missing_key() {
        assert!(matches!(
            missing_or_refused(true, &keyring::Error::NoEntry),
            Ok(None)
        ));
        for refused in [
            keyring::Error::NoStorageAccess("denied".into()),
            keyring::Error::PlatformFailure("user canceled".into()),
        ] {
            assert!(matches!(
                missing_or_refused(true, &refused),
                Err(StoreError::DeviceKeyUnavailable)
            ));
        }
    }

    #[test]
    fn a_key_in_the_file_is_used_first() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeychainDeviceKeyStore {
            keychain: false,
            file: FileDeviceKeyStore::new(dir.path().join("device.key")),
        };
        let id = VaultId::generate().unwrap();
        let key = DeviceKey::generate().unwrap();
        store.save(&id, &key).unwrap();
        let back = store.load(&id).unwrap().unwrap();
        assert_eq!(back.expose_secret(), key.expose_secret());
        store.delete(&id).unwrap();
        assert!(store.file.load(&id).unwrap().is_none());
    }
}
