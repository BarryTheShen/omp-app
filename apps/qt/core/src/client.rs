//! One connection to the server, as `@omp-app/client` makes it: a WebSocket at `/ws` offering the socket protocol and the
//! device's key (`omp-app.device.<key>`), with the server's own address as its Origin (the server allows that for its
//! own pages, and an app has no page); then `hello`, answered by `welcome`. Calls are matched to their results by id;
//! a subscription's events come on its own channel. When the link ends, every waiting call fails and `ended` says why:
//! a refusal (not paired, or a revoked key: pair again) or a lost link (try again, `backoff.rs`).

use crate::frames::Frames;
use crate::origin::socket_url;
use crate::owed::{Look, Owed};
use crate::protocol::{
    LIGHT_WANTS,
    is_device_key, AppError, ClientFrame, ClientInfo, Event, ServerFrame, Welcome, APP_PROTOCOL,
    SOCKET_DEVICE_PROTOCOL_PREFIX, SOCKET_PROTOCOL,
};
use futures_util::{SinkExt, StreamExt};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpStream;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot, watch};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::Message;

/// How much was heard of the server that an answer on its way may lack: its events, and the answers to changes.
static NEWS: AtomicU64 = AtomicU64::new(0);

pub fn news() -> u64 {
    NEWS.load(Ordering::Relaxed)
}

/// A first try that is not welcomed within this time is dropped (`Connection::open`'s `within`).
pub const WELCOME_WITHIN: Duration = Duration::from_secs(12);
/// The most a try is given once earlier ones timed out: on a plane's Wi-Fi (1.5 s round trips, lost packets) the TLS
/// handshake and the welcome alone can take longer than `WELCOME_WITHIN`, and a limit that never grows never connects.
pub const LONGEST_WELCOME_WITHIN: Duration = Duration::from_secs(48);
/// A link that brought nothing for this long is asked whether it still answers (`Connection::check`): on a plane's
/// Wi-Fi a link dies without closing, and the app went on saying Connected, a reply Working, for minutes.
pub const QUIET_BEFORE_CHECK: Duration = Duration::from_secs(20);
/// The least a check waits for its answer; a slow link's measured round trips stretch it (`Connection::check_within`).
pub const ANSWER_WITHIN: Duration = Duration::from_secs(15);
/// A link of a server that beats (`host.link-beat`, a small frame on a link quiet for 5 s) silent this long is taken for
/// dead once a spare is ready: two beats and the way back (the web app's `linkSilentTooLongMs`).
pub const BEAT_SILENT_TOO_LONG: Duration = Duration::from_secs(11);
/// A silent link gets a spare this long before it is taken for dead, so the spare is ready by then.
pub const SPARE_BEFORE_DEAD: Duration = Duration::from_secs(4);
/// A silent link whose spare is not welcomed is kept until this many times `BEAT_SILENT_TOO_LONG`: on a bad link both stall
/// alike, and a link dropped then lost the replies still on it for a new one no faster.
pub const SILENT_KEPT_TIMES: u32 = 3;
/// A spare not welcomed after this long gets another beside it: a handshake's first packet that a dead line lost is sent
/// again only after 1, 3, 7 and 15 s, however soon the line is back.
pub const SPARE_AGAIN_AFTER: Duration = Duration::from_secs(3);
/// A try not welcomed after this long (or its usual time, when longer) gets a spare beside it: on a lossy link a lost
/// handshake packet costs a resend of a second or more, which the spare's own handshake skips.
pub const SPARE_AFTER: Duration = Duration::from_millis(1_500);

/// Why a connection ended, or never began.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum Ended {
    /// The server does not know this device's key (never paired, or the pairing was ended): pair again.
    #[error("This computer is not paired with the server.")]
    Unpaired,
    /// The server does not take connections from this address.
    #[error("The server does not allow connections from {0}.")]
    Origin(String),
    /// The link went down or could not be made; trying again may work.
    #[error("{0}")]
    Lost(String),
    /// The server speaks another protocol, or sent what this app does not read.
    #[error("The server answered in a way this app does not know: {0}")]
    Protocol(String),
    /// This app closed it.
    #[error("Closed.")]
    Closed,
}

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum CallError {
    #[error("{}", .0.message)]
    App(AppError),
    #[error("{0}")]
    Ended(Ended),
}

/// A call's answer, and how many characters it came as.
type Answered = (Result<Value, AppError>, usize);
type Waiting = HashMap<String, oneshot::Sender<Answered>>;
type Streams = HashMap<String, mpsc::UnboundedSender<Event>>;

