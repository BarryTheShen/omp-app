//! The pictures of the message boxes on their way to the server before their messages (`A0.pictures`), by the web's rules
//! (`packages/client/src/pictures.ts`): a box tells what it holds (`start`, `take_out`), and a message names what went ahead of
//! it (`ready`). On a server without `host.pictures-ahead`, or when anything goes wrong on the way, the message has its
//! pictures inside, as ever. A heavy one goes as its light copy either way (`apps/ui/src/chat/attachments.ts`).

use crate::pictures::Picture;
use futures_util::stream::{FuturesUnordered, StreamExt};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::sync::watch;
use tokio::time::Instant;

pub const PORT: &str = "A0.pictures";
pub const CAPABILITY: &str = "host.pictures-ahead";

/// A picture's base64 in one part (`PICTURE_PART`): on a thin line another call waits for no more than two of them.
const PART: usize = 32 * 1024;
/// How many parts are on the line at once: few fill a thin line and hold up nothing else on it; one more with each answer
/// that comes quickly, for a line that could carry the whole picture at once.
const FEW: usize = 2;
const MANY: usize = 16;
const QUICK: Duration = Duration::from_millis(250);
const SLOW: Duration = Duration::from_millis(1_000);
/// Smaller than this it goes in its message, which is as fast.
const WORTH: usize = 16 * 1024;

/// A PNG or JPEG of more base64 than this (300 KB of bytes) is heavy; its copy is a WebP.
const HEAVY: usize = 300 * 1024 / 3 * 4;
pub const COPY_LONGEST_SIDE: i32 = 2560;
pub const COPY_QUALITY: i32 = 90;

/// Whether a picture gets a light copy: a GIF may move, a WebP is light already.
pub fn heavy(mime: &str, data: &str) -> bool {
    data.len() > HEAVY && copied(mime)
}

/// Whether a picture of this type gets one when it is heavy.
pub fn copied(mime: &str) -> bool {
    mime == "image/png" || mime == "image/jpeg"
}

/// A picture on its way.
struct Going {
    id: String,
    light: OnceLock<Picture>,
    /// Once it is over, whether all of it is on the server.
    there: watch::Sender<Option<bool>>,
    /// In a message that is being sent: it goes on whatever its box holds.
    claimed: AtomicBool,
    stopped: AtomicBool,
}

impl Going {
    async fn over(&self) -> bool {
        let mut there = self.there.subscribe();
        let over = there.wait_for(Option::is_some).await;
        over.is_ok_and(|there| *there == Some(true))
    }
}

/// Says that a picture's way is over, however it ends: a message never waits for one nobody brings.
struct Way(Arc<Going>);

impl Drop for Way {
    fn drop(&mut self) {
        self.0.there.send_modify(|there| {
            there.get_or_insert(false);
        });
    }
}

/// A picture by its base64: whole, as two pictures of one screen may differ in a few points only.
type Known = (usize, u64);

fn known(data: &str) -> Known {
    let mut hasher = DefaultHasher::new();
    data.hash(&mut hasher);
    (data.len(), hasher.finish())
}

fn known_of(image: &Value) -> Known {
    known(image["data"].as_str().unwrap_or_default())
}

#[derive(Default)]
struct State {
    going: HashMap<Known, Arc<Going>>,
    /// One picture after the other: the first is there sooner than with all of them side by side.
    last: Option<Arc<Going>>,
    /// The chats with a message that waits for its pictures.
    waiting: Vec<String>,
}

/// A message's pictures as they go, all of them in both.
pub struct Ready {
    /// By name, those that went ahead.
    pub named: Vec<Value>,
    /// Each with all of it: for a server that has let go of one (`picture_gone`).
    pub inside: Vec<Value>,
    /// The size of each that goes as its light copy.
    pub sizes: Vec<Option<(u32, u32)>>,
}

impl Ready {
    /// Whether one goes as its light copy, so that the message is not quite what its box held.
    pub fn lighter(&self) -> bool {
        self.sizes.iter().any(Option::is_some)
    }
}

#[derive(Default)]
pub struct PicturesAhead {
    state: Mutex<State>,
}

struct Waiting<'a> {
    ahead: &'a PicturesAhead,
    chat: &'a str,
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        let mut state = self.ahead.state.lock().unwrap();
        if let Some(at) = state.waiting.iter().position(|chat| chat == self.chat) {
            state.waiting.swap_remove(at);
        }
    }
}

