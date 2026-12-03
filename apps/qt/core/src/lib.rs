//! The desktop app's logic, apart from Qt so it is tested on any machine: the app protocol's frames
//! (`packages/contracts/src/core/envelope.ts`), the server's address as typed, pairing, the connection with its calls and
//! subscriptions, the wait before the next try, and the server and key kept in the desktop's keyring.

pub mod backoff;
pub mod client;
pub mod keystore;
pub mod origin;
pub mod pairing;
pub mod protocol;
pub mod rows;