struct Shared {
    waiting: Mutex<Waiting>,
    streams: Mutex<Streams>,
    /// Calls whose answer goes into a chat's stream as its events, in its place among them (`subscribe`): the call's id
    /// and the stream.
    catching_up: Mutex<HashMap<String, String>>,
    ended: watch::Sender<Option<Ended>>,
    /// When the link last brought anything: bytes of a frame still arriving count (`Heard`).
    heard: Arc<Mutex<std::time::Instant>>,
    /// The newest small answers' round trips (`Shared::take`), at most `ROUND_TRIP_SAMPLES`: their median is how slow
    /// the link usually is (`Shared::usual_round_trip`).
    round_trips: Mutex<VecDeque<Duration>>,
    /// When each call went out, for the link's speed (`kb_per_second`), and what may not have got there (`owed.rs`).
    owed: Mutex<Owed>,
    /// Large answers' sizes over their times since their calls went out, averaged (the web client's `kbPerSecond`).
    kb_per_second: Mutex<Option<f64>>,
}

/// What a stream brings first (its payload's `kind`) when the server no longer held what came before it: whoever follows
/// it reads that again.
pub const HISTORY_LOST: &str = "history_lost";
/// The small news a server sends on a quiet link (the contracts' `LINK_BEAT_STREAM`).
const LINK_BEAT: &str = "A0.app/beat";
/// A chat's stream is this and its id.
const CHAT_EVENTS: &str = "A0.chatSession/event/";

/// An answer this big (in text, before the link's compression) measures the link's speed; smaller ones measure mostly
/// its delay. As the web client (`SPEED_SAMPLE_CHARS`).
const SPEED_SAMPLE_CHARS: usize = 64 * 1024;
/// Under this many KB a second (answers' text) a link is slow: the web client's `slowLink`. The owner's laptop path
/// from China carried about 6 KB/s compressed while its checks answered in 260 ms (Dec 20), under the 400 ms that
/// alone marked a link slow.
const SLOW_KB_PER_SECOND: f64 = 2048.0;
/// An answer this small measures the link's delay: its call's round trip goes into the usual one. A server that beats
/// (`host.link-beat`) is never checked, so without these the usual round trip stayed unknown, and a link with 450 ms of
/// delay was taken as fast whenever its welcome came in under 1.5 s: the first window was read whole (284 KB at 8 KB/s,
/// a 42 s open on the plane rig, Dec 20) instead of small.
const DELAY_SAMPLE_CHARS: usize = 4 * 1024;
/// How many of the newest small answers the usual round trip is the median of.
const ROUND_TRIP_SAMPLES: usize = 9;

impl Shared {
    fn end(&self, why: Ended) {
        // The first reason stays: a refusal is not overwritten by the lost link that follows it.
        self.ended.send_if_modified(|now| {
            if now.is_some() {
                return false;
            }
            *now = Some(why);
            true
        });
        // Dropping the senders fails every waiting call and ends every subscription.
        self.waiting.lock().unwrap().clear();
        self.owed.lock().unwrap().clear();
        self.streams.lock().unwrap().clear();
    }

    /// Resolves `LAST_WORDS` after the link ended: what was still to go out on it has gone by then, or never will (a
    /// socket that takes nothing any more held its tasks for the quarter of an hour TCP goes on trying).
    async fn over(&self) {
        let mut ended = self.ended.subscribe();
        while ended.borrow_and_update().is_none() {
            if ended.changed().await.is_err() {
                break;
            }
        }
        tokio::time::sleep(LAST_WORDS).await;
    }
}

/// How long what was sent on a link before it closed may take to go out.
const LAST_WORDS: Duration = Duration::from_secs(10);

pub struct Connection {
    /// Tells this link from every other one of the app's.
    number: u64,
    pub welcome: Welcome,
    /// From starting to connect to the server's welcome: the address's lookup, TCP, TLS and the handshake.
    welcome_took: Duration,
    out: mpsc::UnboundedSender<Message>,
    shared: Arc<Shared>,
    next_id: AtomicU64,
    /// Each call's time, for the server's slow-load alarm (`times.rs`).
    times: Mutex<crate::times::CallTimes>,
}

/// The socket under the WebSocket, noting when bytes arrive. The WebSocket hands over a frame only once it is whole, and
/// over a slow link one big frame (a chat's first window, 510 KB, from China) takes longer than a link check waits:
/// counting whole frames, the check found nothing, called the server gone and connected again, and the chat never
/// loaded (Dec 19, from delta). Any bytes are the link answering.
struct Heard<S> {
    inner: S,
    heard: Arc<Mutex<std::time::Instant>>,
}

