//! The paired server and this computer's key for it, kept in the desktop's keyring (the Secret Service: GNOME Keyring,
//! KWallet), never in a file: the one the window shows, and every server it has paired with, each with its key and the
//! name the person gave it (the web desktop window's server list, one click from each other). The calls block on D-Bus:
//! make them off the async runtime (`spawn_blocking`) or before it starts.

use std::time::Duration;

use serde::{Deserialize, Serialize};

const SERVICE: &str = "omp-desktop";
const ACCOUNT: &str = "server";
/// The servers this computer paired with, one entry for all of them.
const KNOWN: &str = "servers";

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

/// Asks the keyring's service, again for two seconds when it does not answer: one that ends or starts just then (a login,
/// an update of the system) is back at the next call. Asked once, the window stood on "Pair with your server".
fn asked<T>(call: impl Fn() -> keyring::Result<T>) -> keyring::Result<T> {
    for _ in 0..8 {
        match call() {
            Err(keyring::Error::PlatformFailure(_)) => std::thread::sleep(Duration::from_millis(250)),
            answer => return answer,
        }
    }
    call()
}

/// The paired server, or None when there is none (or what is kept is not one).
pub fn load() -> Result<Option<SavedServer>, KeyringError> {
    let entry = entry()?;
    match asked(|| entry.get_password()) {
        Ok(text) => Ok(serde_json::from_str(&text).ok()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(KeyringError(error.to_string())),
    }
}

/// Whether the key can be read now without a question to the person: it is there, in a keyring that is open. Only looks,
/// and unlocks nothing.
pub fn at_hand() -> bool {
    use secret_service::{blocking::SecretService, EncryptionType};
    let named = std::collections::HashMap::from([("service", SERVICE), ("username", ACCOUNT)]);
    let found = SecretService::connect(EncryptionType::Plain).and_then(|service| {
        service.search_items(named).map(|found| (found.unlocked.len(), found.locked.len()))
    });
    matches!(found, Ok((1.., 0)))
}

pub fn save(server: &SavedServer) -> Result<(), KeyringError> {
    // The known ones first, while they still hold the server shown until now (an older keyring has only that one).
    let mut servers = known()?;
    let text = serde_json::to_string(server).expect("a saved server serializes");
    let entry = entry()?;
    asked(|| entry.set_password(&text)).map_err(|error| KeyringError(error.to_string()))?;
    remembered(&mut servers, server);
    keep_known(&servers)
}

/// A server this computer paired with: its address, its key, and the name the person gave it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KnownServer {
    pub origin: String,
    pub key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

fn known_entry() -> Result<keyring::Entry, KeyringError> {
    keyring::Entry::new(SERVICE, KNOWN).map_err(|error| KeyringError(error.to_string()))
}

fn keep_known(servers: &[KnownServer]) -> Result<(), KeyringError> {
    let text = serde_json::to_string(servers).expect("servers serialize");
    let entry = known_entry()?;
    asked(|| entry.set_password(&text)).map_err(|error| KeyringError(error.to_string()))
}

/// Every server this computer paired with, the one it shows included (an older keyring has only that one).
pub fn known() -> Result<Vec<KnownServer>, KeyringError> {
    let entry = known_entry()?;
    let mut servers: Vec<KnownServer> = match asked(|| entry.get_password()) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_default(),
        Err(keyring::Error::NoEntry) => Vec::new(),
        Err(error) => return Err(KeyringError(error.to_string())),
    };
    if let Some(current) = load()? {
        remembered(&mut servers, &current);
    }
    Ok(servers)
}

/// `servers` with `server` in it (its key the new one, its name kept).
pub fn remembered(servers: &mut Vec<KnownServer>, server: &SavedServer) {
    match servers.iter_mut().find(|known| known.origin == server.origin) {
        Some(known) => known.key = server.key.clone(),
        None => servers.push(KnownServer { origin: server.origin.clone(), key: server.key.clone(), name: None }),
    }
}

/// Names a known server; an empty name takes the name away.
pub fn rename_known(origin: &str, name: &str) -> Result<(), KeyringError> {
    let mut servers = known()?;
    if let Some(known) = servers.iter_mut().find(|known| known.origin == origin) {
        let name = name.trim();
        known.name = (!name.is_empty()).then(|| name.to_owned());
    }
    keep_known(&servers)
}

/// Takes a server out of the known ones (and its key with it).
pub fn forget_known(origin: &str) -> Result<(), KeyringError> {
    let mut servers = known()?;
    servers.retain(|known| known.origin != origin);
    keep_known(&servers)
}

/// Forgets the server and its key (the pairing ended, or another server is chosen).
pub fn forget() -> Result<(), KeyringError> {
    let entry = entry()?;
    match asked(|| entry.delete_credential()) {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(KeyringError(error.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_server_paired_again_keeps_its_name_and_takes_its_new_key() {
        let mut servers = vec![KnownServer { origin: "https://a".into(), key: "old".into(), name: Some("Desk".into()) }];
        remembered(&mut servers, &SavedServer { origin: "https://a".into(), key: "new".into() });
        remembered(&mut servers, &SavedServer { origin: "https://b".into(), key: "k".into() });
        assert_eq!(servers[0], KnownServer { origin: "https://a".into(), key: "new".into(), name: Some("Desk".into()) });
        assert_eq!(servers[1].origin, "https://b");
        assert_eq!(servers.len(), 2);
    }

    #[test]
    fn a_keyring_that_does_not_answer_is_asked_again_and_one_that_holds_nothing_is_not() {
        let tries = std::cell::Cell::new(0);
        let counted = || {
            tries.set(tries.get() + 1);
            tries.get()
        };
        let answer = asked(|| match counted() {
            1 | 2 => Err(keyring::Error::PlatformFailure("disconnected".into())),
            _ => Ok("kept"),
        });
        assert_eq!((answer.unwrap(), tries.get()), ("kept", 3));
        tries.set(0);
        let nothing = asked(|| -> keyring::Result<()> {
            counted();
            Err(keyring::Error::NoEntry)
        });
        assert!(matches!(nothing, Err(keyring::Error::NoEntry)));
        assert_eq!(tries.get(), 1);
    }
}
