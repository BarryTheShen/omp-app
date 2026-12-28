//! Desktop notifications, as the Tauri window raises them (its notification plugin and `commands.rs`): the freedesktop
//! `Notify` call on the session bus, which GNOME, KDE and the other desktops answer. The `desktop-entry` hint names the
//! app, so the desktop shows its name and icon and groups its notifications.

use futures_util::StreamExt;
use std::collections::HashMap;
use zbus::zvariant::Value;

/// The app's desktop entry (`packaging/omp-desktop.desktop`), without `.desktop`.
const DESKTOP_ENTRY: &str = "omp-desktop";
const SERVICE: &str = "org.freedesktop.Notifications";
const PATH: &str = "/org/freedesktop/Notifications";

/// How a notification behaves.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Style {
    /// Shown for the desktop's usual time.
    Plain,
    /// Stays until dismissed (critical urgency, resident): an agent session at work.
    Lasting,
    /// Stays until the request is answered, with a sound and an "Open Agent access" action (a click on it too).
    Request,
}

/// The action a request's notification carries, and the words of its button.
pub const OPEN_ACCESS: (&str, &str) = ("default", "Open Agent access");

/// Raises one notification; its id (for `close`).
pub async fn notify_as(summary: &str, body: &str, style: Style) -> Result<u32, String> {
    let bus = zbus::Connection::session().await.map_err(|error| error.to_string())?;
    let mut hints: HashMap<&str, Value> = HashMap::new();
    hints.insert("desktop-entry", Value::from(DESKTOP_ENTRY));
    if style != Style::Plain {
        hints.insert("urgency", Value::from(2u8));
        hints.insert("resident", Value::from(true));
    }
    if style == Style::Request {
        hints.insert("sound-name", Value::from("dialog-question"));
    }
    let actions: Vec<&str> = if style == Style::Request { vec![OPEN_ACCESS.0, OPEN_ACCESS.1] } else { Vec::new() };
    let reply = bus
        .call_method(
            Some(SERVICE),
            PATH,
            Some(SERVICE),
            "Notify",
            &("Lantern Bay", 0u32, DESKTOP_ENTRY, summary, body, actions, hints, -1i32),
        )
        .await
        .map_err(|error| error.to_string())?;
    reply.body().deserialize::<u32>().map_err(|error| error.to_string())
}

/// Raises a plain notification: `summary` as its title, `body` under it.
pub async fn notify(summary: &str, body: &str) -> Result<(), String> {
    notify_as(summary, body, Style::Plain).await.map(|_| ())
}

/// Takes a notification away (one whose request was answered).
pub async fn close(id: u32) {
    if let Ok(bus) = zbus::Connection::session().await {
        let _ = bus.call_method(Some(SERVICE), PATH, Some(SERVICE), "CloseNotification", &(id,)).await;
    }
}

/// Gives `take` each action clicked on a notification (its id, and the action's key) for as long as the session bus
/// is there.
pub async fn on_action(take: impl Fn(u32, String) + Send + 'static) -> Result<(), String> {
    let bus = zbus::Connection::session().await.map_err(|error| error.to_string())?;
    let rule = zbus::MatchRule::builder()
        .msg_type(zbus::message::Type::Signal)
        .interface(SERVICE)
        .map_err(|error| error.to_string())?
        .member("ActionInvoked")
        .map_err(|error| error.to_string())?
        .build();
    let mut stream =
        zbus::MessageStream::for_match_rule(rule, &bus, None).await.map_err(|error| error.to_string())?;
    while let Some(message) = stream.next().await {
        let Ok(message) = message else { continue };
        if let Ok((id, action)) = message.body().deserialize::<(u32, String)>() {
            take(id, action);
        }
    }
    Ok(())
}
