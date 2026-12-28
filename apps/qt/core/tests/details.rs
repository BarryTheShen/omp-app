//! The side panels' details against the web app's store: for each chat in `fixtures/details.json` (reads and events,
//! with what the web app's own `ChatStore` kept of the todo list, the goal and the subagents at each mark), `Details`
//! must show the same at the same marks. The ended agents a chat's file records are held to the web's `endedAgent`.

use omp_core::details::{ended_agents, iso_ms, Details};
use serde_json::{json, Value};

#[test]
fn every_mark_shows_the_web_apps_details() {
    let chats: Value = serde_json::from_str(include_str!("fixtures/details.json")).expect("details.json is JSON");
    let chats = chats.as_array().expect("a list of chats");
    assert!(chats.len() >= 3);
    let mut failures = Vec::new();
    let mut marks = 0;
    for chat in chats {
        let now = chat["now"].as_i64().unwrap();
        let mut details = Details::new(move || now);
        let mut snaps = chat["snaps"].as_array().unwrap().iter();
        for step in chat["steps"].as_array().unwrap() {
            if let Some(state) = step.get("state") {
                details.read_state(&json!({ "todoPhases": state }));
            } else if let Some(goal) = step.get("goal") {
                details.set_goal(goal);
            } else if let Some(agents) = step.get("agents") {
                details.set_agents(agents.as_array().unwrap(), &[], step["unread"].as_u64().unwrap_or(0) as usize);
            } else if let Some(payload) = step.get("payload") {
                details.apply(payload);
            } else {
                let mark = snaps.next().expect("a mark for each snap");
                marks += 1;
                if details.view() != mark["details"] {
                    failures.push(format!(
                        "{} / {}:\n  qt:  {}\n  web: {}",
                        chat["name"], mark["name"], details.view(), mark["details"]
                    ));
                }
            }
        }
    }
    assert!(marks >= 14);
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

#[test]
fn a_live_agent_replaces_its_ended_copy_and_those_that_run_stand_on_top_the_latest_first() {
    let mut details = Details::new(|| 0);
    let ended = vec![
        json!({ "id": "a", "index": 0, "agent": "task", "agentSource": "bundled", "status": "completed", "lastUpdate": 1 }),
        json!({ "id": "x", "index": 0, "agent": "task", "agentSource": "bundled", "status": "failed", "lastUpdate": 20_000 }),
        json!({ "id": "y", "index": 0, "agent": "task", "agentSource": "bundled", "status": "completed", "lastUpdate": 40_000 }),
    ];
    // omp gives its own by name: `a` started last, `b` long before it.
    let live = vec![
        json!({ "id": "a", "index": 0, "agent": "task", "agentSource": "bundled", "status": "running", "lastUpdate": 90_000, "progress": { "durationMs": 50 } }),
        json!({ "id": "b", "index": 0, "agent": "task", "agentSource": "bundled", "status": "running", "lastUpdate": 91_000, "progress": { "durationMs": 80_000 } }),
    ];
    details.set_agents(&live, &ended, 0);
    let ids = |details: &Details| -> Vec<String> {
        details.view()["agents"].as_array().unwrap().iter().map(|agent| agent["id"].as_str().unwrap().to_owned()).collect()
    };
    assert_eq!(ids(&details), ["a", "b", "y", "x"]);
    assert_eq!(details.view()["agents"][0]["status"], "running");
}

#[test]
fn what_was_told_of_a_helper_while_the_list_was_on_its_way_stands() {
    let mut details = Details::new(|| 1_000);
    details.asking_agents();
    let told = |status: &str| json!({ "kind": "event", "event": { "type": "subagent_lifecycle", "payload": { "id": "a", "index": 0, "agent": "task", "status": status } } });
    assert!(details.apply(&told("completed")));
    let read = vec![
        json!({ "id": "a", "index": 0, "agent": "task", "status": "running", "task": "look", "lastUpdate": 900 }),
        json!({ "id": "b", "index": 1, "agent": "task", "status": "running", "lastUpdate": 910 }),
    ];
    details.set_agents(&read, &[], 0);
    let view = details.view();
    let agents = view["agents"].as_array().unwrap();
    assert_eq!(agents.iter().map(|agent| &agent["id"]).collect::<Vec<_>>(), ["b", "a"]);
    assert_eq!((&agents[1]["status"], &agents[1]["task"]), (&json!("completed"), &json!("look")));
}

#[test]
fn ended_agents_as_the_web_reads_them() {
    let transcripts = json!([
        { "agentId": "a", "agent": "task", "status": "completed", "endedAt": "2026-12-04T11:15:09.061Z", "sessionFile": "/s/a.jsonl", "startedAt": "2026-12-04T11:15:00Z", "description": "Read the logs" },
        { "agentId": "b", "status": "running", "recordedStatus": "stopped", "endedAt": "2026-12-04T11:15:09Z", "sessionFile": "/s/b.jsonl" },
        { "agentId": "c", "agent": "task", "status": "unknown", "endedAt": "2026-12-04T11:15:09Z", "sessionFile": "/s/c.jsonl" },
        { "agentId": "d", "agent": "task", "status": "completed", "endedAt": null, "sessionFile": "/s/d.jsonl" },
        { "agentId": "e", "agent": "task", "status": "failed", "endedAt": "not a time", "sessionFile": "/s/e.jsonl" },
    ]);
    let agents = ended_agents(&transcripts);
    assert_eq!(
        agents,
        vec![
            json!({ "id": "a", "index": 0, "agent": "task", "agentSource": "bundled", "status": "completed", "lastUpdate": 1_796_382_909_061_i64, "sessionFile": "/s/a.jsonl", "startedAt": 1_796_382_900_000_i64, "description": "Read the logs" }),
            json!({ "id": "b", "index": 0, "agent": "", "agentSource": "bundled", "status": "aborted", "lastUpdate": 1_796_382_909_000_i64, "sessionFile": "/s/b.jsonl" }),
        ]
    );
}

#[test]
fn iso_times_as_date_parse_reads_them() {
    assert_eq!(iso_ms("1970-01-01T00:00:00Z"), Some(0));
    assert_eq!(iso_ms("2026-12-04T11:15:09.061Z"), Some(1_796_382_909_061));
    assert_eq!(iso_ms("2026-12-04T12:15:09.5+01:00"), Some(1_796_382_909_500));
    assert_eq!(iso_ms("2000-02-29T23:59:59.999-00:30"), Some(951_870_599_999));
    assert_eq!(iso_ms("2026-13-04T11:15:09Z"), None);
    assert_eq!(iso_ms("2026-12-04 11:15:09Z"), None);
}
