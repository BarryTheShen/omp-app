//! What was asked on the link and may not have got there, as the web client's (`packages/client`, `lookAtOwed`). A bad
//! link often stalls one way only, or wakes one way first: the server's beats, or answers it had sent before, then keep
//! it counted alive while nothing asked on it gets there (a message written as the line dropped for 8 s arrived after 25,
//! Dec 22). An answer to a call shows that every call asked before it got there too; while nothing shows it, the link is
//! asked, then gets a spare, which takes its place once the server welcomes it.
use std::collections::HashMap;
use std::time::{Duration, Instant};

/// No answer to anything for this long, while a call waits that nothing shows to have got there, has the link asked at
/// once whether it still carries what is sent on it.
const OWED_ASKS_AFTER: Duration = Duration::from_millis(2_500);
/// That question without an answer this long: a spare goes beside the link.
const ASKED_SPARE_AFTER: Duration = Duration::from_millis(2_500);
/// Both wait this many of the link's round trips (its quickest of late, two seconds at most) when that is longer: on a far
/// link nothing answers sooner. The usual one will not do: on a slow link small answers wait behind large ones.
const ROUND_TRIPS: u32 = 4;
const ROUND_TRIP_MOST: Duration = Duration::from_secs(2);
/// What is sent is taken to go up at this speed at least, in KB a second: a large call (a picture) is on its way that long,
/// not owed.
const SENDING_KB_PER_SECOND: usize = 8;

struct Sent {
    at: Instant,
    /// Its place among what was asked on the link.
    order: u64,
    /// It is asked again on the next link by itself, or counts once with its `sendId`: the link may be replaced under it.
    repeats: bool,
}

/// What a look at the link found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Look {
    /// Everything asked got there.
    Nothing,
    /// Something may not have, but not for long yet: a spare that is there is kept.
    Waits,
    /// It is time to ask the link (`Owed::asks_link`, then the call).
    AskLink,
    /// The link was asked and does not answer: a spare takes its place.
    Unanswered,
}

/// How long an answer took since its call went out; None for a call that waited for a link that stalled, which says
/// nothing of the link's usual round trip.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Took {
    pub whole: Duration,
    pub usual: bool,
}

#[derive(Default)]
pub struct Owed {
    asked: u64,
    /// The newest call that was answered: all asked before it got there.
    carried: u64,
    waiting: HashMap<String, Sent>,
    /// Since when the link is asked, without an answer, and as which call.
    link_asked: Option<(Instant, u64)>,
    sending_until: Option<Instant>,
    /// When the last answer came: those to what was asked later stand behind it.
    answered: Option<Instant>,
}

impl Owed {
    /// A call went out, `chars` long.
    pub fn went(&mut self, id: &str, now: Instant, chars: usize, repeats: bool) {
        self.asked += 1;
        self.waiting.insert(id.to_owned(), Sent { at: now, order: self.asked, repeats });
        if chars > 1024 * SENDING_KB_PER_SECOND {
            let from = self.sending_until.map_or(now, |until| until.max(now));
            self.sending_until = Some(from + Duration::from_millis((chars / SENDING_KB_PER_SECOND) as u64));
        }
    }

    /// The next call asks the link whether what is sent on it gets there.
    pub fn asks_link(&mut self, now: Instant) {
        self.link_asked = Some((now, self.asked + 1));
    }

    /// Its answer came; None for one nobody waits for here.
    pub fn answered(&mut self, id: &str, now: Instant) -> Option<Took> {
        let sent = self.waiting.remove(id)?;
        let usual = self.link_asked.is_none_or(|(_, order)| sent.order >= order);
        self.answered = Some(now);
        self.carried = self.carried.max(sent.order);
        if self.since().is_none() {
            self.link_asked = None;
        }
        Some(Took { whole: now.saturating_duration_since(sent.at), usual })
    }

    /// A call that did not go out after all.
    pub fn forget(&mut self, id: &str) {
        self.waiting.remove(id);
    }

    pub fn clear(&mut self) {
        self.waiting.clear();
    }

    /// When the oldest of the calls went out that may not have got there.
    fn since(&self) -> Option<Instant> {
        self.waiting.values().filter(|sent| sent.order > self.carried).map(|sent| sent.at).min()
    }

