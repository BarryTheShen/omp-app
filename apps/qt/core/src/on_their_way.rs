//! The questions of the pages that are on their way to the server, so that the same one asked by two parts of a page goes
//! once: Settings asked its App page's `serverInfo` three times and the MCP page's lists four times each.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::sync::broadcast;

type Answer = Arc<str>;

struct Way {
    /// What had been heard of the server when it went (`client::news`).
    news: u64,
    answer: broadcast::Sender<Answer>,
}

#[derive(Default)]
pub struct OnTheirWay(Mutex<HashMap<String, Way>>);

pub enum Joined<'a> {
    /// Nothing the same is on its way: the caller asks, and says the answer. Dropped without one, those that wait ask
    /// for themselves.
    First(First<'a>),
    /// The answer of the one that asked before.
    Another(broadcast::Receiver<Answer>),
}

pub struct First<'a> {
    ways: &'a OnTheirWay,
    question: String,
    answer: broadcast::Sender<Answer>,
}

impl OnTheirWay {
    /// An answer asked for before the server said something new (`news`) may lack it: it is asked for again.
    pub fn join(&self, question: &str, news: u64) -> Joined<'_> {
        let mut ways = self.0.lock().unwrap();
        if let Some(way) = ways.get(question).filter(|way| way.news == news) {
            return Joined::Another(way.answer.subscribe());
        }
        let (answer, _) = broadcast::channel(1);
        ways.insert(question.to_owned(), Way { news, answer: answer.clone() });
        Joined::First(First { ways: self, question: question.to_owned(), answer })
    }
}

impl First<'_> {
    pub fn answered(self, answer: &Answer) {
        self.leave();
        let _ = self.answer.send(Arc::clone(answer));
    }

    fn leave(&self) {
        let mut ways = self.ways.0.lock().unwrap();
        // A later one, asked after news, stays.
        if ways.get(&self.question).is_some_and(|way| way.answer.same_channel(&self.answer)) {
            ways.remove(&self.question);
        }
    }
}

impl Drop for First<'_> {
    fn drop(&mut self) {
        self.leave();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn the_same_question_goes_once_until_the_server_says_something_new() {
        let ways = OnTheirWay::default();
        let Joined::First(first) = ways.join("info", 1) else { panic!("nothing was on its way") };
        let Joined::Another(mut beside) = ways.join("info", 1) else { panic!("it was on its way") };
        assert!(matches!(ways.join("list", 1), Joined::First(_)));
        // Heard since: the first answer may be from before it.
        let Joined::First(later) = ways.join("info", 2) else { panic!("an old answer was taken") };
        first.answered(&"old".into());
        assert_eq!(&*beside.recv().await.unwrap(), "old");
        assert!(matches!(ways.join("info", 2), Joined::Another(_)));
        later.answered(&"new".into());
        assert!(matches!(ways.join("info", 2), Joined::First(_)));
    }

    #[tokio::test]
    async fn one_without_an_answer_lets_the_others_ask() {
        let ways = OnTheirWay::default();
        let first = ways.join("info", 1);
        let Joined::Another(mut beside) = ways.join("info", 1) else { panic!("it was on its way") };
        drop(first);
        assert!(beside.recv().await.is_err());
        assert!(matches!(ways.join("info", 1), Joined::First(_)));
    }
}
