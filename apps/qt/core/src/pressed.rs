//! What the person pressed and the server has not answered for yet, as the web's `pressed.ts`: it shows at the press. On a
//! far link the answer takes 0.3 to 1 s, in which the press looked missed and was made again (Dec 25). Once the answer is
//! in, what the server has shows in its place; refused, it is as it was again, and whoever pressed says why.

use std::collections::HashMap;
use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;
use tokio::sync::oneshot;

/// The server's word that a thing changed can come a moment after its answer to who changed it, and be drawn later still.
pub const SETTLES: Duration = Duration::from_millis(500);

/// A press on its way to the server: what it was made on, and what it makes of it.
#[derive(Debug)]
pub struct Press<V> {
    id: u64,
    pub on: String,
    pub makes: V,
}

#[derive(Debug)]
pub struct Pressed<V> {
    now: Vec<Press<V>>,
    next: u64,
    /// The end of the last press sent in each lane.
    lanes: HashMap<String, oneshot::Receiver<()>>,
}

impl<V> Default for Pressed<V> {
    fn default() -> Self {
        Self { now: Vec::new(), next: 0, lanes: HashMap::new() }
    }
}

/// A press's place in its lane.
pub struct Turn {
    id: u64,
    before: Option<oneshot::Receiver<()>>,
    over: oneshot::Sender<()>,
}

impl<V> Pressed<V> {
    /// Shows `on` as `makes` from now on; `send` then sends it. The presses of one `lane` go to the server in their order,
    /// each once the one before is answered.
    pub fn press(&mut self, on: &str, makes: V, lane: &str) -> Turn {
        let id = self.next;
        self.next += 1;
        self.now.push(Press { id, on: on.to_owned(), makes });
        let (over, ends) = oneshot::channel();
        Turn { id, before: self.lanes.insert(lane.to_owned(), ends), over }
    }

    /// What is on its way, in the order it was pressed.
    pub fn now(&self) -> &[Press<V>] {
        &self.now
    }

    fn let_go(&mut self, id: u64) {
        self.now.retain(|press| press.id != id);
        if self.now.is_empty() {
            self.lanes.clear();
        }
    }
}

/// Sends a press when its `turn` comes; `sending` also takes what the next one in its lane needs of the answer. A refused
/// one is taken back; `said` hears the answer, and one taken shows until a moment after that. `draw` is called when a press
/// no longer shows.
pub async fn send<V, T, E, Said: Future<Output = ()>>(
    pressed: &Mutex<Pressed<V>>,
    turn: Turn,
    sending: impl Future<Output = Result<T, E>>,
    said: impl FnOnce(Result<T, E>) -> Said,
    draw: impl Fn(),
) {
    if let Some(before) = turn.before {
        // Its answer or its end, whatever came of it.
        let _ = before.await;
    }
    let answer = sending.await;
    let _ = turn.over.send(());
    let taken = answer.is_ok();
    if !taken {
        pressed.lock().unwrap().let_go(turn.id);
        draw();
    }
    said(answer).await;
    if taken {
        tokio::time::sleep(SETTLES).await;
        pressed.lock().unwrap().let_go(turn.id);
        draw();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    type Shown = Arc<Mutex<Pressed<bool>>>;

    fn shows(pressed: &Shown) -> Vec<(String, bool)> {
        pressed.lock().unwrap().now().iter().map(|press| (press.on.clone(), press.makes)).collect()
    }

    /// Presses, and gives back what answers it, and what came of it.
    fn press(pressed: &Shown, on: &str, makes: bool, sent: &Arc<Mutex<Vec<String>>>) -> (oneshot::Sender<Result<(), &'static str>>, tokio::task::JoinHandle<Option<&'static str>>) {
        let turn = pressed.lock().unwrap().press(on, makes, "one");
        let (answer, answered) = oneshot::channel();
        let (pressed, sent, name) = (Arc::clone(pressed), Arc::clone(sent), format!("{on} {makes}"));
        let went = tokio::spawn(async move {
            let mut why = None;
            let sending = async {
                sent.lock().unwrap().push(name);
                answered.await.unwrap()
            };
            send(&pressed, turn, sending, |answer| std::future::ready(why = answer.err()), || {}).await;
            why
        });
        (answer, went)
    }

    #[tokio::test(start_paused = true)]
    async fn it_shows_at_the_press_and_goes_a_moment_after_the_answer() {
        let (pressed, sent) = (Shown::default(), Arc::default());
        let (answer, went) = press(&pressed, "a", true, &sent);
        assert_eq!(shows(&pressed), [("a".to_owned(), true)]);
        answer.send(Ok(())).unwrap();
        tokio::time::sleep(SETTLES / 2).await;
        assert_eq!(shows(&pressed).len(), 1);
        assert_eq!(went.await.unwrap(), None);
        assert!(shows(&pressed).is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn quick_presses_show_together_and_go_one_after_another() {
        let (pressed, sent) = (Shown::default(), Arc::<Mutex<Vec<String>>>::default());
        let (first, _) = press(&pressed, "a", true, &sent);
        let (second, went) = press(&pressed, "a", false, &sent);
        assert_eq!(shows(&pressed), [("a".to_owned(), true), ("a".to_owned(), false)]);
        tokio::time::sleep(Duration::from_secs(5)).await;
        assert_eq!(*sent.lock().unwrap(), ["a true"]);
        first.send(Ok(())).unwrap();
        tokio::time::sleep(SETTLES * 2).await;
        assert_eq!(*sent.lock().unwrap(), ["a true", "a false"]);
        // The first has settled; the one after it stands.
        assert_eq!(shows(&pressed), [("a".to_owned(), false)]);
        second.send(Ok(())).unwrap();
        went.await.unwrap();
        assert!(shows(&pressed).is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn a_refused_press_is_taken_back_at_once_and_the_next_one_still_goes() {
        let (pressed, sent) = (Shown::default(), Arc::<Mutex<Vec<String>>>::default());
        let (first, refused) = press(&pressed, "a", true, &sent);
        let (second, taken) = press(&pressed, "b", true, &sent);
        first.send(Err("no")).unwrap();
        tokio::time::sleep(Duration::from_millis(1)).await;
        assert_eq!(shows(&pressed), [("b".to_owned(), true)]);
        assert_eq!(*sent.lock().unwrap(), ["a true", "b true"]);
        assert_eq!(refused.await.unwrap(), Some("no"));
        second.send(Ok(())).unwrap();
        assert_eq!(taken.await.unwrap(), None);
    }
}
