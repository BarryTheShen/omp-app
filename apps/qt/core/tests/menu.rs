//! The desktop app's model menu against the web app's: for each input in `fixtures/menu.json` (made by the web app's own
//! `menuSections` and the server's own `applyModelPreferenceChange`, `fixtures/menu.ts`), the Rust sections and
//! preference changes must be the same.

use omp_core::models::{apply_preference_change, menu_sections, ChatModel, Preferences};
use serde_json::{json, Value};

fn strings(value: &Value) -> Vec<String> {
    value.as_array().into_iter().flatten().filter_map(|item| item.as_str().map(str::to_owned)).collect()
}

fn models(value: &Value) -> Vec<ChatModel> {
    serde_json::from_value(value.clone()).expect("models")
}

#[test]
fn the_menu_lists_the_models_as_the_web_app_does() {
    let fixture: Value = serde_json::from_str(include_str!("fixtures/menu.json")).expect("menu.json is JSON");
    let menus = fixture["menus"].as_array().expect("menus");
    assert!(menus.len() >= 8);
    for menu in menus {
        let input = &menu["input"];
        let (sections, hidden) = menu_sections(
            &models(&input["models"]),
            &strings(&input["recent"]),
            &strings(&input["favorites"]),
            &strings(&input["hidden"]),
            input["query"].as_str().unwrap_or_default(),
        );
        let ours = json!({ "sections": sections, "hidden": hidden });
        assert_eq!(ours, menu["output"], "menu \"{}\"", menu["name"]);
    }
}

#[test]
fn stars_and_hidden_models_change_by_the_servers_rule() {
    let fixture: Value = serde_json::from_str(include_str!("fixtures/menu.json")).expect("menu.json is JSON");
    let changes = fixture["changes"].as_array().expect("changes");
    assert!(changes.len() >= 9);
    for change in changes {
        let start = Preferences {
            favorites: strings(&change["start"]["favorites"]),
            hidden: strings(&change["start"]["hidden"]),
            revision: String::new(),
        };
        let model = change["model"].as_str().unwrap();
        let (favorites, hidden) = apply_preference_change(
            &start,
            model,
            change["change"]["favorite"].as_bool(),
            change["change"]["hidden"].as_bool(),
        );
        assert_eq!(json!({ "favorites": favorites, "hidden": hidden }), change["output"], "change {}", change["change"]);
    }
}
