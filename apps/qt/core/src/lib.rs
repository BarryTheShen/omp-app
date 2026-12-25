//! The desktop app's logic, apart from Qt so it is tested on any machine: the app protocol's frames
//! (`packages/contracts/src/core/envelope.ts`), the server's address as typed, pairing, the connection with its calls and
//! subscriptions, the wait before the next try, the server and key kept in the desktop's keyring, and a chat's
//! transcript: its state from the file and the server's events (`chat`) and its rows (`rows`), both held to the web
//! app's own code by fixtures it writes.

pub mod access;
pub mod again;
pub mod agent_log;
pub mod answers;
pub mod applog;
pub mod asks;
pub mod attention;
pub mod backoff;
pub mod btw;
pub mod chat;
pub mod chat_hub;
pub mod chat_list;
pub mod chat_link;
pub mod client;
pub mod config;
pub mod current;
pub mod details;
pub mod download;
pub mod drafts;
pub mod files;
pub mod folder;
pub mod follow;
mod frames;
pub mod highlight;
pub mod instance;
pub mod keystore;
pub mod kept;
pub mod kept_boxes;
pub mod local;
pub mod cards;
pub mod diagram;
pub mod math;
pub mod models;
pub mod notices;
pub mod notify;
pub mod origin;
pub mod open_failure;
pub mod outbox;
pub mod owed;
pub mod pairing;
pub mod panes;
pub mod pictures;
pub mod pictures_ahead;
pub mod pings;
pub mod probe;
pub mod protocol;
pub mod rows;
pub mod inbox;
pub mod qr;
pub mod queued;
pub mod save;
pub mod sending;
pub mod signed_out;
pub mod times;
pub mod recorder;
pub mod relay_carrier;
pub mod tabs;
pub mod threads;
pub mod unsent;
pub mod update;
pub mod upload;
pub mod view;
pub mod voice;
