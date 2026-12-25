//! The messages that wait over the box until the reply that runs lets them in, as the web's list (`QueuedMessages.tsx`):
//! those in omp's queues, the steering ones first, the notices that wait for the next reply, then those on their way there,
//! from the press on.

use crate::notices::split_app_notice;
use crate::sending::Sending;
use crate::view::pictures_of;
use serde_json::{json, Value};

/// The rows, as a JSON list of `{message, queue, notice, pictures, going}`: `queue` is `steering` or `followUp`,
/// `notice` the words of one that something other than the person sent (null for theirs), `pictures` their files'
/// addresses. "" with none, and no word of those that omp has already.
pub fn rows<'a>(queue: &Value, notices: &[(String, Vec<Value>)], going: impl Iterator<Item = &'a Sending>) -> String {
    let mut rows = Vec::new();
    for name in ["steering", "followUp"] {
        for (at, message) in queue[name].as_array().into_iter().flatten().filter_map(Value::as_str).enumerate() {
            rows.push(row(message, name, &queue["images"][name][at], false));
        }
    }
    for (text, images) in notices {
        rows.push(row(text, "followUp", &Value::Array(images.clone()), false));
    }
    // Each one there is one of those on their way: the same words may be sent twice.
    let mut there: Vec<(&str, &str)> = ["steering", "followUp"]
        .iter()
        .flat_map(|name| queue[name].as_array().into_iter().flatten().filter_map(Value::as_str).map(move |words| (*name, words)))
        .collect();
    for sending in going {
        let Some(name) = sending.queue else { continue };
        if let Some(at) = there.iter().position(|one| *one == (name, sending.text.as_str())) {
            there.swap_remove(at);
            continue;
        }
        rows.push(row(&sending.text, name, &Value::Array(sending.images.clone()), true));
    }
    if rows.is_empty() {
        String::new()
    } else {
        Value::Array(rows).to_string()
    }
}

fn row(message: &str, queue: &str, images: &Value, going: bool) -> Value {
    json!({
        "message": message,
        "queue": queue,
        "notice": split_app_notice(message).map(|notice| notice.text),
        "pictures": pictures_of(images),
        "going": going,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sending(text: &str, queue: Option<&'static str>) -> Sending {
        Sending {
            send_id: String::new(),
            id: 1,
            thread_id: "a".into(),
            text: text.into(),
            images: Vec::new(),
            after: 0.0,
            taken: false,
            queue,
            rows: String::new(),
        }
    }

    #[test]
    fn what_waits_is_omps_queues_and_then_what_is_on_its_way_there() {
        let queue = json!({ "steering": ["one"], "followUp": ["later"] });
        // One that omp has by now, one still on its way, and one that begins a reply (it stands in the chat).
        let going = [sending("one", Some("steering")), sending("two", Some("steering")), sending("hi", None)];
        let shown: Value = serde_json::from_str(&rows(&queue, &[], going.iter())).unwrap();
        let words: Vec<(&str, &str, bool)> = shown
            .as_array()
            .unwrap()
            .iter()
            .map(|row| (row["message"].as_str().unwrap(), row["queue"].as_str().unwrap(), row["going"] == true))
            .collect();
        assert_eq!(words, [("one", "steering", false), ("later", "followUp", false), ("two", "steering", true)]);
        // The same words again, of which omp has the first.
        let twice = [sending("one", Some("steering")), sending("one", Some("steering"))];
        let shown: Value = serde_json::from_str(&rows(&json!({ "steering": ["one"] }), &[], twice.iter())).unwrap();
        assert_eq!(shown.as_array().unwrap().iter().map(|row| row["going"] == true).collect::<Vec<_>>(), [false, true]);
        assert_eq!(rows(&json!({ "steering": [], "followUp": [] }), &[], [].iter()), "");
        assert_eq!(rows(&Value::Null, &[], [sending("hi", None)].iter()), "");
    }

    #[test]
    fn a_notice_shows_its_words() {
        let notice = "<app-notice source=\"wake\">\nPhone checks: 2 &lt; 3\n</app-notice>";
        let shown: Value =
            serde_json::from_str(&rows(&json!({ "steering": [notice] }), &[(notice.to_owned(), Vec::new())], [].iter())).unwrap();
        assert_eq!(shown[0]["notice"], "Phone checks: 2 < 3");
        assert_eq!(shown[1]["notice"], "Phone checks: 2 < 3", "one that waits for the next reply");
        assert_eq!(shown[0]["message"], notice);
    }
}