impl PicturesAhead {
    /// A picture is in a message box: its way up, for the caller to run; None when it goes in its message or is on its way
    /// already. `light` makes its light copy (a heavy one's); `part` brings one part up and answers whether the server has
    /// the whole picture then, None when it did not get there (no `part`: the server takes none).
    pub fn start<Light, Part, Asked>(
        &self,
        data: &str,
        light: Option<Light>,
        part: Option<Part>,
    ) -> Option<impl Future<Output = ()> + Send + 'static>
    where
        Light: Future<Output = Option<Picture>> + Send + 'static,
        Part: Fn(Value) -> Asked + Send + Sync + 'static,
        Asked: Future<Output = Option<bool>> + Send + 'static,
    {
        if data.len() < WORTH || (light.is_none() && part.is_none()) {
            return None;
        }
        let place = known(data);
        let (going, before) = {
            let mut state = self.state.lock().unwrap();
            if state.going.contains_key(&place) {
                return None;
            }
            let going = Arc::new(Going {
                id: crate::follow::new_send_id(),
                light: OnceLock::new(),
                there: watch::Sender::new(None),
                claimed: AtomicBool::new(false),
                stopped: AtomicBool::new(false),
            });
            state.going.insert(place, Arc::clone(&going));
            (Arc::clone(&going), state.last.replace(going))
        };
        let data = data.to_owned();
        let way = Way(Arc::clone(&going));
        Some(async move {
            let _way = way;
            if let Some(copy) = match light {
                Some(light) => light.await,
                None => None,
            } {
                let _ = going.light.set(copy);
            }
            if let Some(before) = before {
                before.over().await;
            }
            let Some(part) = part else { return };
            let goes = going.light.get().map_or(data.as_str(), |copy| copy.data.as_str());
            let there = carry(&going, goes, &part).await;
            going.there.send_replace(Some(there));
        })
    }

    /// It is in the box no more: unless it left with a message, the rest of it stays here.
    pub fn take_out(&self, data: &str) {
        let place = known(data);
        let mut state = self.state.lock().unwrap();
        if let Some(going) = state.going.get(&place).filter(|going| !going.claimed.load(Ordering::SeqCst)) {
            going.stopped.store(true, Ordering::SeqCst);
            state.going.remove(&place);
        }
    }

    /// A message with these is about to be sent: they go on though they leave their box.
    pub fn claim(&self, images: &[Value]) {
        let state = self.state.lock().unwrap();
        for image in images {
            if let Some(going) = state.going.get(&known_of(image)) {
                going.claimed.store(true, Ordering::SeqCst);
            }
        }
    }

    /// The pictures of a message to `chat` as they go, once the last of them is up; None when none of them went ahead or
    /// has a light copy.
    pub async fn ready(&self, chat: &str, images: &[Value]) -> Option<Ready> {
        self.claim(images);
        let (going, _waiting) = {
            let mut state = self.state.lock().unwrap();
            let going: Vec<_> = images.iter().map(|image| state.going.get(&known_of(image)).cloned()).collect();
            if going.iter().all(Option::is_none) {
                return None;
            }
            state.waiting.push(chat.to_owned());
            (going, Waiting { ahead: self, chat })
        };
        let mut ready = Ready { named: Vec::new(), inside: Vec::new(), sizes: Vec::new() };
        for (image, going) in images.iter().zip(going) {
            let there = match &going {
                Some(going) => going.over().await,
                None => false,
            };
            let copy = going.as_ref().and_then(|going| going.light.get());
            let inside = copy.map_or_else(|| image.clone(), Picture::block);
            let mut named = inside.clone();
            if let Some(going) = going.as_ref().filter(|_| there) {
                named["data"] = json!(format!("ahead:{}", going.id));
            }
            ready.named.push(named);
            ready.inside.push(inside);
            ready.sizes.push(copy.and_then(|copy| copy.size));
        }
        Some(ready)
    }

    /// Whether a message to `chat` waits for its pictures: what is asked there goes behind it.
    pub fn waits(&self, chat: &str) -> bool {
        self.state.lock().unwrap().waiting.iter().any(|each| each == chat)
    }

    /// The message with these is sent, or the server has let go of one: none of them is known any more.
    pub fn forget(&self, images: &[Value]) {
        let mut state = self.state.lock().unwrap();
        for image in images {
            state.going.remove(&known_of(image));
        }
    }
}

/// Brings a picture up; whether the server has all of it then.
async fn carry<Part, Asked>(going: &Going, data: &str, part: &Part) -> bool
where
    Part: Fn(Value) -> Asked,
    Asked: Future<Output = Option<bool>>,
{
    let mut parts = data.as_bytes().chunks(PART).enumerate();
    let count = parts.len();
    let mut on_way = FuturesUnordered::new();
    let (mut beside, mut whole) = (FEW, false);
    loop {
        while on_way.len() < beside && !going.stopped.load(Ordering::SeqCst) {
            let Some((at, bytes)) = parts.next() else { break };
            // Base64: no character is longer than a byte.
            let Ok(piece) = std::str::from_utf8(bytes) else { return false };
            let asked = part(json!({ "id": going.id, "at": at, "parts": count, "data": piece }));
            on_way.push(async move {
                let began = Instant::now();
                (asked.await, began.elapsed())
            });
        }
        let Some((answer, took)) = on_way.next().await else { return whole };
        let Some(now_whole) = answer else { return false };
        if took < QUICK {
            beside = (beside + 1).min(MANY);
        } else if took > SLOW {
            beside = FEW;
        }
        whole |= now_whole;
    }
}

