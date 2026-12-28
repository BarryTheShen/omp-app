//! Cards in replies (` ```ui `), as every app runs them (`packages/visuals`, `card.ts`): the card's program runs in its
//! own QuickJS engine on a thread of its own, never in the app's QML. QuickJS has no network, files or timers; the
//! engine has a memory limit, and an interrupt ends a program that does not answer within [`ANSWER`] (an endless
//! loop). The program never draws: it posts description trees (`UiReply` as JSON), which the window draws with its own
//! components (`CardView.qml`). The runtime and the compiler are the web's own: `cards/runtime.js` (`CARD_RUNTIME`)
//! and `cards/sucrase.js` (sucrase, `CARD_COMPILE`), made by `tools/visuals-qt.ts`.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use rquickjs::{Context, Function, Runtime};

/// How long a card's program may take to answer.
pub const ANSWER: Duration = Duration::from_secs(2);
/// The most memory a card's engine may use.
pub const MEMORY: usize = 64 * 1024 * 1024;

const RUNTIME: &str = include_str!("cards/runtime.js");
const SUCRASE: &str = include_str!("cards/sucrase.js");

/// The host's side of the runtime: replies collected by `__post`, the program compiled and started, a gesture passed
/// on, every reply given back as one JSON array.
const HOST: &str = r#"
globalThis.__out = [];
globalThis.__post = (message) => globalThis.__out.push(message);
globalThis.__take = () => { const out = globalThis.__out; globalThis.__out = []; return JSON.stringify(out); };
globalThis.__begin = (program, names) => {
  let code;
  try { code = globalThis.__sucrase(program, globalThis.__compile).code; }
  catch (error) { globalThis.__post({ kind: "error", message: String((error && error.message) || error) }); return; }
  globalThis.__start(code, JSON.parse(names));
};
globalThis.__gesture = (handle, args) => globalThis.__call(handle, JSON.parse(args));
"#;

enum Job {
    Start { program: String, names: String },
    Call { handle: u32, args: String },
}

/// A card's program, running on its thread; dropped, it ends.
pub struct Card {
    jobs: Sender<Job>,
}