    /// `round_trip`: the quickest answer of late.
    pub fn look(&self, now: Instant, round_trip: Duration) -> Look {
        let Some(since) = self.since() else { return Look::Nothing };
        let trips = round_trip.min(ROUND_TRIP_MOST) * ROUND_TRIPS;
        // What is still going up is not owed yet, and what stands behind an answer just come is on its way.
        let waited = |from: Instant| {
            let from = [self.sending_until, self.answered].into_iter().flatten().fold(from, Instant::max);
            now.saturating_duration_since(from)
        };
        let Some((asked, _)) = self.link_asked else {
            return if waited(since) >= OWED_ASKS_AFTER.max(trips) { Look::AskLink } else { Look::Waits };
        };
        // A call that would be lost with the link keeps it: it is replaced only once it is silent.
        if waited(asked) < ASKED_SPARE_AFTER.max(trips) || self.waiting.values().any(|sent| !sent.repeats) {
            return Look::Waits;
        }
        Look::Unanswered
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const QUICK: Duration = Duration::from_millis(300);
    fn after(from: Instant, ms: u64) -> Instant {
        from + Duration::from_millis(ms)
    }

    #[test]
    fn a_link_that_answers_nothing_asked_on_it_is_asked_and_then_replaced() {
        let start = Instant::now();
        let mut owed = Owed::default();
        assert_eq!(owed.look(start, QUICK), Look::Nothing);
        owed.went("a", start, 100, true);
        assert_eq!(owed.look(after(start, 2_000), QUICK), Look::Waits);
        assert_eq!(owed.look(after(start, 3_000), QUICK), Look::AskLink);
        owed.asks_link(after(start, 3_000));
        owed.went("health", after(start, 3_000), 60, true);
        assert_eq!(owed.look(after(start, 5_000), QUICK), Look::Waits);
        assert_eq!(owed.look(after(start, 5_500), QUICK), Look::Unanswered);
    }

    #[test]
    fn an_answer_shows_that_all_asked_before_it_got_there_and_a_late_one_from_before_does_not() {
        let start = Instant::now();
        let mut owed = Owed::default();
        owed.went("before", start, 100, true);
        owed.went("slow", after(start, 10), 100, true);
        assert_eq!(owed.look(after(start, 3_000), QUICK), Look::AskLink);
        owed.asks_link(after(start, 3_000));
        owed.went("health", after(start, 3_000), 60, true);
        // What had been asked before comes late: it says nothing of what was asked since, nor of the usual round trip.
        let late = owed.answered("before", after(start, 4_000)).unwrap();
        assert_eq!(late, Took { whole: Duration::from_secs(4), usual: false });
        assert_eq!(owed.look(after(start, 6_000), QUICK), Look::Waits, "it may stand right behind that one");
        assert_eq!(owed.look(after(start, 6_500), QUICK), Look::Unanswered);
        // The link answers: the slow call is the server's to answer, however long it takes.
        let link = owed.answered("health", after(start, 6_600)).unwrap();
        assert_eq!(link, Took { whole: Duration::from_millis(3_600), usual: true });
        assert_eq!(owed.look(after(start, 60_000), QUICK), Look::Nothing);
        owed.went("next", after(start, 60_000), 100, true);
        assert_eq!(owed.look(after(start, 63_000), QUICK), Look::AskLink, "asked again for what comes later");
        assert_eq!(owed.answered("never asked", start), None);
    }

    #[test]
    fn a_link_is_kept_for_a_call_that_is_not_made_twice_and_while_a_large_one_goes_up() {
        let start = Instant::now();
        let mut owed = Owed::default();
        owed.went("once", start, 100, false);
        owed.asks_link(after(start, 3_000));
        owed.went("health", after(start, 3_000), 60, true);
        assert_eq!(owed.look(after(start, 30_000), QUICK), Look::Waits);

        let mut large = Owed::default();
        large.went("picture", start, 200 * 1024, true);
        assert_eq!(large.look(after(start, 25_000), QUICK), Look::Waits);
        assert_eq!(large.look(after(start, 29_000), QUICK), Look::AskLink);
    }

    #[test]
    fn a_far_link_is_given_its_round_trips() {
        let start = Instant::now();
        let mut owed = Owed::default();
        owed.went("a", start, 100, true);
        let far = Duration::from_millis(1_600);
        assert_eq!(owed.look(after(start, 6_000), far), Look::Waits);
        assert_eq!(owed.look(after(start, 6_400), far), Look::AskLink);
        // Never more than eight seconds, whatever the usual one is.
        assert_eq!(owed.look(after(start, 8_000), Duration::from_secs(20)), Look::AskLink);
    }
}