impl<S: AsyncRead + Unpin> AsyncRead for Heard<S> {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let polled = Pin::new(&mut self.inner).poll_read(cx, buf);
        if matches!(polled, Poll::Ready(Ok(()))) && buf.filled().len() > before {
            *self.heard.lock().unwrap() = std::time::Instant::now();
        }
        polled
    }
}

impl<S: AsyncWrite + Unpin> AsyncWrite for Heard<S> {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &[u8]) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.inner).poll_write(cx, buf)
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

/// The server's host and port from the socket's address (`wss` 443, `ws` 80 when none is written).
fn host_port(uri: &tokio_tungstenite::tungstenite::http::Uri) -> Option<(String, u16)> {
    let host = uri.host()?.trim_start_matches('[').trim_end_matches(']').to_owned();
    let port = uri.port_u16().unwrap_or(if uri.scheme_str() == Some("wss") { 443 } else { 80 });
    Some((host, port))
}

/// A link that broke, in words for the person: the error's own name its library's pages. They are in the app's log.
fn broke(error: &tokio_tungstenite::tungstenite::Error) -> Ended {
    crate::probe::emit("link-broke", &serde_json::json!({ "error": error.to_string() }));
    Ended::Lost("The connection broke.".into())
}

/// The reason a close frame gives: the server's codes for a refused device (`server.ts`), else a lost link.
fn ended_by_close(code: u16, reason: &str, origin: &str) -> Ended {
    match code {
        4401 => Ended::Unpaired,
        4403 => Ended::Origin(origin.to_owned()),
        _ if reason.is_empty() => Ended::Lost(format!("The server closed the connection ({code}).")),
        _ => Ended::Lost(format!("The server closed the connection: {reason}.")),
    }
}

/// `work`, begun here and now: a call in it has gone out as this returns, ahead of any made after it. What is left of it, to
/// be spawned; None when that was all.
pub fn begun<Work: Future<Output = ()>>(work: Work) -> Option<Pin<Box<Work>>> {
    let mut work = Box::pin(work);
    let waker = futures_util::task::noop_waker();
    work.as_mut().poll(&mut Context::from_waker(&waker)).is_pending().then_some(work)
}

impl Connection {
    /// Connects as `open` does, with a spare try beside it once `spare_after` passed without a welcome: the first one
    /// welcomed is the link, the other is dropped (its socket closes). A refusal as not paired stands at once.
    pub async fn open_racing(
        origin: &str,
        key: &str,
        client: ClientInfo,
        within: Duration,
        spare_after: Duration,
    ) -> Result<Connection, Ended> {
        let first = Connection::open(origin, key, client.clone(), within);
        tokio::pin!(first);
        tokio::select! {
            result = &mut first => return result,
            () = tokio::time::sleep(spare_after) => {}
        }
        let second = Connection::open(origin, key, client, within);
        tokio::pin!(second);
        let (mut first_open, mut second_open) = (true, true);
        loop {
            tokio::select! {
                result = &mut first, if first_open => match result {
                    Ok(connection) => return Ok(connection),
                    Err(Ended::Unpaired) => return Err(Ended::Unpaired),
                    Err(why) if !second_open => return Err(why),
                    Err(_) => first_open = false,
                },
                result = &mut second, if second_open => match result {
                    Ok(connection) => return Ok(connection),
                    Err(Ended::Unpaired) => return Err(Ended::Unpaired),
                    Err(why) if !first_open => return Err(why),
                    Err(_) => second_open = false,
                },
            }
        }
    }

