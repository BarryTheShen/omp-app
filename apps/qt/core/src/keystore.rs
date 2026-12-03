//! The paired server and this computer's key for it, kept in the desktop's keyring (the Secret Service: GNOME Keyring,
//! KWallet), never in a file. One server at a time, as the iPhone app keeps its own in the Keychain. The calls block on
//! D-Bus: make them off the async runtime (`spawn_blocking`) or before it starts.

use serde::{Deserialize, Serialize};

const SERVICE: &str = "omp-desktop";
const ACCOUNT: &str = "server";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SavedServer {
    pub origin: String,
    pub key: String,
}

#[derive(Debug, thiserror::Error)]
#[error("The keyring could not be used: {0}")]
pub struct KeyringError(String);

fn entry() -> Result<keyring::Entry, KeyringError> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|error| KeyringError(error.to_string()))
}

/// The paired server, or None when there is none (or what is kept is not one).
pub fn load() -> Result<Option<SavedServer>, KeyringError> {
    match entry()?.get_password() {
        Ok(text) => Ok(serde_json::from_str(&text).ok()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(KeyringError(error.to_string())),
    }
}

pub fn save(server: &SavedServer) -> Result<(), KeyringError> {
    let text = serde_json::to_string(server).expect("a saved server serializes");
    entry()?.set_password(&text).map_err(|error| KeyringError(error.to_string()))
}

/// Forgets the server and its key (the pairing ended, or another server is chosen).
pub fn forget() -> Result<(), KeyringError> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(KeyringError(error.to_string())),
    }
}