impl Card {
    /// A card's engine on a thread of its own. Each batch of replies (a JSON array of `UiReply`) goes to `replies`, on
    /// that thread.
    fn start(replies: impl Fn(String) + Send + 'static) -> Card {
        let (jobs, inbox) = channel::<Job>();
        thread::spawn(move || {
            let error = |message: &str| format!(r#"[{{"kind":"error","message":{}}}]"#, serde_json::json!(message));
            let Ok(runtime) = Runtime::new() else {
                replies(error("The card's engine could not start."));
                return;
            };
            runtime.set_memory_limit(MEMORY);
            let started = Instant::now();
            // Milliseconds since `started` past which the program is interrupted; u64::MAX while it is not running.
            let deadline = Arc::new(AtomicU64::new(u64::MAX));
            let watched = Arc::clone(&deadline);
            runtime.set_interrupt_handler(Some(Box::new(move || {
                started.elapsed().as_millis() as u64 > watched.load(Ordering::Relaxed)
            })));
            let Ok(context) = Context::full(&runtime) else {
                replies(error("The card's engine could not start."));
                return;
            };
            let ready = context.with(|ctx| -> rquickjs::Result<()> {
                ctx.eval::<(), _>(SUCRASE)?;
                ctx.eval::<(), _>(RUNTIME)?;
                ctx.eval::<(), _>(HOST)?;
                Ok(())
            });
            if ready.is_err() {
                replies(error("The card's engine could not start."));
                return;
            }
            while let Ok(job) = inbox.recv() {
                deadline.store(started.elapsed().as_millis() as u64 + ANSWER.as_millis() as u64, Ordering::Relaxed);
                let ran = context.with(|ctx| -> rquickjs::Result<()> {
                    let globals = ctx.globals();
                    match &job {
                        Job::Start { program, names } => {
                            globals.get::<_, Function>("__begin")?.call::<_, ()>((program.as_str(), names.as_str()))?
                        }
                        Job::Call { handle, args } => {
                            globals.get::<_, Function>("__gesture")?.call::<_, ()>((*handle, args.as_str()))?
                        }
                    }
                    Ok(())
                });
                let late = || started.elapsed().as_millis() as u64 > deadline.load(Ordering::Relaxed);
                // The promise jobs the program queued (a state change redraws on one), within the same time; a job that
                // throws is passed over for the rest.
                if ran.is_ok() {
                    context.with(|ctx| while ctx.drain_jobs().is_err() && !late() {});
                }
                let stopped = late();
                deadline.store(u64::MAX, Ordering::Relaxed);
                if stopped {
                    replies(error("The card stopped answering"));
                    return;
                }
                let taken = context.with(|ctx| -> rquickjs::Result<String> {
                    ctx.globals().get::<_, Function>("__take")?.call::<_, String>(())
                });
                match (ran, taken) {
                    (_, Ok(out)) if out != "[]" => replies(out),
                    (Err(_), _) => replies(error("This interface could not be drawn.")),
                    _ => {}
                }
            }
        });
        Card { jobs }
    }

    /// The reader's gesture: calls the program's function `handle` with `args` (a JSON array).
    pub fn call(&self, handle: u32, args: String) {
        let _ = self.jobs.send(Job::Call { handle, args });
    }

    /// Starts the program (once, after [`Card::start`] made its thread).
    fn begin(&self, program: String, names: String) {
        let _ = self.jobs.send(Job::Start { program, names });
    }
}

/// A card's program started: `program` is its body as one function (`cardProgram`), `names` the JSON array of the
/// names it may use (`cardNames`).
pub fn run(program: String, names: String, replies: impl Fn(String) + Send + 'static) -> Card {
    let card = Card::start(replies);
    card.begin(program, names);
    card
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::Receiver;

    fn started(program: &str) -> (Card, Receiver<String>) {
        let (tx, rx) = channel();
        let card = run(
            program.to_owned(),
            r#"["Card","Stat","Button","Slider","Text"]"#.to_owned(),
            move |reply| {
                let _ = tx.send(reply);
            },
        );
        (card, rx)
    }

    #[test]
    fn a_card_answers_with_its_tree_and_redraws_on_a_gesture() {
        let (card, replies) = started(
            "function Card$() { const [n, setN] = useState(2); return (<><Card title=\"Sum\"><Stat value={n * 2} /><Button label=\"Five\" onPress={() => setN(5)} /></Card></>); }",
        );
        let first = replies.recv_timeout(Duration::from_secs(10)).unwrap();
        assert!(first.contains(r#""type":"Stat","props":{"value":4}"#), "{first}");
        assert!(first.contains(r#""onPress":{"$handle":0}"#), "{first}");
        card.call(0, "[]".into());
        let second = replies.recv_timeout(Duration::from_secs(10)).unwrap();
        assert!(second.contains(r#""value":10"#), "{second}");
        assert!(second.contains(r#""kind":"idle""#), "{second}");
    }

    #[test]
    fn a_program_that_never_ends_is_stopped() {
        let (_card, replies) = started("function Card$() { while (true) {} }");
        let reply = replies.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(reply, r#"[{"kind":"error","message":"The card stopped answering"}]"#);
    }

    #[test]
    fn a_card_has_no_network_and_a_syntax_error_says_so() {
        let (_card, replies) = started("function Card$() { return <Text>{typeof fetch + typeof XMLHttpRequest}</Text>; }");
        let reply = replies.recv_timeout(Duration::from_secs(10)).unwrap();
        assert!(reply.contains("undefinedundefined"), "{reply}");
        let (_card, replies) = started("function Card$() { return <Card; }");
        let reply = replies.recv_timeout(Duration::from_secs(10)).unwrap();
        assert!(reply.contains(r#""kind":"error""#), "{reply}");
    }
}
