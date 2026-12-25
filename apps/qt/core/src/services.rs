//! The services a chat starts that are shared by themselves (the web's `shares/chatServices.ts`): the chat's one row of
//! them. An agent that tested servers of its own got a row for each, 42 in four minutes (Dec 25).

use serde_json::Value;
use std::collections::HashSet;

/// A chat's row links to this many of its services; a server that shares more by itself is older than that rule.
const LINKED: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Service {
    /// Its share's id.
    pub id: String,
    pub program: Option<String>,
    pub port: u64,
}

/// One chat's, for as long as the chat is open here, over each of its links.
#[derive(Debug, Default)]
pub struct Services {
    chat: String,
    /// Those that still run, the newest last.
    running: Vec<Service>,
    /// Each that was told of: one closed with the row does not come again.
    seen: HashSet<String>,
}

impl Services {
    pub fn of(&self, chat: &str) -> &[Service] {
        if self.chat == chat { &self.running } else { &[] }
    }

    /// `chat` started one (`sharedForChat`'s words); whether it is news.
    pub fn started(&mut self, chat: &str, said: &Value) -> bool {
        let share = &said["share"];
        let (Some(id), Some(port)) = (share["id"].as_str(), share["port"].as_u64()) else { return false };
        if self.chat != chat {
            *self = Services { chat: chat.to_owned(), ..Services::default() };
        }
        let news = self.seen.insert(id.to_owned());
        if news {
            let program = said["program"].as_str().map(str::to_owned);
            self.running.push(Service { id: id.to_owned(), program, port });
        }
        news
    }

    /// Those whose share is over go; whether one did.
    pub fn keep(&mut self, runs: impl Fn(&str) -> bool) -> bool {
        let before = self.running.len();
        self.running.retain(|service| runs(&service.id));
        self.running.len() != before
    }

    pub fn is_empty(&self) -> bool {
        self.running.is_empty()
    }

    /// The row was closed: those in it are not shown again, one that starts later is.
    pub fn close(&mut self) {
        self.running.clear();
    }
}

/// The services a chat's row links to: the newest.
pub fn linked(services: &[Service]) -> &[Service] {
    &services[services.len().saturating_sub(LINKED)..]
}

/// What a chat's row says of its services, however many they are.
pub fn words(services: &[Service]) -> String {
    let Some((first, others)) = services.split_first() else { return String::new() };
    if others.is_empty() {
        let program = first.program.as_deref().unwrap_or("A service");
        return format!("{program} is listening on port {}. It opens on your paired devices.", first.port);
    }
    let mut named: Vec<String> = linked(services).iter().map(|service| service.port.to_string()).collect();
    if services.len() > named.len() {
        named.push(format!("{} more", services.len() - named.len()));
    }
    let last = named.pop().unwrap_or_default();
    let who = match first.program.as_deref().filter(|_| others.iter().all(|other| other.program == first.program)) {
        Some(program) => format!("{program} is"),
        None => format!("{} services are", services.len()),
    };
    format!("{who} listening on ports {} and {last}. They open on your paired devices.", named.join(", "))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn said(id: &str, port: u64, program: Option<&str>) -> Value {
        json!({ "share": { "id": id, "port": port }, "program": program })
    }

    #[test]
    fn a_chats_row_names_its_services_however_many() {
        let mut services = Services::default();
        let words_now = |services: &Services| words(services.of("one"));
        assert_eq!(words_now(&services), "");
        services.started("one", &said("a", 3000, None));
        assert_eq!(words_now(&services), "A service is listening on port 3000. It opens on your paired devices.");
        services.started("one", &said("b", 3001, None));
        assert_eq!(words_now(&services), "2 services are listening on ports 3000 and 3001. They open on your paired devices.");
        let mut services = Services::default();
        for (id, port) in [("a", 3000), ("b", 3001), ("c", 3002), ("d", 3003), ("e", 3004)] {
            services.started("one", &said(id, port, Some("python3")));
        }
        assert_eq!(
            words_now(&services),
            "python3 is listening on ports 3002, 3003, 3004 and 2 more. They open on your paired devices.",
        );
        assert_eq!(linked(services.of("one")).iter().map(|service| service.port).collect::<Vec<_>>(), [3002, 3003, 3004]);
    }

    #[test]
    fn one_closed_does_not_come_again_and_another_chats_do_not_show() {
        let mut services = Services::default();
        assert!(services.started("one", &said("a", 3000, None)));
        assert!(!services.started("one", &said("a", 3000, None)));
        services.close();
        assert!(!services.started("one", &said("a", 3000, None)));
        assert!(services.is_empty());
        assert!(services.started("one", &said("b", 3001, None)));
        assert!(!services.keep(|id| id == "b"));
        assert_eq!(services.of("two"), []);
        assert!(services.keep(|_| false));
        assert!(services.is_empty());
        // A page's share has no port.
        assert!(!services.started("one", &json!({ "share": { "id": "p", "port": null } })));
    }
}
