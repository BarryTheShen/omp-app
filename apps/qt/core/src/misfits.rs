//! The places where something did not fit in the window (`cpp/misfits.cpp`) that were told today: each once a day, however
//! often the app is started.

use crate::kept;
use serde_json::json;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

const FILE: &str = "misfits-told.json";
/// The most told in a day: a window all wrong is told of by these.
const MOST_A_DAY: usize = 40;

/// Whether `place` was not told today; it is from here on.
pub fn is_new(place: &str) -> bool {
    let days = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() / 86_400;
    kept::state_file(FILE).is_some_and(|path| is_new_on(&path, days, place))
}

fn is_new_on(path: &Path, day: u64, place: &str) -> bool {
    let kept = kept::read(path);
    let mut places = match kept["places"].as_array() {
        Some(places) if kept["day"] == day => places.clone(),
        _ => Vec::new(),
    };
    if places.len() >= MOST_A_DAY || places.iter().any(|told| told == place) {
        return false;
    }
    places.push(json!(place));
    kept::write(path, &json!({ "day": day, "places": places }));
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_is_told_once_a_day_and_forty_at_most() {
        let dir = std::env::temp_dir().join(format!("omp-misfits-{}", std::process::id()));
        let path = dir.join(FILE);
        assert!(is_new_on(&path, 1, "cut: ThreadRow › Label"));
        assert!(!is_new_on(&path, 1, "cut: ThreadRow › Label"));
        assert!(is_new_on(&path, 2, "cut: ThreadRow › Label"));
        let told = (0..60).filter(|each| is_new_on(&path, 2, &format!("off: {each}"))).count();
        assert_eq!(told, MOST_A_DAY - 1);
        kept::settle();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