    /// Connects to `origin` with the device's `key` and waits for the server's welcome, each step for at most `within`.
    pub async fn open(origin: &str, key: &str, client: ClientInfo, within: Duration) -> Result<Connection, Ended> {
        if !is_device_key(key) {
            return Err(Ended::Unpaired);
        }
        let mut request = socket_url(origin)
            .into_client_request()
            .map_err(|error| Ended::Lost(format!("Not a server address: {error}")))?;
        let headers = request.headers_mut();
        let header = |text: String| HeaderValue::from_str(&text).map_err(|_| Ended::Unpaired);
        headers.insert("origin", header(origin.to_owned())?);
        headers.insert(
            "sec-websocket-protocol",
            header(format!("{SOCKET_PROTOCOL}, {SOCKET_DEVICE_PROTOCOL_PREFIX}{key}"))?,
        );
        let started = std::time::Instant::now();
        let heard = Arc::new(Mutex::new(std::time::Instant::now()));
        let (host, port) =
            host_port(request.uri()).ok_or_else(|| Ended::Lost("Not a server address: no host.".into()))?;
        let reached = Arc::clone(&heard);
        let (socket, _) = tokio::time::timeout(within, async move {
            let tcp = TcpStream::connect((host.as_str(), port))
                .await
                .map_err(|error| Ended::Lost(format!("The server could not be reached: {error}")))?;
            tokio_tungstenite::client_async_tls(request, Heard { inner: tcp, heard: reached })
                .await
                .map_err(|error| Ended::Lost(format!("The server could not be reached: {error}")))
        })
        .await
        .map_err(|_| Ended::Lost("The server did not answer in time.".into()))??;
        let (mut sink, mut source) = socket.split();
        let mut frames = Frames::default();

        let hello = ClientFrame::Hello {
            protocols: vec![APP_PROTOCOL.into()],
            client,
            wants: LIGHT_WANTS.iter().map(|want| (*want).to_owned()).collect(),
        };
        sink.send(Message::text(hello.to_text()))
            .await
            .map_err(|error| broke(&error))?;
        let welcome = tokio::time::timeout(within, async {
            while let Some(message) = source.next().await {
                match message.map_err(|error| broke(&error))? {
                    message @ (Message::Text(_) | Message::Binary(_)) => {
                        let text = frames.text(message).map_err(Ended::Protocol)?;
                        return match ServerFrame::parse(&text) {
                            Ok(ServerFrame::Welcome(welcome)) => Ok(welcome),
                            Ok(_) => Err(Ended::Protocol("a frame before the welcome".into())),
                            Err(error) => Err(Ended::Protocol(error.to_string())),
                        };
                    }
                    Message::Close(Some(frame)) => {
                        return Err(ended_by_close(frame.code.into(), &frame.reason, origin));
                    }
                    Message::Close(None) => return Err(Ended::Lost("The server closed the connection.".into())),
                    _ => {}
                }
            }
            Err(Ended::Lost("The server closed the connection.".into()))
        })
        .await
        .map_err(|_| Ended::Lost("The server did not welcome this app in time.".into()))??;
        if welcome.protocol != APP_PROTOCOL {
            return Err(Ended::Protocol(format!("protocol {}", welcome.protocol)));
        }
        let welcome_took = started.elapsed();

        let (ended, _) = watch::channel(None);
        let shared = Arc::new(Shared {
            waiting: Mutex::default(),
            streams: Mutex::default(),
            catching_up: Mutex::default(),
            ended,
            heard,
            round_trips: Mutex::default(),
            owed: Mutex::default(),
            kb_per_second: Mutex::default(),
        });
        let (out, mut outgoing) = mpsc::unbounded_channel::<Message>();

        let writer = Arc::clone(&shared);
        tokio::spawn(async move {
            let over = writer.over();
            tokio::pin!(over);
            loop {
                let sending = async {
                    let Some(message) = outgoing.recv().await else { return None };
                    let closing = matches!(message, Message::Close(_));
                    Some((sink.send(message).await, closing))
                };
                let sent = tokio::select! {
                    sent = sending => sent,
                    () = &mut over => return,
                };
                let Some((sent, closing)) = sent else { return };
                if let Err(error) = sent {
                    writer.end(broke(&error));
                    return;
                }
                if closing {
                    writer.end(Ended::Closed);
                    return;
                }
            }
        });

        let reader = Arc::clone(&shared);
        let origin = origin.to_owned();
        tokio::spawn(async move {
            let over = reader.over();
            tokio::pin!(over);
            let why = loop {
                let message = tokio::select! {
                    message = source.next() => message,
                    () = &mut over => return,
                };
                let Some(message) = message else {
                    break Ended::Lost("The connection ended.".into());
                };
                match message {
                    Err(error) => break broke(&error),
                    Ok(Message::Close(Some(frame))) => break ended_by_close(frame.code.into(), &frame.reason, &origin),
                    Ok(Message::Close(None)) => break Ended::Lost("The server closed the connection.".into()),
                    Ok(message @ (Message::Text(_) | Message::Binary(_))) => {
                        match frames.text(message).map_err(Ended::Protocol).and_then(|text| {
                            ServerFrame::parse(&text)
                                .map(|frame| (frame, text.len()))
                                .map_err(|error| Ended::Protocol(error.to_string()))
                        }) {
                            Ok((frame, chars)) => reader.take(frame, chars),
                            Err(why) => break why,
                        }
                    }
                    Ok(_) => {}
                }
            };
            reader.end(why);
        });

        static NUMBERS: AtomicU64 = AtomicU64::new(1);
        Ok(Connection {
            number: NUMBERS.fetch_add(1, Ordering::Relaxed),
            welcome,
            welcome_took,
            out,
            shared,
            next_id: AtomicU64::new(1),
            times: Mutex::new(crate::times::CallTimes::default()),
        })
    }

