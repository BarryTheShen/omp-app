//! The chat's model and thinking level and the model menu, as the web app has them: the menu's sections
//! (`apps/ui/src/models/menu.ts`, `menuSections`), its stars and hidden models kept on the server for every device
//! (`A1.modelPreferenceStore`, changed by the server's own rule `applyModelPreferenceChange`), and omp's requests the
//! web app's controller makes for them (`modelMenu`, `setModel`, `thinkingLevels`, `setThinking`, `get_state`).
//! `tests/menu.rs` holds the sections and the rule to the web app's and the server's own code.

use crate::client::{CallError, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;

/// How many of omp's recently used models the menu lists.
const RECENT: usize = 5;
const CHAT: &str = "A0.chatSession";
const PREFERENCES: &str = "A1.modelPreferenceStore";
/// The stars and hidden models after a change from any device.
pub const PREFERENCES_CHANGED: &str = "A1.modelPreferenceStore/changed";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatModel {
    pub provider: String,
    pub id: String,
    pub name: String,
}

impl ChatModel {
    /// As omp names it and the menu keeps its stars and hidden models: `provider/id`.
    pub fn key(&self) -> String {
        format!("{}/{}", self.provider, self.id)
    }

    /// From omp's model (`{provider, id, name}`); `modelId` where the server's menu names it so.
    pub fn of(value: &Value) -> Option<ChatModel> {
        let text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
        Some(ChatModel {
            provider: text("provider")?,
            id: text("id").or_else(|| text("modelId"))?,
            name: text("name").unwrap_or_default(),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MenuSection {
    /// `favorites`, `recent`, or `provider:<id>`.
    pub key: String,
    pub heading: String,
    pub models: Vec<ChatModel>,
}

/// What the model menu lists, in order. Without a search: Favorites (in the order they were starred), Recent (omp's
/// history, newest first, without the starred ones), then each provider's models in the server's order, all without the
/// hidden models, which come last on their own. A search keeps the providers' models and the hidden ones that match
/// every word, in the name or in `provider/id`.
pub fn menu_sections(
    models: &[ChatModel],
    recent: &[String],
    favorites: &[String],
    hidden: &[String],
    query: &str,
) -> (Vec<MenuSection>, Vec<ChatModel>) {
    let query = query.to_lowercase();
    let words: Vec<&str> = query.split_whitespace().collect();
    let matches = |model: &ChatModel| {
        let text = format!("{} {}", model.name, model.key()).to_lowercase();
        words.iter().all(|word| text.contains(word))
    };
    let by_key = |key: &str| models.iter().find(|model| model.key() == key);
    let hidden_keys: HashSet<&str> = hidden.iter().map(String::as_str).collect();
    let shown: Vec<&ChatModel> =
        models.iter().filter(|model| !hidden_keys.contains(model.key().as_str()) && matches(model)).collect();
    let hidden_models: Vec<ChatModel> =
        models.iter().filter(|model| hidden_keys.contains(model.key().as_str()) && matches(model)).cloned().collect();

    let mut sections = Vec::new();
    if words.is_empty() {
        let starred: Vec<ChatModel> = favorites
            .iter()
            .filter(|key| !hidden_keys.contains(key.as_str()))
            .filter_map(|key| by_key(key).cloned())
            .collect();
        if !starred.is_empty() {
            sections.push(MenuSection { key: "favorites".into(), heading: "Favorites".into(), models: starred });
        }
        let starred_keys: HashSet<&str> = favorites.iter().map(String::as_str).collect();
        let recent: Vec<ChatModel> = recent
            .iter()
            .filter(|key| !starred_keys.contains(key.as_str()) && !hidden_keys.contains(key.as_str()))
            .filter_map(|key| by_key(key).cloned())
            .take(RECENT)
            .collect();
        if !recent.is_empty() {
            sections.push(MenuSection { key: "recent".into(), heading: "Recent".into(), models: recent });
        }
    }
    let mut providers: Vec<(String, Vec<ChatModel>)> = Vec::new();
    for model in shown {
        match providers.iter_mut().find(|(provider, _)| *provider == model.provider) {
            Some((_, group)) => group.push(model.clone()),
            None => providers.push((model.provider.clone(), vec![model.clone()])),
        }
    }
    for (provider, models) in providers {
        sections.push(MenuSection { key: format!("provider:{provider}"), heading: provider, models });
    }
    (sections, hidden_models)
}

/// The menu's stars and hidden models, as the server keeps them.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct Preferences {
    pub favorites: Vec<String>,
    pub hidden: Vec<String>,
    #[serde(default)]
    pub revision: String,
}

/// The stars and hidden models after a change, by the server's rule: starring a hidden model shows it, hiding a starred
/// one unstars it, a model starred (or hidden) again keeps its place, a new one goes last.
pub fn apply_preference_change(
    preferences: &Preferences,
    model: &str,
    favorite: Option<bool>,
    hidden: Option<bool>,
) -> (Vec<String>, Vec<String>) {
    let starred = preferences.favorites.iter().any(|key| key == model);
    let was_hidden = preferences.hidden.iter().any(|key| key == model);
    // Each as the change says, else as the other part of the change implies, else as it was.
    let favorite_now = favorite.unwrap_or(if hidden == Some(true) { false } else { starred });
    let hidden_now = hidden.unwrap_or(if favorite == Some(true) { false } else { was_hidden });
    let place = |keys: &[String], keep: bool, had: bool| -> Vec<String> {
        match (keep, had) {
            (true, true) => keys.to_vec(),
            (true, false) => keys.iter().cloned().chain([model.to_owned()]).collect(),
            (false, _) => keys.iter().filter(|key| *key != model).cloned().collect(),
        }
    };
    (place(&preferences.favorites, favorite_now, starred), place(&preferences.hidden, hidden_now, was_hidden))
}

/// One of omp's requests about a chat (`A0.chatSession.request`): its answer.
pub async fn request(connection: &Connection, thread_id: &str, method: &str, params: Value) -> Result<Value, CallError> {
    connection.call(CHAT, "request", json!({ "threadId": thread_id, "method": method, "params": params })).await
}

/// omp's models for the menu, each provider's newest first, and the ones omp used most recently (`provider/id`,
/// newest first). A server older than the menu gives omp's models as they come, with none recent.
pub async fn model_menu(connection: &Connection, thread_id: &str) -> Result<(Vec<ChatModel>, Vec<String>), CallError> {
    match request(connection, thread_id, "get_model_menu", json!({})).await {
        Ok(menu) => {
            let models = menu["models"].as_array().into_iter().flatten().filter_map(ChatModel::of).collect();
            let recent =
                menu["recent"].as_array().into_iter().flatten().filter_map(|key| key.as_str().map(str::to_owned)).collect();
            Ok((models, recent))
        }
        Err(CallError::App(error)) if error.code == "invalid_args" => {
            let listed = request(connection, thread_id, "get_available_models", json!({})).await?;
            let models = listed["models"].as_array().into_iter().flatten().filter_map(ChatModel::of).collect();
            Ok((models, Vec::new()))
        }
        Err(error) => Err(error),
    }
}

/// Switches the chat to `model`; the model omp took.
pub async fn set_model(connection: &Connection, thread_id: &str, model: &ChatModel) -> Result<Option<ChatModel>, CallError> {
    let chosen =
        request(connection, thread_id, "set_model", json!({ "provider": model.provider, "modelId": model.id })).await?;
    Ok(ChatModel::of(&chosen))
}

/// The thinking levels omp offers for the chat's model: `off`, then the model's own, in their order.
pub async fn thinking_levels(connection: &Connection, thread_id: &str) -> Result<Vec<String>, CallError> {
    let answer = request(connection, thread_id, "get_available_thinking_levels", json!({})).await?;
    Ok(answer["levels"].as_array().into_iter().flatten().filter_map(|level| level.as_str().map(str::to_owned)).collect())
}

pub async fn set_thinking(connection: &Connection, thread_id: &str, level: &str) -> Result<(), CallError> {
    request(connection, thread_id, "set_thinking_level", json!({ "level": level })).await?;
    Ok(())
}

/// The next thinking level of the chat's model (`cycle_thinking_level`, omp's Shift+Tab); None when it has none.
pub async fn cycle_thinking(connection: &Connection, thread_id: &str) -> Result<Option<String>, CallError> {
    let result = request(connection, thread_id, "cycle_thinking_level", json!({})).await?;
    Ok(result["level"].as_str().map(str::to_owned))
}

/// omp's `/` commands for the chat (`get_available_commands`: built-in, skills, prompts, extensions), as listed.
pub async fn commands(connection: &Connection, thread_id: &str) -> Result<Value, CallError> {
    let result = request(connection, thread_id, "get_available_commands", json!({})).await?;
    Ok(result["commands"].clone())
}

/// A `!` or `$` run in the chat (omp's `bash` with `command`, or with `python` its `python` with `code`): omp runs it
/// and records it; `excluded` (`!!`, `$$`) keeps it out of the model's context.
pub async fn run_shell(
    connection: &Connection,
    thread_id: &str,
    python: bool,
    input: &str,
    excluded: bool,
) -> Result<(), CallError> {
    let (method, mut params) =
        if python { ("python", json!({ "code": input })) } else { ("bash", json!({ "command": input })) };
    if excluded {
        params["excludeFromContext"] = json!(true);
    }
    request(connection, thread_id, method, params).await?;
    Ok(())
}

/// omp's state of the chat (`get_state`): its model, thinking level, where it continues, whether it works.
pub async fn chat_state(connection: &Connection, thread_id: &str) -> Result<Value, CallError> {
    request(connection, thread_id, "get_state", json!({})).await
}

/// Whether an event changed the chat's model or thinking level: then omp's state is read again.
pub fn changes_model(payload: &Value) -> bool {
    payload["kind"] == "event"
        && matches!(payload["event"]["type"].as_str(), Some("model_changed" | "thinking_level_changed"))
}

/// Whether an event may have changed plan mode: then it is read again. Besides its own event, each settled turn, as
/// the web does (`controller.ts`, `session_settled`): a read that failed while the chat's omp was starting left the
/// mode unknown, and the palette without "Turn plan mode on" (live test, round 6).
pub fn changes_plan(payload: &Value) -> bool {
    payload["kind"] == "event"
        && matches!(payload["event"]["type"].as_str(), Some("plan_mode_changed" | "session_settled"))
}

/// The roles omp switches between (`order`), each with its model and level (`roles`), and the live model's role
/// (`current`), as `get_role_models` gives them; None from a server that predates them.
pub async fn role_models(connection: &Connection, thread_id: &str) -> Result<Option<Value>, CallError> {
    match request(connection, thread_id, "get_role_models", json!({})).await {
        Ok(roles) => Ok(Some(roles)),
        Err(CallError::App(error)) if error.code == "invalid_args" => Ok(None),
        Err(error) => Err(error),
    }
}

/// Switches the chat to a role's model, with the level the role names (`use_role_model`, `role` as `get_role_models`
/// gives it); a server before it gets the model, then the level unless it is `inherit`.
pub async fn use_role(connection: &Connection, thread_id: &str, role: &Value) -> Result<(), CallError> {
    match request(connection, thread_id, "use_role_model", json!({ "role": role["role"] })).await {
        Ok(_) => Ok(()),
        Err(CallError::App(error)) if error.code == "invalid_args" => {
            let model = ChatModel::of(role).ok_or(CallError::App(error))?;
            set_model(connection, thread_id, &model).await?;
            match role["thinkingLevel"].as_str() {
                Some(level) if level != "inherit" => set_thinking(connection, thread_id, level).await,
                _ => Ok(()),
            }
        }
        Err(error) => Err(error),
    }
}

/// omp's plan mode in the chat (`{enabled, available}`).
pub async fn plan_mode(connection: &Connection, thread_id: &str) -> Result<Value, CallError> {
    request(connection, thread_id, "get_plan_mode", json!({})).await
}

pub async fn set_plan_mode(connection: &Connection, thread_id: &str, enabled: bool) -> Result<Value, CallError> {
    request(connection, thread_id, "set_plan_mode", json!({ "enabled": enabled })).await
}

pub async fn read_preferences(connection: &Connection) -> Result<Preferences, CallError> {
    let read = connection.call(PREFERENCES, "read", json!({})).await?;
    Ok(serde_json::from_value(read).unwrap_or_default())
}

/// Stars or unstars, hides or shows `model` (`provider/id`) on the server; another device's change first is taken and
/// this one applied to it.
pub async fn change_preference(
    connection: &Connection,
    revision: &str,
    model: &str,
    favorite: Option<bool>,
    hidden: Option<bool>,
) -> Result<Preferences, CallError> {
    let save = |revision: String| {
        let mut args = json!({ "model": model, "expectedRevision": revision });
        if let Some(favorite) = favorite {
            args["favorite"] = json!(favorite);
        }
        if let Some(hidden) = hidden {
            args["hidden"] = json!(hidden);
        }
        connection.call(PREFERENCES, "set", args)
    };
    let saved = match save(revision.to_owned()).await {
        Err(CallError::App(error)) if error.code == "conflict" => {
            let now = read_preferences(connection).await?;
            save(now.revision).await?
        }
        other => other?,
    };
    Ok(serde_json::from_value(saved).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_model_reads_from_omps_shape_and_the_menus() {
        let omp = json!({ "provider": "openai", "id": "gpt-6-luna", "name": "GPT-6 Luna" });
        let menu = json!({ "provider": "openai", "modelId": "gpt-6-luna", "name": "GPT-6 Luna" });
        assert_eq!(ChatModel::of(&omp), ChatModel::of(&menu));
        assert_eq!(ChatModel::of(&omp).unwrap().key(), "openai/gpt-6-luna");
        assert_eq!(ChatModel::of(&json!({ "name": "no provider" })), None);
    }

    #[test]
    fn model_or_thinking_changes_ask_for_the_state() {
        assert!(changes_model(&json!({ "kind": "event", "event": { "type": "model_changed" } })));
        assert!(changes_model(&json!({ "kind": "event", "event": { "type": "thinking_level_changed" } })));
        assert!(!changes_model(&json!({ "kind": "event", "event": { "type": "agent_end" } })));
    }

    #[test]
    fn plan_mode_is_read_again_on_its_change_and_each_settled_turn() {
        assert!(changes_plan(&json!({ "kind": "event", "event": { "type": "plan_mode_changed" } })));
        assert!(changes_plan(&json!({ "kind": "event", "event": { "type": "session_settled" } })));
        assert!(!changes_plan(&json!({ "kind": "event", "event": { "type": "agent_end" } })));
    }
}
