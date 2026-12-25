//! A stand-in for the macOS keychain, kept in the data directory.
//!
//! The backend saves an unencrypted vault's device key in the login keychain. The bridge must not touch the person's
//! keychain, yet should behave as on a Mac that has one (`keychainAvailable`, no `device.key` fallback).

use std::any::Any;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use keyring::credential::{Credential, CredentialApi, CredentialBuilderApi};
use keyring::{Error, Result};
use parking_lot::Mutex;

/// File name in the data directory.
pub const FILE: &str = "devbridge-keychain.json";

/// Makes every `keyring` entry of this process live in `file`.
pub fn install(file: PathBuf) {
    keyring::set_default_credential_builder(Box::new(Builder(Arc::new(Mutex::new(file)))));
}

/// The file, locked for each read-modify-write.
type Shared = Arc<Mutex<PathBuf>>;

struct Builder(Shared);

impl CredentialBuilderApi for Builder {
    fn build(&self, _target: Option<&str>, service: &str, user: &str) -> Result<Box<Credential>> {
        Ok(Box::new(Entry {
            file: self.0.clone(),
            name: format!("{service}/{user}"),
        }))
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

struct Entry {
    file: Shared,
    name: String,
}

fn failed(e: impl std::error::Error + Send + Sync + 'static) -> Error {
    Error::PlatformFailure(Box::new(e))
}

fn read(file: &PathBuf) -> Result<BTreeMap<String, String>> {
    match std::fs::read(file) {
        Ok(b) => serde_json::from_slice(&b).map_err(failed),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(e) => Err(failed(e)),
    }
}

fn write(file: &PathBuf, all: &BTreeMap<String, String>) -> Result<()> {
    std::fs::write(file, serde_json::to_vec(all).map_err(failed)?).map_err(failed)
}

impl CredentialApi for Entry {
    fn set_secret(&self, secret: &[u8]) -> Result<()> {
        let file = self.file.lock();
        let mut all = read(&file)?;
        all.insert(self.name.clone(), STANDARD.encode(secret));
        write(&file, &all)
    }

    fn get_secret(&self) -> Result<Vec<u8>> {
        let file = self.file.lock();
        let all = read(&file)?;
        let value = all.get(&self.name).ok_or(Error::NoEntry)?;
        STANDARD.decode(value).map_err(failed)
    }

    fn delete_credential(&self) -> Result<()> {
        let file = self.file.lock();
        let mut all = read(&file)?;
        all.remove(&self.name).ok_or(Error::NoEntry)?;
        write(&file, &all)
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}