    /// A link where a large read takes seconds (a relay across a border, a plane's Wi-Fi): its welcome took over 1.5 s,
    /// its checks answer in over 400 ms, or large answers came at under 2 MB a second, as the web app judges it
    /// (`slowLink`). Its chat windows are read small.
    pub fn slow(&self) -> bool {
        let checks = self.shared.usual_round_trip().unwrap_or_default();
        let speed = self.shared.kb_per_second.lock().unwrap().unwrap_or(f64::INFINITY);
        self.welcome_took > Duration::from_millis(1_500) || checks > Duration::from_millis(400) || speed < SLOW_KB_PER_SECOND
    }

    /// This link's number: no other link of the app has it (a new link may well stand at a gone one's address). From 1.
    pub fn number(&self) -> u64 {
        self.number
    }

    fn id(&self) -> String {
        self.next_id.fetch_add(1, Ordering::Relaxed).to_string()
    }

    fn send(&self, frame: &ClientFrame) -> Result<(), Ended> {
        self.send_text(frame.to_text())
    }

    fn send_text(&self, text: String) -> Result<(), Ended> {
        if let Some(why) = self.ended() {
            return Err(why);
        }
        self.out.send(Message::text(text)).map_err(|_| self.ended().unwrap_or(Ended::Closed))
    }

    /// Why the connection ended; None while it is up.
    pub fn ended(&self) -> Option<Ended> {
        self.shared.ended.borrow().clone()
    }

    /// Resolves once the connection has ended, with the reason.
    pub async fn wait_ended(&self) -> Ended {
        let mut watch = self.shared.ended.subscribe();
        loop {
            if let Some(why) = watch.borrow_and_update().clone() {
                return why;
            }
            if watch.changed().await.is_err() {
                return Ended::Closed;
            }
        }
    }

    /// Calls `port`'s `method` with `args` and waits for its result. A failed call, a slow one, and the ones a person's
    /// action makes are written down as `call` probes (`probe.rs`): the method, how long, and the error.
    pub async fn call(&self, port: &str, method: &str, args: Value) -> Result<Value, CallError> {
        let started = std::time::Instant::now();
        // A chat's request carries omp's method (prompt, steer, abort…), never the message.
        let asked = (port == "A0.chatSession" && method == "request")
            .then(|| args["method"].as_str().map(str::to_owned))
            .flatten();
        let outcome = self.call_once(port, method, args).await;
        let ms = started.elapsed().as_millis();
        // The slow-load alarm: the report goes without waiting for its answer (an older server refuses it, unseen).
        if let Some(kind) = crate::times::kind_of(port, method, asked.as_deref()) {
            let report = self.times.lock().unwrap().record(&kind, ms as u64, std::time::Instant::now());
            self.report_times(report);
        }
        if outcome.is_err() || ms >= crate::probe::SLOW_MS || crate::probe::always(port, method, asked.as_deref()) {
            let mut fields = serde_json::json!({ "port": port, "method": method, "ms": ms as u64 });
            if let Some(asked) = asked {
                fields["asked"] = Value::String(asked);
            }
            if let Err(error) = &outcome {
                fields["error"] = Value::String(error.to_string().chars().take(300).collect());
            }
            crate::probe::emit("call", &fields);
        }
        outcome
    }

    /// A send of the person's, from the press until the server took it, or `lost` with why: the server's alarm for slow
    /// and lost sends (the web client's `noteSend`).
    pub fn note_send(&self, kind: &str, ms: u64, lost: Option<crate::times::SendLost>) {
        let report = self.times.lock().unwrap().record_send(kind, ms, lost, std::time::Instant::now());
        self.report_times(report);
    }

    fn report_times(&self, report: Option<Value>) {
        if let Some(args) = report {
            let frame = ClientFrame::Call { id: self.id(), port: "A0.app".into(), method: "reportTimes".into(), args };
            let _ = self.send(&frame);
        }
    }

