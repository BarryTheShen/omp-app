//! The link to the server, begun while the window is still being made: its four round trips and the window's own start then
//! run beside each other. The first window to connect takes it (`session.rs` `stay_connected`); one that comes to it sooner
//! than the link was begun opens its own, and none is begun any more.

use std::time::Instant;

use crate::keystore::SavedServer;

/// A link under way (`L`): to which server, and since when.
#[derive(Debug, PartialEq)]
pub struct Begun<L> {
    pub server: SavedServer,
    pub since: Instant,
    pub link: L,
}

pub enum Early<L> {
    Not,
    Begun(Begun<L>),
    /// A window connects or did: what comes now is late.
    Over,
}

impl<L> Early<L> {
    /// Begins the link to `server` with `open`, unless a window connects already.
    pub fn begin(&mut self, server: SavedServer, open: impl FnOnce(&SavedServer) -> L) {
        if matches!(self, Early::Not) {
            let (since, link) = (Instant::now(), open(&server));
            *self = Early::Begun(Begun { server, since, link });
        }
    }

    /// For the first window that connects, to whichever server: the link begun, which may be to another one.
    pub fn take(&mut self) -> Option<Begun<L>> {
        match std::mem::replace(self, Early::Over) {
            Early::Begun(begun) => Some(begun),
            Early::Not | Early::Over => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server() -> SavedServer {
        SavedServer { origin: "https://one.example".into(), key: "k".into() }
    }

    #[test]
    fn the_first_window_takes_it_and_no_other() {
        let mut early = Early::Not;
        early.begin(server(), |server| server.origin.len());
        let begun = early.take().unwrap();
        assert_eq!((begun.server, begun.link), (server(), 19));
        assert!(early.take().is_none());
    }

    #[test]
    fn one_that_comes_after_a_window_connects_is_not_begun() {
        let mut early: Early<()> = Early::Not;
        assert!(early.take().is_none());
        early.begin(server(), |_| panic!("a second link"));
        assert!(early.take().is_none());
    }
}