/// A message's text whose markers say the sizes its pictures go in (`[Image #1, 2560x1440]`): of the light copies.
pub fn with_sizes(text: &str, sizes: &[Option<(u32, u32)>]) -> String {
    const MARK: &str = "[Image #";
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(MARK) {
        out.push_str(&rest[..at]);
        let marker = &rest[at..];
        let resized = marker.find(']').and_then(|end| {
            let (number, said) = marker[MARK.len()..end].split_once(", ")?;
            let (width, height) = said.split_once('x')?;
            width.parse::<u32>().ok()?;
            height.parse::<u32>().ok()?;
            let (width, height) = (*sizes.get(number.parse::<usize>().ok()?.checked_sub(1)?)?)?;
            Some((format!("{MARK}{number}, {width}x{height}]"), end + 1))
        });
        let (words, over) = resized.unwrap_or_else(|| (MARK.to_owned(), MARK.len()));
        out.push_str(&words);
        rest = &marker[over..];
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use std::future::Ready as Now;
    use tokio::sync::oneshot;

    const NO_COPY: Option<Now<Option<Picture>>> = None;

    fn picture(parts: usize, letter: &str) -> Value {
        json!({ "type": "image", "data": letter.repeat((parts - 1) * PART + 20_000), "mimeType": "image/png" })
    }

    fn data(image: &Value) -> &str {
        image["data"].as_str().unwrap()
    }

    type Asks = VecDeque<(Value, oneshot::Sender<Option<bool>>)>;

    /// A server that takes a part when the test says so, after a second and a half by the clock, or `took`.
    struct Line {
        asked: Arc<Mutex<Asks>>,
        ahead: Arc<PicturesAhead>,
        took: Duration,
    }

    impl Line {
        fn new(took: u64) -> Self {
            Line { asked: Arc::default(), ahead: Arc::default(), took: Duration::from_millis(took) }
        }

        async fn start(&self, image: &Value) {
            let asked = Arc::clone(&self.asked);
            let part = move |args: Value| {
                let (answer, answered) = oneshot::channel();
                asked.lock().unwrap().push_back((args, answer));
                async move { answered.await.ok().flatten() }
            };
            if let Some(way) = self.ahead.start(data(image), NO_COPY, Some(part)) {
                tokio::spawn(way);
            }
            settled().await;
        }

        /// The parts that wait: each one's place and its first letter.
        fn on_way(&self) -> Vec<(u64, char)> {
            let asked = self.asked.lock().unwrap();
            asked.iter().map(|(part, _)| (part["at"].as_u64().unwrap(), data(part).chars().next().unwrap())).collect()
        }

        /// Answers the next one that waits.
        async fn take(&self, answer: Option<bool>) {
            tokio::time::advance(self.took).await;
            let (_, asked) = self.asked.lock().unwrap().pop_front().unwrap();
            let _ = asked.send(answer);
            settled().await;
        }

        /// A message with `image`, once it is ready: what its picture goes as.
        fn send(&self, image: &Value) -> tokio::task::JoinHandle<Option<Value>> {
            let (ahead, images) = (Arc::clone(&self.ahead), vec![image.clone()]);
            tokio::spawn(async move { ahead.ready("chat", &images).await.map(|ready| ready.named[0].clone()) })
        }
    }

    async fn settled() {
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
    }

    #[tokio::test(start_paused = true)]
    async fn few_parts_are_on_the_line_and_the_message_names_the_picture_once_it_is_there() {
        let line = Line::new(1_500);
        let image = picture(4, "a");
        line.start(&image).await;
        line.start(&image).await;
        assert_eq!(line.on_way(), [(0, 'a'), (1, 'a')]);
        let id = line.asked.lock().unwrap()[0].0["id"].as_str().unwrap().to_owned();
        assert!((8..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
        let sent = line.send(&image);
        settled().await;
        assert!(line.ahead.waits("chat") && !line.ahead.waits("another"));
        line.take(Some(false)).await;
        assert_eq!(line.on_way(), [(1, 'a'), (2, 'a')]);
        line.take(Some(false)).await;
        line.take(Some(false)).await;
        assert_eq!(line.on_way(), [(3, 'a')]);
        assert_eq!(data(&line.asked.lock().unwrap()[0].0).len(), 20_000);
        assert!(!sent.is_finished());
        line.take(Some(true)).await;
        let goes = json!({ "type": "image", "data": format!("ahead:{id}"), "mimeType": "image/png" });
        assert_eq!(sent.await.unwrap(), Some(goes));
        assert!(!line.ahead.waits("chat"));
    }

    #[tokio::test(start_paused = true)]
    async fn a_quick_line_gets_one_more_beside_with_each_answer_and_a_slow_one_two_again() {
        let mut line = Line::new(30);
        line.start(&picture(40, "a")).await;
        assert_eq!(line.on_way().len(), 2);
        for beside in 3..=16 {
            line.take(Some(false)).await;
            assert_eq!(line.on_way().len(), beside);
        }
        line.take(Some(false)).await;
        assert_eq!(line.on_way().len(), 16);
        line.took = Duration::from_millis(1_500);
        for _ in 0..15 {
            line.take(Some(false)).await;
        }
        assert_eq!(line.on_way().len(), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn whatever_goes_wrong_on_the_way_the_picture_goes_inside() {
        let image = picture(1, "a");
        // The way up failed; replaced on the way, the new server never had all of it.
        for answer in [None, Some(false)] {
            let line = Line::new(30);
            line.start(&image).await;
            let sent = line.send(&image);
            line.take(answer).await;
            assert_eq!(sent.await.unwrap(), Some(image.clone()));
        }
        // Nobody brings it any more.
        let line = Line::new(30);
        let never = |_: Value| std::future::pending::<Option<bool>>();
        drop(line.ahead.start(data(&image), NO_COPY, Some(never)));
        assert_eq!(line.send(&image).await.unwrap(), Some(image.clone()));
        // A server that knows nothing of it, and one that let go of it.
        let older = Line::new(30);
        assert!(older.ahead.start(data(&image), NO_COPY, None::<fn(Value) -> Now<Option<bool>>>).is_none());
        assert_eq!(older.send(&image).await.unwrap(), None);
        line.ahead.forget(&[image.clone()]);
        assert_eq!(line.send(&image).await.unwrap(), None);
    }

    #[tokio::test(start_paused = true)]
    async fn taken_out_of_the_box_the_rest_of_it_stays_here_unless_it_left_with_a_message() {
        let line = Line::new(1_500);
        let (out, sent) = (picture(4, "a"), picture(3, "b"));
        line.start(&out).await;
        line.ahead.take_out(data(&out));
        line.start(&sent).await;
        line.ahead.claim(&[sent.clone()]);
        line.ahead.take_out(data(&sent));
        line.take(Some(false)).await;
        assert_eq!(line.on_way(), [(1, 'a')]);
        line.take(Some(false)).await;
        // Nothing more of the first; the second begins once the first's last answers are here.
        assert_eq!(line.on_way(), [(0, 'b'), (1, 'b')]);
        line.take(Some(false)).await;
        assert_eq!(line.on_way(), [(1, 'b'), (2, 'b')]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_heavy_picture_goes_as_its_light_copy_named_or_inside() {
        let image = picture(20, "a");
        assert!(heavy("image/png", data(&image)) && !heavy("image/gif", data(&image)));
        assert!(!heavy("image/jpeg", data(&picture(8, "a"))));
        let copy = Picture { mime: "image/webp".into(), data: "b".repeat(PART), bytes: 24_576, size: Some((2560, 1440)) };
        for there in [true, false] {
            let ahead = PicturesAhead::default();
            let part = move |part: Value| std::future::ready((data(&part).starts_with('b') && there).then_some(true));
            tokio::spawn(ahead.start(data(&image), Some(std::future::ready(Some(copy.clone()))), Some(part)).unwrap());
            let ready = ahead.ready("chat", &[image.clone()]).await.unwrap();
            assert_eq!(ready.inside, [copy.block()]);
            assert_eq!(ready.named[0]["mimeType"], "image/webp");
            assert_eq!(data(&ready.named[0]).starts_with("ahead:"), there);
            assert_eq!(ready.sizes, [Some((2560, 1440))]);
        }
    }

    #[test]
    fn a_marker_says_the_size_its_picture_goes_in() {
        let sizes = [Some((2560, 1440)), None];
        let text = "[Image #1, 3840x2160] and [Image #2, 10x20], [Image #1], [Image #1, wide] [Image #3, 1x1] [Image #";
        let said = "[Image #1, 2560x1440] and [Image #2, 10x20], [Image #1], [Image #1, wide] [Image #3, 1x1] [Image #";
        assert_eq!(with_sizes(text, &sizes), said);
    }
}