    async fn call_once(&self, port: &str, method: &str, args: Value) -> Result<Value, CallError> {
        let id = self.id();
        let (done, result) = oneshot::channel();
        self.shared.waiting.lock().unwrap().insert(id.clone(), done);
        let kind = crate::times::named(port, method, args["method"].as_str());
        let asked = crate::recorder::asked(kind, Some(id.clone()));
        let repeats = args["sendId"].is_string() || crate::again::asked_again(port, method, args["method"].as_str());
        let text = ClientFrame::Call { id: id.clone(), port: port.into(), method: method.into(), args }.to_text();
        self.shared.owed.lock().unwrap().went(&id, std::time::Instant::now(), text.len(), repeats);
        if let Err(why) = self.send_text(text) {
            self.shared.waiting.lock().unwrap().remove(&id);
            self.shared.owed.lock().unwrap().forget(&id);
            return Err(CallError::Ended(why));
        }
        match result.await {
            Ok((outcome, chars)) => {
                asked.answered(chars);
                if !repeats {
                    NEWS.fetch_add(1, Ordering::Relaxed);
                }
                outcome.map_err(CallError::App)
            }
            Err(_) => Err(CallError::Ended(self.ended().unwrap_or(Ended::Closed))),
        }
    }

    /// Follows `stream` (`<port>/<event>[/<scope>]`), from after `after_seq` when given; its events come on the channel,
    /// which ends with the connection. The server refuses a seq it no longer holds the events after (`conflict`: it keeps
    /// the newest frames only); the stream is then followed from now on, as the web client does. Unanswered, a long
    /// chat opened from 0 had no live events at all (live test, round 7). Its first event then says so (`HISTORY_LOST`),
    /// and a chat's brings what omp has of a reply so far, which the events after it add to: a chat opened during a long
    /// reply showed nothing of it until it ended.
    pub fn subscribe(&self, stream: &str, after_seq: Option<u64>) -> Result<mpsc::UnboundedReceiver<Event>, Ended> {
        let (events, receiver) = mpsc::unbounded_channel();
        self.shared.streams.lock().unwrap().insert(stream.to_owned(), events);
        let id = self.id();
        if after_seq.is_some() {
            if let Ok(runtime) = tokio::runtime::Handle::try_current() {
                let (done, answer) = oneshot::channel();
                self.shared.waiting.lock().unwrap().insert(id.clone(), done);
                let (out, shared, key) = (self.out.clone(), Arc::clone(&self.shared), stream.to_owned());
                let (again, live) = (self.id(), self.id());
                runtime.spawn(async move {
                    let Ok((Err(refused), _)) = answer.await else { return };
                    if refused.code != "conflict" {
                        return;
                    }
                    let lost = Event {
                        stream: key.clone(),
                        seq: 0,
                        from: None,
                        payload: serde_json::json!({ "kind": HISTORY_LOST }),
                    };
                    if shared.streams.lock().unwrap().get(&key).is_none_or(|events| events.send(lost).is_err()) {
                        return;
                    }
                    let frame = ClientFrame::Subscribe { id: again, stream: key.clone(), after_seq: None };
                    let _ = out.send(Message::text(frame.to_text()));
                    if let Some(thread_id) = key.strip_prefix(CHAT_EVENTS) {
                        let args = serde_json::json!({ "threadId": thread_id, "method": "live_events", "params": {} });
                        shared.catching_up.lock().unwrap().insert(live.clone(), key.clone());
                        let (port, method) = ("A0.chatSession".into(), "request".into());
                        let _ = out.send(Message::text(ClientFrame::Call { id: live, port, method, args }.to_text()));
                    }
                });
            }
        }
        let frame = ClientFrame::Subscribe { id: id.clone(), stream: stream.into(), after_seq };
        if let Err(why) = self.send(&frame) {
            self.shared.streams.lock().unwrap().remove(stream);
            self.shared.waiting.lock().unwrap().remove(&id);
            return Err(why);
        }
        Ok(receiver)
    }

    /// Whether the server's welcome said `key` is available (an older server's does not list it: false).
    pub fn has_capability(&self, key: &str) -> bool {
        self.welcome.capabilities[key]["state"] == "available"
    }

    /// Every capability the server's welcome said is available.
    pub fn capabilities(&self) -> impl Iterator<Item = &str> {
        let all = self.welcome.capabilities.as_object();
        all.into_iter().flatten().filter(|(_, what)| what["state"] == "available").map(|(key, _)| key.as_str())
    }

    pub fn unsubscribe(&self, stream: &str) {
        if self.shared.streams.lock().unwrap().remove(stream).is_some() {
            let _ = self.send(&ClientFrame::Unsubscribe { id: self.id(), stream: stream.into() });
        }
    }

    /// How long the link has brought nothing.
    pub fn quiet(&self) -> Duration {
        self.shared.heard.lock().unwrap().elapsed()
    }

    /// Resolves once no call waits for its answer, whatever else comes over the link, at most `NO_LONGER`: for what is read
    /// before anyone asks for it, one small call after the other (the web's `whenNoneWaits`). A file clicked while the
    /// threads were read ahead stood seconds behind them on a slow line.
    pub async fn when_none_waits(&self) {
        const LOOK: Duration = Duration::from_millis(100);
        const NO_LONGER: Duration = Duration::from_secs(10);
        let asked = std::time::Instant::now();
        while !self.shared.waiting.lock().unwrap().is_empty() && asked.elapsed() < NO_LONGER {
            tokio::time::sleep(LOOK).await;
        }
    }

    /// How long a check waits for its answer: `ANSWER_WITHIN`, or six of the link's usual round trips when that is
    /// longer (a satellite link answers in seconds), at most a minute.
    pub fn check_within(&self) -> Duration {
        let usual = self.shared.usual_round_trip().unwrap_or_default();
        (usual * 6).clamp(ANSWER_WITHIN, Duration::from_secs(60))
    }

    /// Asks the server whether the link still answers, waiting `within`. An answer, or any other frame meanwhile (a slow
    /// link brings what came first), keeps it: true. Nothing at all ends it as lost (`wait_ended` then says so), so the
    /// app shows it is offline and connects again: false.
    pub async fn check(&self, within: Duration) -> bool {
        let asked = std::time::Instant::now();
        // Its answer's round trip goes into the usual one as every small answer's does (`Shared::take`).
        match tokio::time::timeout(within, self.call_once("A0.app", "health", serde_json::json!({}))).await {
            Ok(Ok(_)) => true,
            // Any answer came over the link.
            Ok(Err(CallError::App(_))) => true,
            Ok(Err(CallError::Ended(_))) => false,
            Err(_) => {
                if *self.shared.heard.lock().unwrap() > asked {
                    return true;
                }
                self.shared.end(Ended::Lost("The server stopped answering.".into()));
                self.close();
                false
            }
        }
    }

    /// Whether what was asked on the link gets there (`owed.rs`), looked at each second: a link that owes an answer too
    /// long is asked at once (its answer tells), and one that does not answer is to be replaced.
    pub fn look_at_owed(self: &Arc<Self>) -> Look {
        let quickest = self.shared.round_trips.lock().unwrap().iter().min().copied().unwrap_or_default();
        let mut owed = self.shared.owed.lock().unwrap();
        let now = std::time::Instant::now();
        let look = owed.look(now, quickest);
        if look == Look::AskLink {
            owed.asks_link(now);
            drop(owed);
            let link = Arc::clone(self);
            tokio::spawn(async move { link.call_once("A0.app", "health", serde_json::json!({})).await });
        }
        look
    }

    /// Closes the connection: what was sent on it still goes out (`over`), and waiting calls fail at once with `Closed`,
    /// also when the socket takes nothing any more (a picture's message hung there behind the close for many minutes).
    pub fn close(&self) {
        let _ = self.out.send(Message::Close(Some(tokio_tungstenite::tungstenite::protocol::CloseFrame {
            code: CloseCode::Normal,
            reason: "closed".into(),
        })));
        self.shared.end(Ended::Closed);
    }

    /// How long it took from the first packet to the welcome.
    pub fn welcome_took(&self) -> Duration {
        self.welcome_took
    }
}

/// A piece of news as the recording names it: its stream without what it is of, and which kind of event it holds.
fn news_kind(event: &Event) -> String {
    let stream: Vec<&str> = event.stream.split('/').take(2).collect();
    let inner = event.payload["event"]["type"].as_str().or_else(|| event.payload["kind"].as_str());
    format!("news {}{}", stream.join("."), inner.map(|inner| format!(":{inner}")).unwrap_or_default())
}

impl Shared {
    /// One round trip of the link, among the newest ones (`slow`, `check_within`).
    fn note_round_trip(&self, took: Duration) {
        let mut newest = self.round_trips.lock().unwrap();
        newest.push_back(took);
        if newest.len() > ROUND_TRIP_SAMPLES {
            newest.pop_front();
        }
    }

    /// The link's usual round trip: the median (the lower of the middle two) of the newest small answers' times. An
    /// answer's time holds the server's too, and a call the server takes long over (an open waiting on omp, a cold stats
    /// read) is rare among the quick ones, so it does not move the median; on a slow link nearly every answer is slow.
    fn usual_round_trip(&self) -> Option<Duration> {
        let mut sorted: Vec<Duration> = self.round_trips.lock().unwrap().iter().copied().collect();
        if sorted.is_empty() {
            return None;
        }
        sorted.sort_unstable();
        Some(sorted[(sorted.len() - 1) / 2])
    }

    /// A frame from the server, `chars` long as it came (its text, before the link's compression).
    fn take(&self, frame: ServerFrame, chars: usize) {
        match frame {
            ServerFrame::Result { id, outcome } => {
                let took = self.owed.lock().unwrap().answered(&id, std::time::Instant::now());
                if let Some(took) = took {
                    if chars >= SPEED_SAMPLE_CHARS {
                        let sample = chars as f64 / 1024.0 / took.whole.as_secs_f64().max(0.001);
                        let mut speed = self.kb_per_second.lock().unwrap();
                        *speed = Some(speed.map_or(sample, |now| now + (sample - now) * 0.3));
                    } else if chars <= DELAY_SAMPLE_CHARS && took.usual {
                        self.note_round_trip(took.whole);
                    }
                }
                if let Some(stream) = self.catching_up.lock().unwrap().remove(&id) {
                    self.catch_up(&stream, &outcome);
                }
                if let Some(done) = self.waiting.lock().unwrap().remove(&id) {
                    let _ = done.send((outcome, chars));
                }
            }
            ServerFrame::Event(event) => {
                if event.stream != LINK_BEAT {
                    NEWS.fetch_add(1, Ordering::Relaxed);
                    let more = crate::recorder::More { kb: Some(chars as f64 / 1024.0), ..Default::default() };
                    crate::recorder::note(&news_kind(&event), more, std::time::Instant::now());
                }
                let mut streams = self.streams.lock().unwrap();
                if let Some(events) = streams.get(&event.stream) {
                    if events.send(event.clone()).is_err() {
                        streams.remove(&event.stream);
                    }
                }
            }
            // A second welcome is the server's own business (it never sends one); nothing waits on it.
            ServerFrame::Welcome(_) => {}
        }
    }

    /// Puts what omp has of a running reply (`live_events`) among the stream's events, where the answer came: the events
    /// after it go on from there. A chat host from before it refuses the call, and nothing comes.
    fn catch_up(&self, stream: &str, outcome: &Result<Value, AppError>) {
        let Ok(answer) = outcome else { return };
        let streams = self.streams.lock().unwrap();
        let Some(events) = streams.get(stream) else { return };
        for event in answer["events"].as_array().into_iter().flatten() {
            let payload = serde_json::json!({ "kind": "event", "event": event });
            let _ = events.send(Event { stream: stream.to_owned(), seq: 0, from: None, payload });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn what_is_begun_goes_out_in_its_order_and_what_is_left_ends_when_spawned() {
        let (out, mut sent) = mpsc::unbounded_channel();
        let (answer, answered) = oneshot::channel::<()>();
        let (over, ended) = oneshot::channel();
        let key = |key: char| {
            let out = out.clone();
            async move { out.send(key).unwrap() }
        };
        let pressed = key('a');
        let first = begun(async move {
            pressed.await;
            let _ = answered.await;
            let _ = over.send(());
        });
        assert!(begun(key('b')).is_none());
        assert_eq!((sent.try_recv(), sent.try_recv()), (Ok('a'), Ok('b')));
        tokio::spawn(first.expect("its answer is not here yet"));
        answer.send(()).unwrap();
        ended.await.unwrap();
    }

    #[tokio::test]
    async fn bytes_of_a_frame_still_arriving_count_as_the_link_answering() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let (mut server, client) = tokio::io::duplex(64);
        let long_ago = std::time::Instant::now() - Duration::from_secs(60);
        let heard = Arc::new(Mutex::new(long_ago));
        let mut socket = Heard { inner: client, heard: Arc::clone(&heard) };
        // A big frame's first bytes, its end not sent yet: no whole message, but the link is answering.
        server.write_all(&[0x81, 0x7e, 0x02, 0x00, b'{']).await.unwrap();
        let mut buf = [0u8; 8];
        assert_eq!(socket.read(&mut buf).await.unwrap(), 5);
        assert!(*heard.lock().unwrap() > long_ago);
        assert_eq!(
            host_port(&"wss://vm.example.ts.net/ws?frames=deflate".parse().unwrap()),
            Some(("vm.example.ts.net".into(), 443))
        );
        assert_eq!(host_port(&"ws://[::1]:4317/ws".parse().unwrap()), Some(("::1".into(), 4317)));
    }

    #[test]
    fn the_servers_refusals_are_told_apart_from_a_lost_link() {
        assert_eq!(ended_by_close(4401, "not paired", "https://h"), Ended::Unpaired);
        assert_eq!(ended_by_close(4403, "origin not allowed", "https://h"), Ended::Origin("https://h".into()));
        assert!(matches!(ended_by_close(1001, "", "https://h"), Ended::Lost(_)));
        assert!(matches!(ended_by_close(1011, "restarting", "https://h"), Ended::Lost(words) if words.contains("restarting")));
    }
}
