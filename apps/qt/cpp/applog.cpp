// The app's own log (`src/applog.rs`): Qt's message handler, set before anything else runs, has each message (QML's errors
// and warnings among them) written to the log file, one line each, and to stderr. A thread of its own writes them: the
// window's thread, which says most of them, waited for the disk at each one while other programs kept it busy.
// At 1 MiB the file starts again, the one before kept as `<file>.1`.
#include "applog.h"
#include "clicks.h"

#include <QColor>
#include <QCursor>
#include <QElapsedTimer>
#include <QTimer>
#include <QWindow>

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QMutex>
#include <QString>
#include <QtGlobal>

#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <deque>
#include <mutex>
#include <thread>

namespace {

constexpr qint64 LOG_BYTES = 1024 * 1024;

QString logPath;

/** The lines on their way: to the file, and as Qt shows them on stderr. Never taken down, as its thread outlives `main`. */
struct Lines
{
    struct Line
    {
        QByteArray kept;
        QByteArray shown;
    };
    std::mutex lock;
    std::condition_variable more;
    std::condition_variable none;
    std::deque<Line> waiting;
    bool writing = false;

    void give(Line line)
    {
        std::lock_guard held(lock);
        waiting.push_back(std::move(line));
        more.notify_one();
    }

    /** Waits until all of them are written, for a second at most. */
    void settle()
    {
        std::unique_lock held(lock);
        none.wait_for(held, std::chrono::seconds(1), [this] { return waiting.empty() && !writing; });
    }

    void run()
    {
        for (;;) {
            std::deque<Line> now;
            {
                std::unique_lock held(lock);
                more.wait(held, [this] { return !waiting.empty(); });
                now.swap(waiting);
                writing = true;
            }
            QFile file(logPath);
            if (file.size() > LOG_BYTES) {
                QFile::remove(logPath + QStringLiteral(".1"));
                QFile::rename(logPath, logPath + QStringLiteral(".1"));
            }
            if (file.open(QIODevice::Append | QIODevice::Text)) {
                for (const Line &line : now)
                    file.write(line.kept);
                file.close();
            }
            for (const Line &line : now)
                std::fwrite(line.shown.constData(), 1, static_cast<size_t>(line.shown.size()), stderr);
            std::fflush(stderr);
            std::lock_guard held(lock);
            writing = false;
            if (waiting.empty())
                none.notify_all();
        }
    }
};
Lines &lines()
{
    static Lines *const all = [] {
        auto *made = new Lines;
        std::thread([made] { made->run(); }).detach();
        return made;
    }();
    return *all;
}

const char *levelOf(QtMsgType type)
{
    switch (type) {
    case QtDebugMsg:
        return "debug";
    case QtInfoMsg:
        return "info";
    case QtWarningMsg:
        return "warning";
    case QtCriticalMsg:
        return "critical";
    case QtFatalMsg:
        return "fatal";
    }
    return "debug";
}

void keep(QtMsgType type, const QMessageLogContext &context, const QString &message)
{
    const QString category = context.category && qstrcmp(context.category, "default") != 0
        ? QStringLiteral(" [%1]").arg(QString::fromUtf8(context.category))
        : QString();
    const QString line = QStringLiteral("%1 %2%3 %4\n")
                             .arg(QDateTime::currentDateTime().toString(Qt::ISODateWithMs),
                                  QString::fromUtf8(levelOf(type)), category,
                                  QString(message).replace(QLatin1Char('\n'), QStringLiteral(" | ")));
    const QString shown = qFormatLogMessage(type, context, message);
    lines().give({line.toUtf8(), shown.isNull() ? QByteArray() : shown.toLocal8Bit() + '\n'});
    // Qt ends the app after this one.
    if (type == QtFatalMsg)
        lines().settle();
}

} // namespace

// How long the app has run, from before anything else (the probes' `shown` and `stall` lines).
QElapsedTimer sinceStart;

void install_app_log(rust::Str path)
{
    sinceStart.start();
    logPath = QString::fromUtf8(path.data(), static_cast<qsizetype>(path.size()));
    QDir().mkpath(QFileInfo(logPath).absolutePath());
    qInstallMessageHandler(keep);
}

// ---- Probes (thread "Desktop app: probes and logs"): what the person did, as lines in the same log ----------------
// One line each, `info [omp.probe] <kind> {json}`: every click with the control it landed on (its accessible name, a
// button's own words or its object name, and its kind), key chords with Ctrl, Alt or Meta (never plain typing), the
// window gaining or losing focus, and at start the display server and scale. The server gets these lines too: what
// stands in a field, and the text of a chat, a thread or a command, is never read for them (`nameOf`).

#include <QEvent>
#include <QGuiApplication>
#include <QJsonDocument>
#include <QJsonObject>
#include <QKeyEvent>
#include <QKeySequence>
#include <QLoggingCategory>
#include <QMouseEvent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQmlProperty>
#include <QQuickItem>
#include <QQuickWindow>
#include <QRegularExpression>
#include <QScreen>
#include <QJsonArray>
#include <QSet>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <csignal>
#include <cstdlib>
#include <cxxabi.h>
#include <execinfo.h>
#include <fcntl.h>
#include <pthread.h>
#include <thread>
#include <unistd.h>
#include <utility>

namespace {

Q_LOGGING_CATEGORY(probeLog, "omp.probe")

void probe(const char *kind, const QJsonObject &fields)
{
    qCInfo(probeLog).noquote() << kind << QString::fromUtf8(QJsonDocument(fields).toJson(QJsonDocument::Compact));
}

/** Who hears of the person's steps, the slow moments and the use of the app (`install_probes`): the recording. */
rust::Fn<void(rust::Str)> tellStep;
rust::Fn<void(rust::Str, rust::Str, double)> tellMoment;
rust::Fn<void(double)> tellUsed;

/** What the person did (`click Send`, `types`, `scrolls`) or the window went through, in the recording. */
void step(const QString &what)
{
    const QByteArray text = what.toUtf8();
    tellStep(rust::Str(text.constData(), static_cast<size_t>(text.size())));
}

/** A moment the person may have noticed (the contracts' `DeviceEvent`), begun `ago` ms ago, for the server. */
void moment(const char *kind, const QJsonObject &fields, qint64 ago)
{
    const QByteArray json = QJsonDocument(fields).toJson(QJsonDocument::Compact);
    tellMoment(rust::Str(kind), rust::Str(json.constData(), static_cast<size_t>(json.size())), static_cast<double>(ago));
}

/** A QML type's name as written in QML: `ToolButton` for `ToolButton_QMLTYPE_12`, `Rectangle` for `QQuickRectangle`. */
QString kindOf(const QObject *object)
{
    QString name = QString::fromUtf8(object->metaObject()->className());
    name.remove(QRegularExpression(QStringLiteral("_QMLTYPE_\\d+$|_QML_\\d+$")));
    if (name.startsWith(QStringLiteral("QQuick")))
        name = name.mid(6);
    return name;
}

/** A button, a tab, an entry of a menu: its words are the app's own. */
bool isControl(const QQuickItem *item)
{
    return item->inherits("QQuickAbstractButton");
}

/**
 * What a person or a screen reader would call the item: its Accessible.name, else a control's own words, else its
 * objectName. The words of any other item are what somebody typed (a password, hidden or not) or what a chat shows.
 */
QString nameOf(QQuickItem *item)
{
    // An item on its way out (a row just taken from its list) is still in the window with a context that is no longer
    // valid, and reading an attached property through that one crashes.
    QQmlContext *context = qmlContext(item);
    if (context && context->isValid()) {
        const QVariant accessible = QQmlProperty(item, QStringLiteral("Accessible.name"), context).read();
        if (accessible.isValid() && !accessible.toString().isEmpty())
            return accessible.toString().left(80);
    }
    if (isControl(item)) {
        const QString text = item->property("text").toString();
        if (!text.isEmpty())
            return text.left(80);
    }
    return item->objectName();
}

/**
 * The first visible text inside a control (its own children first, then theirs), a few levels deep: a button whose label
 * is a child. Empty when none.
 */
QString textWithin(QQuickItem *item, int depth = 4)
{
    if (depth == 0)
        return {};
    const QList<QQuickItem *> children = item->childItems();
    for (QQuickItem *child : children) {
        if (!child->isVisible())
            continue;
        const QVariant text = child->property("text");
        if (text.isValid() && !text.toString().trimmed().isEmpty())
            return text.toString().trimmed().left(80);
    }
    for (QQuickItem *child : children) {
        if (!child->isVisible())
            continue;
        const QString found = textWithin(child, depth - 1);
        if (!found.isEmpty())
            return found;
    }
    return {};
}

/** A frame drawn over other items: every click inside a window named the window's own (Dec 25). */
bool onlyLine(const QQuickItem *item)
{
    return item->childItems().isEmpty() && item->inherits("QQuickRectangle")
        && item->property("color").value<QColor>().alpha() == 0;
}

/**
 * The topmost, deepest visible item under `point` (window coordinates): every child is searched, the last painted
 * first, since a container may have no size of its own while its children do (a parent that does not hold the point
 * says nothing about its children). A clipping item that does not hold it hides its children. Null when none holds it.
 * The window's popup layer (`Overlay`, the whole window's size, painted last) is never the hit itself, only a popup in
 * it: every click named it, or a tooltip showing in it, before (2026-12-10).
 */
QQuickItem *deepestAt(QQuickItem *item, const QPointF &point)
{
    if (!item->isVisible() || item->opacity() <= 0)
        return nullptr;
    const QPointF local = item->mapFromScene(point);
    const bool holds = item->width() > 0 && item->height() > 0 && item->contains(local);
    if (item->clip() && !holds)
        return nullptr;
    const QList<QQuickItem *> children = item->childItems();
    for (auto it = children.crbegin(); it != children.crend(); ++it) {
        if (QQuickItem *found = deepestAt(*it, point))
            return found;
    }
    return holds && !item->inherits("QQuickOverlay") && !onlyLine(item) ? item : nullptr;
}

qint64 monotonicMs()
{
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch())
        .count();
}

/**
 * What the app was doing, for the lines that say it was slow (`stall`, `freeze`): the person scrolling, typing or
 * clicking (counted from the window's own events, never what was typed), and the app's own work that Rust and QML mark
 * (`note_activity`: a chat's rows applied, a thread's entries). The last 256, with their times; the window's thread only.
 */
struct Activity
{
    qint64 at = 0;
    QString kind;
};
constexpr int MOST_ACTIVITY = 256;
Activity activity[MOST_ACTIVITY];
int activityNext = 0;
int activityHeld = 0;

void noteActivity(const QString &kind)
{
    activity[activityNext] = {monotonicMs(), kind};
    activityNext = (activityNext + 1) % MOST_ACTIVITY;
    activityHeld = qMin(activityHeld + 1, MOST_ACTIVITY);
}

/** What happened from `from` on: each kind and how many times, as `{"scroll": 12, "chat-update": 3}`. */
QJsonObject doingSince(qint64 from)
{
    QJsonObject doing;
    for (int back = 0; back < activityHeld; ++back) {
        const Activity &one = activity[(activityNext - 1 - back + MOST_ACTIVITY) % MOST_ACTIVITY];
        if (one.at < from)
            break;
        doing.insert(one.kind, doing.value(one.kind).toInt() + 1);
    }
    return doing;
}

/**
 * How smooth the window is while the person scrolls or types, from its frames (`afterAnimating`, once a frame on the
 * window's thread): a `scroll` line when a scroll ends (its frames, the longest gap between two, and how many gaps were
 * longer than 33 ms, two frames at 60 Hz), and a `typing` line when typing pauses (keys pressed, and the longest and
 * mean time from a key to the next frame, which is when it shows). Only counts and times.
 */
struct Smoothness
{
    qint64 lastWheel = 0;
    qint64 scrollStart = 0;
    qint64 scrollLastFrame = 0;
    int scrollFrames = 0;
    qint64 scrollWorst = 0;
    int scrollSlow = 0;
    bool scrolling = false;
    qint64 keyWaiting = 0;
    qint64 firstKey = 0;
    qint64 lastKey = 0;
    int keys = 0;
    int keysShown = 0;
    qint64 keyWorst = 0;
    qint64 keyTotal = 0;

    void wheel()
    {
        const qint64 now = monotonicMs();
        if (!scrolling) {
            scrolling = true;
            scrollStart = now;
            scrollLastFrame = 0;
            scrollFrames = 0;
            scrollWorst = 0;
            scrollSlow = 0;
        }
        lastWheel = now;
    }
    void key()
    {
        const qint64 now = monotonicMs();
        if (keys == 0)
            firstKey = now;
        ++keys;
        lastKey = now;
        if (keyWaiting == 0)
            keyWaiting = now;
    }
    void frame()
    {
        const qint64 now = monotonicMs();
        if (keyWaiting != 0) {
            const qint64 waited = now - keyWaiting;
            keyWorst = qMax(keyWorst, waited);
            keyTotal += waited;
            ++keysShown;
            keyWaiting = 0;
        }
        if (scrolling && now - lastWheel < 400) {
            if (scrollLastFrame != 0) {
                const qint64 gap = now - scrollLastFrame;
                scrollWorst = qMax(scrollWorst, gap);
                if (gap > 33)
                    ++scrollSlow;
            }
            ++scrollFrames;
            scrollLastFrame = now;
        }
    }
    /** On the window's tick: a scroll or a run of typing that has ended is written down. */
    void tick()
    {
        const qint64 now = monotonicMs();
        if (scrolling && now - lastWheel > 600) {
            scrolling = false;
            if (scrollFrames > 0) {
                const QJsonObject fields{{QStringLiteral("ms"), lastWheel - scrollStart},
                                         {QStringLiteral("frames"), scrollFrames},
                                         {QStringLiteral("worstMs"), scrollWorst},
                                         {QStringLiteral("slowFrames"), scrollSlow}};
                probe("scroll", fields);
                moment("scroll", fields, now - scrollStart);
            }
        }
        if (keys > 0 && now - lastKey > 1500) {
            const QJsonObject fields{{QStringLiteral("keys"), keys},
                                     {QStringLiteral("worstMs"), keyWorst},
                                     {QStringLiteral("meanMs"), keysShown > 0 ? keyTotal / keysShown : 0}};
            probe("typing", fields);
            moment("typing", fields, now - firstKey);
            keys = 0;
            keysShown = 0;
            keyWorst = 0;
            keyTotal = 0;
            keyWaiting = 0;
        }
    }
};
Smoothness smoothness;

bool isModifier(int key)
{
    return key == Qt::Key_Control || key == Qt::Key_Alt || key == Qt::Key_Meta || key == Qt::Key_Shift
        || key == Qt::Key_AltGr || key == Qt::Key_CapsLock;
}

/** When the person last moved the pointer over the app, clicked, scrolled or typed in it. */
qint64 lastInput = 0;
/** When they last pressed a control, a shortcut or Enter: what moves right after may be what that does. */
qint64 lastPress = -10'000;

class Probes : public QObject
{
public:
    using QObject::QObject;

protected:
    bool eventFilter(QObject *watched, QEvent *event) override
    {
        switch (event->type()) {
        // The window's own events, once each (the application's filter sees them again at each item they reach).
        case QEvent::Wheel:
            if (qobject_cast<QQuickWindow *>(watched)) {
                lastInput = monotonicMs();
                noteActivity(QStringLiteral("scroll"));
                step(QStringLiteral("scrolls"));
                smoothness.wheel();
            }
            break;
        case QEvent::KeyPress:
            if (qobject_cast<QQuickWindow *>(watched)) {
                lastInput = monotonicMs();
                const auto *key = static_cast<QKeyEvent *>(event);
                if (!isModifier(key->key())) {
                    if (key->key() == Qt::Key_Return || key->key() == Qt::Key_Enter
                        || key->modifiers() & (Qt::ControlModifier | Qt::AltModifier | Qt::MetaModifier))
                        lastPress = lastInput;
                    noteActivity(QStringLiteral("typing"));
                    if (!key->isAutoRepeat())
                        step(QStringLiteral("types"));
                    smoothness.key();
                }
            }
            break;
        // The pointer's shape, once per change, with the item under it (a text cursor that did not show over message
        // text, 2026-12-20). The shape is the one the window set for the move before, a few pixels back; the item tree
        // is walked only on a change.
        case QEvent::MouseMove: {
            auto *window = qobject_cast<QQuickWindow *>(watched);
            if (!window)
                break;
            lastInput = monotonicMs();
            const int shape = window->cursor().shape();
            if (shape == lastShape)
                break;
            lastShape = shape;
            QQuickItem *hit = deepestAt(window->contentItem(), static_cast<QMouseEvent *>(event)->scenePosition());
            probe("pointer", {{QStringLiteral("shape"), shapeName(shape)},
                              {QStringLiteral("over"), hit ? kindOf(hit) : QString()},
                              {QStringLiteral("object"), hit ? hit->objectName() : QString()}});
            break;
        }
        case QEvent::MouseButtonRelease: {
            auto *window = qobject_cast<QQuickWindow *>(watched);
            if (!window)
                break;
            lastInput = monotonicMs();
            lastPress = lastInput;
            noteActivity(QStringLiteral("click"));
            const auto *mouse = static_cast<QMouseEvent *>(event);
            QQuickItem *hit = deepestAt(window->contentItem(), mouse->scenePosition());
            // The control: the nearest item from the hit up that has a name, or (for the hit and its three nearest
            // parents) a button with a label inside it; its kind. The hit's kind when nothing there has a name.
            QString name;
            QString kind = hit ? kindOf(hit) : QString();
            QString object;
            int level = 0;
            for (QQuickItem *item = hit; item && name.isEmpty(); item = item->parentItem(), ++level) {
                name = nameOf(item);
                if (name.isEmpty() && level < 4 && isControl(item))
                    name = textWithin(item);
                if (!name.isEmpty()) {
                    kind = kindOf(item);
                    object = item->objectName();
                }
            }
            QJsonObject fields{{QStringLiteral("name"), name},
                               {QStringLiteral("kind"), kind},
                               {QStringLiteral("x"), qRound(mouse->scenePosition().x())},
                               {QStringLiteral("y"), qRound(mouse->scenePosition().y())}};
            if (!object.isEmpty() && object != name)
                fields.insert(QStringLiteral("object"), object);
            if (hit && kindOf(hit) != kind)
                fields.insert(QStringLiteral("hit"), kindOf(hit));
            if (mouse->button() != Qt::LeftButton)
                fields.insert(QStringLiteral("button"), mouse->button() == Qt::RightButton ? QStringLiteral("right")
                                                                                            : QStringLiteral("other"));
            probe("click", fields);
            step(QStringLiteral("click ") + (name.isEmpty() ? kind : name.left(80)));
            // Three clicks within a second in the same small spot: the control did not answer as the person meant.
            // One that selected a word or a paragraph did what it was for.
            const qint64 now = monotonicMs();
            const QPointF at = mouse->scenePosition();
            const bool selected = hit && !hit->property("selectedText").toString().isEmpty();
            if (selected || now - rageFirst > 1000 || (at - rageAt).manhattanLength() > 24) {
                rageFirst = now;
                rageAt = at;
                rageCount = 0;
            }
            if (++rageCount == 3) {
                probe("rage-click", {{QStringLiteral("name"), name.left(80)},
                                     {QStringLiteral("doing"), doingSince(now - 3000)}});
                moment("rage-click", {{QStringLiteral("name"), name.left(80)}}, now - rageFirst);
            }
            break;
        }
        // Keys at Qt's shortcut step: it goes once to the focused control before the key does, also for a key that
        // control takes for itself (Ctrl+K in a text box), which the window's own key event never shows.
        case QEvent::ShortcutOverride: {
            const auto *key = static_cast<QKeyEvent *>(event);
            const Qt::KeyboardModifiers chord = key->modifiers() & (Qt::ControlModifier | Qt::AltModifier | Qt::MetaModifier);
            const bool named = key->key() == Qt::Key_Escape || (key->key() >= Qt::Key_F1 && key->key() <= Qt::Key_F35);
            if ((chord == Qt::NoModifier && !named) || key->isAutoRepeat() || isModifier(key->key()))
                break;
            // One key reaches the window and then its focused control: one line, by the event's time and keys.
            const quint64 stamp = key->timestamp();
            const int combination = key->keyCombination().toCombined();
            if (stamp == lastKeyStamp && combination == lastKey)
                break;
            lastKeyStamp = stamp;
            lastKey = combination;
            const QString keys = QKeySequence(key->keyCombination()).toString(QKeySequence::PortableText);
            probe("key", {{QStringLiteral("keys"), keys}});
            step(QStringLiteral("key ") + keys);
            break;
        }
        case QEvent::WindowActivate:
        case QEvent::WindowDeactivate: {
            auto *window = qobject_cast<QQuickWindow *>(watched);
            if (!window)
                break;
            step(event->type() == QEvent::WindowActivate ? QStringLiteral("app back in front")
                                                         : QStringLiteral("app left the front"));
            probe(event->type() == QEvent::WindowActivate ? "focus" : "blur",
                  {{QStringLiteral("window"), window->title().left(80)},
                   {QStringLiteral("width"), window->width()},
                   {QStringLiteral("height"), window->height()}});
            break;
        }
        default:
            break;
        }
        return false;
    }

private:
    static QString shapeName(int shape)
    {
        switch (shape) {
        case Qt::ArrowCursor: return QStringLiteral("arrow");
        case Qt::IBeamCursor: return QStringLiteral("text");
        case Qt::PointingHandCursor: return QStringLiteral("hand");
        default: return QString::number(shape);
        }
    }
    int lastShape = -1;
    quint64 lastKeyStamp = 0;
    int lastKey = 0;
    qint64 rageFirst = 0;
    QPointF rageAt;
    int rageCount = 0;
};

/**
 * Where the window's thread is when it stops answering (the owner's desktop app froze for good on 2026-12-20 with no
 * line saying where): the window's tick (`Stalls`) notes the time, and a thread of its own looks every 250 ms. Past
 * 2 s with no tick, and again past 10 s, it asks the window's thread for its stack (a signal it answers with
 * `backtrace`, in its own handler) and writes a `freeze` line: how long so far and the frames, newest first. The same
 * frames twice is a thread stuck waiting; different ones, a thread busy in a loop. The clock is the monotonic one,
 * which stands still while the computer sleeps, so a sleep is no freeze.
 */
pthread_t windowThread;
std::atomic<qint64> lastTick{0};
constexpr int MOST_FRAMES = 72;
void *askedFrames[MOST_FRAMES];
std::atomic<int> askedDepth{-1};
/** A `freeze` line was written for the stall going on now: its `stall` line, once it ends, says so (`told`). */
std::atomic<bool> freezeTold{false};
/** Every place of each stall goes to the log (`stalled`), while one is looked for: with OMP_DESKTOP_STALLS=1. */
const bool tellEach = qEnvironmentVariableIntValue("OMP_DESKTOP_STALLS") == 1;
/** Whether the app is in use: the window is then watched closely, to see where even a short stall is. */
std::atomic<bool> inUse{false};
/**
 * Where the window's thread was in the stall going on now, or in the one that just ended (`takeWhere`): looked at every
 * 25 ms while it lasts, each place with how often it was seen there.
 */
QMutex whereLock;
struct Place
{
    QJsonArray frames;
    int seen = 0;
};
QList<Place> stalledAt;

QList<Place> takeWhere()
{
    QMutexLocker locked(&whereLock);
    QList<Place> places = std::exchange(stalledAt, QList<Place>());
    std::stable_sort(places.begin(), places.end(), [](const Place &a, const Place &b) { return a.seen > b.seen; });
    return places;
}
/** The newest frames of a place, few enough to read. */
QJsonArray newest(const QJsonArray &frames, int most)
{
    QJsonArray some;
    for (int at = 0; at < frames.size() && at < most; ++at)
        some.append(frames.at(at));
    return some;
}

void answerAsk(int)
{
    askedDepth.store(backtrace(askedFrames, MOST_FRAMES));
}

/** `libQt6Qml.so.6(_ZN3QV4…+0x12) [0x7f…]` as `libQt6Qml.so.6 QV4::…+0x12`, readable in the log. */
QString frameName(const char *raw)
{
    QString text = QString::fromUtf8(raw);
    const qsizetype open = text.indexOf(QLatin1Char('('));
    const qsizetype close = text.indexOf(QLatin1Char(')'), open);
    QString file = (open < 0 ? text : text.left(open)).section(QLatin1Char('/'), -1);
    if (open < 0 || close < 0)
        return file;
    QString symbol = text.mid(open + 1, close - open - 1);
    const qsizetype plus = symbol.indexOf(QLatin1Char('+'));
    const QByteArray mangled = (plus < 0 ? symbol : symbol.left(plus)).toUtf8();
    if (!mangled.isEmpty()) {
        int status = 0;
        char *plain = abi::__cxa_demangle(mangled.constData(), nullptr, nullptr, &status);
        if (status == 0 && plain) {
            symbol = QString::fromUtf8(plain).left(160) + (plus < 0 ? QString() : symbol.mid(plus));
        }
        std::free(plain);
    }
    return file + QLatin1Char(' ') + symbol;
}

/** Where the window's thread is now: its frames, newest first (from the thread that watches it). */
QJsonArray askWhere()
{
    askedDepth.store(-1);
    QJsonArray frames;
    if (pthread_kill(windowThread, SIGUSR2) == 0) {
        for (int tries = 0; tries < 40 && askedDepth.load() < 0; ++tries)
            std::this_thread::sleep_for(std::chrono::milliseconds(5));
        const int depth = askedDepth.load();
        if (depth > 0) {
            char **names = backtrace_symbols(askedFrames, depth);
            // The first two are the handler and the signal's own frame; a wait's own, in the C library, say only that it
            // waits.
            for (int index = 2; names && index < depth; ++index) {
                const QString name = frameName(names[index]);
                if (!frames.isEmpty() || !name.startsWith(QLatin1String("libc.so")))
                    frames.append(name.left(200));
            }
            std::free(names);
        }
    }
    return frames;
}

void tellFreeze(qint64 waited, bool again)
{
    freezeTold.store(true);
    QJsonObject fields{{QStringLiteral("ms"), waited}, {QStringLiteral("where"), askWhere()}};
    if (again)
        fields.insert(QStringLiteral("again"), true);
    probe("freeze", fields);
}

void watchWindow()
{
    int told = 0;
    int looks = 0;
    qint64 stalled = 0;
    for (;;) {
        std::this_thread::sleep_for(std::chrono::milliseconds(looks > 0 && looks < 40 ? 25 : inUse.load() ? 50 : 250));
        const qint64 tick = lastTick.load();
        const qint64 waited = monotonicMs() - tick;
        // The next tick is due 100 ms after the last.
        if (waited < 130) {
            looks = 0;
            continue;
        }
        if (looks < 40) {
            ++looks;
            // The frames nearest to what it does; the event loop's own at the far end say nothing.
            // As many as reach the QML it began in: 24 ended in Qt's own making of it.
            const QJsonArray where = newest(askWhere(), 64);
            // The tick came meanwhile: that was no longer the stall.
            if (lastTick.load() == tick && !where.isEmpty()) {
                QMutexLocker locked(&whereLock);
                if (std::exchange(stalled, tick) != tick)
                    stalledAt.clear();
                const auto same = std::find_if(stalledAt.begin(), stalledAt.end(),
                                               [&where](const Place &place) { return place.frames == where; });
                if (same == stalledAt.end())
                    stalledAt.append({where, 1});
                else
                    ++same->seen;
            }
        }
        if (waited < 2000) {
            told = 0;
            continue;
        }
        if ((told == 0 && waited >= 2000) || (told == 1 && waited >= 10000)) {
            ++told;
            tellFreeze(waited, told == 2);
        }
    }
}

void startWatchdog()
{
    windowThread = pthread_self();
    // `backtrace` loads its unwinder on its first call; done here, not first inside the signal handler.
    void *warm[2];
    backtrace(warm, 2);
    struct sigaction answer = {};
    answer.sa_handler = answerAsk;
    answer.sa_flags = SA_RESTART;
    sigemptyset(&answer.sa_mask);
    sigaction(SIGUSR2, &answer, nullptr);
    lastTick.store(monotonicMs());
    std::thread(watchWindow).detach();
}

/**
 * How the window keeps up on this computer (round 28: the owner's laptop lagged where the test screens did not): a tick
 * every 100 ms that comes late means the app was busy that long and could not draw or take a click. `shown` once, when
 * the first window is on screen, with how long that took from start; `stall` for each wait past 200 ms (a tick 100 ms
 * late), with its length and what was going on meanwhile (`doing`: scrolling, typing, clicks, a chat's rows or a
 * thread's entries arriving), at most 40 a minute. Each window's frames go to `smoothness`.
 */
class Stalls : public QObject
{
public:
    explicit Stalls(QObject *parent) : QObject(parent)
    {
        tick.setInterval(100);
        tick.setTimerType(Qt::PreciseTimer);
        connect(&tick, &QTimer::timeout, this, [this] { onTick(); });
        last.start();
        minute.start();
        tick.start();
    }

private:
    void onTick()
    {
        const qint64 now = monotonicMs();
        lastTick.store(now);
        const qint64 waited = last.restart();
        // Two minutes without a hand on it: nobody is at the app, though it shows (the pages count alike).
        const bool used = lastInput != 0 && now - lastInput < 120000;
        inUse.store(used);
        if (used)
            tellUsed(static_cast<double>(qMin<qint64>(waited, 1000)));
        if (!shown) {
            const QWindowList windows = QGuiApplication::topLevelWindows();
            for (QWindow *window : windows) {
                if (window->isExposed()) {
                    shown = true;
                    probe("shown", {{QStringLiteral("ms"), sinceStart.elapsed()}});
                    break;
                }
            }
        }
        const QWindowList windows = QGuiApplication::topLevelWindows();
        for (QWindow *window : windows) {
            auto *quick = qobject_cast<QQuickWindow *>(window);
            if (!quick || framed.contains(quick))
                continue;
            framed.insert(quick);
            connect(quick, &QQuickWindow::afterAnimating, this, [] { smoothness.frame(); });
            connect(quick, &QObject::destroyed, this, [this, quick] { framed.remove(quick); });
        }
        smoothness.tick();
        if (minute.elapsed() >= 60000) {
            told = 0;
            minute.restart();
        }
        const bool frozeTold = freezeTold.exchange(false);
        if (waited > 200 && told < 40) {
            ++told;
            QJsonObject fields{{QStringLiteral("ms"), waited},
                               {QStringLiteral("atMs"), sinceStart.elapsed()},
                               {QStringLiteral("doing"), doingSince(monotonicMs() - waited - 300)}};
            if (frozeTold)
                fields.insert(QStringLiteral("told"), true);
            QJsonObject held{{QStringLiteral("ms"), waited}};
            const QList<Place> places = takeWhere();
            if (!places.isEmpty()) {
                const QJsonArray where = newest(places.first().frames, 8);
                fields.insert(QStringLiteral("where"), where);
                held.insert(QStringLiteral("where"), where);
            }
            probe("stall", fields);
            // All the places it was seen in, for finding what takes long (`stall` alone names one).
            if (tellEach)
                for (const Place &place : places)
                    probe("stalled", {{QStringLiteral("seen"), place.seen}, {QStringLiteral("at"), place.frames}});
            moment(waited >= 2000 ? "freeze" : "hitch", held, waited);
        }
    }
    QTimer tick;
    QElapsedTimer last;
    QElapsedTimer minute;
    bool shown = false;
    int told = 0;
    QSet<QQuickWindow *> framed;
};

} // namespace

#include <QQmlDebuggingEnabler>

/** The run marker's path for the signal handler, which may only call what is safe there (`unlink`, `write`, `raise`). */
static char runningPath[4096];
/** Where the handler puts its signal for the thread that ends the app (`endWhenTold`). */
static int endPipe[2] = {-1, -1};

/** Ended by the system (logout, shutdown, `kill`): no crash. The marker goes, then the app ends once its files are written. */
static void endedBySignal(int signal)
{
    unlink(runningPath);
    if (write(endPipe[1], &signal, sizeof signal) == sizeof signal)
        return;
    ::signal(signal, SIG_DFL);
    raise(signal);
}

/** Waits for the signal, then for what is still on its way to the disk, and ends the app with that signal. */
static void endWhenTold(rust::Fn<void()> settleFiles)
{
    int signal = SIGTERM;
    if (read(endPipe[0], &signal, sizeof signal) != sizeof signal)
        return;
    settleFiles();
    lines().settle();
    ::signal(signal, SIG_DFL);
    kill(getpid(), signal);
}

/**
 * A run that did not end by quitting (a crash, or the app killed after a freeze) is found at the next start: a marker
 * beside the log while the app runs, removed when it quits or the system ends it (SIGTERM, SIGHUP); still there at
 * start, a `crash` line says so.
 */
static void watchForCrash(QGuiApplication *app, rust::Fn<void()> settleFiles)
{
    const QString marker = QFileInfo(logPath).dir().filePath(QStringLiteral("running"));
    qstrncpy(runningPath, QFile::encodeName(marker).constData(), sizeof runningPath);
    if (pipe2(endPipe, O_CLOEXEC) == 0)
        std::thread([settleFiles] { endWhenTold(settleFiles); }).detach();
    ::signal(SIGTERM, endedBySignal);
    ::signal(SIGHUP, endedBySignal);
    if (QFile::exists(marker)) {
        QFile last(marker);
        const QString since = last.open(QIODevice::ReadOnly) ? QString::fromUtf8(last.readAll()).trimmed() : QString();
        const QJsonObject fields{{QStringLiteral("name"), QStringLiteral("the last run ended without quitting")},
                                 {QStringLiteral("where"), since}};
        probe("crash", fields);
        moment("crash", fields, 0);
    }
    QFile running(marker);
    if (running.open(QIODevice::WriteOnly | QIODevice::Truncate))
        running.write(QDateTime::currentDateTime().toString(Qt::ISODate).toUtf8());
    QObject::connect(app, &QCoreApplication::aboutToQuit, app, [marker] { QFile::remove(marker); });
}

void settle_app_log()
{
    lines().settle();
}

void install_probes(rust::Fn<void(rust::Str)> step, rust::Fn<void(rust::Str, rust::Str, double)> moment,
                    rust::Fn<void(double)> used, rust::Fn<void()> settleFiles)
{
    tellStep = step;
    tellMoment = moment;
    tellUsed = used;
    auto *app = qobject_cast<QGuiApplication *>(QCoreApplication::instance());
    if (!app)
        return;
    watchForCrash(app, settleFiles);
    app->installEventFilter(new Probes(app));
    install_clicks();
    new Stalls(app);
    startWatchdog();
    // For measuring where the window's time goes (`qmlprofiler --attach localhost -p <port>`): with
    // OMP_DESKTOP_QML_PROFILE=<port> the app waits at start for the profiler to connect, and quits by itself after
    // OMP_DESKTOP_QML_PROFILE_SECONDS (so the profiler gets a whole trace). Off otherwise.
    if (const int port = qEnvironmentVariableIntValue("OMP_DESKTOP_QML_PROFILE"); port > 0) {
        QQmlDebuggingEnabler::enableDebugging(true);
        QQmlDebuggingEnabler::startTcpDebugServer(port, QQmlDebuggingEnabler::WaitForClient);
        if (const int seconds = qEnvironmentVariableIntValue("OMP_DESKTOP_QML_PROFILE_SECONDS"); seconds > 0)
            QTimer::singleShot(seconds * 1000, app, &QCoreApplication::quit);
    }
    QScreen *screen = app->primaryScreen();
    probe("start", {{QStringLiteral("platform"), QGuiApplication::platformName()},
                    {QStringLiteral("scale"), screen ? screen->devicePixelRatio() : 1.0},
                    {QStringLiteral("screen"), screen ? QStringLiteral("%1x%2").arg(screen->size().width()).arg(screen->size().height())
                                                     : QString()},
                    {QStringLiteral("qt"), QString::fromUtf8(qVersion())}});
}

qint64 sinceInput()
{
    return monotonicMs() - lastInput;
}

void note_jump(rust::Str name, double px, rust::Str screen)
{
    static QList<qint64> told;
    const qint64 now = monotonicMs();
    if (now - lastPress < 1000)
        return;
    while (!told.isEmpty() && now - told.first() > 60'000)
        told.removeFirst();
    if (told.size() >= 10)
        return;
    told.append(now);
    const auto text = [](rust::Str from) { return QString::fromUtf8(from.data(), static_cast<qsizetype>(from.size())); };
    const QJsonObject fields{{QStringLiteral("name"), text(name)},
                             {QStringLiteral("px"), qRound(px)},
                             {QStringLiteral("screen"), text(screen)}};
    probe("jump", fields);
    moment("jump", fields, 0);
}

void note_activity(rust::Str kind)
{
    noteActivity(QString::fromUtf8(kind.data(), static_cast<qsizetype>(kind.size())));
}

void log_probe(rust::Str kind, rust::Str fields)
{
    const QByteArray json(fields.data(), static_cast<qsizetype>(fields.size()));
    const QJsonDocument doc = QJsonDocument::fromJson(json);
    const std::string name(kind.data(), kind.size());
    probe(name.c_str(), doc.isObject() ? doc.object() : QJsonObject{});
}

#include <QIcon>

// The windows' icon on X11 (`_NET_WM_ICON`, the window switcher's picture): the installed theme icon the launcher entry
// names (`omp-desktop`, `packaging/icons`). Wayland takes it from the launcher entry by the app id instead.
void use_app_icon()
{
    const QIcon icon = QIcon::fromTheme(QStringLiteral("omp-desktop"));
    if (!icon.isNull())
        QGuiApplication::setWindowIcon(icon);
}

#include <QtWebEngineQuick/qtwebenginequickglobal.h>

// Qt's web view, which runs a reply's widgets (`qml/WidgetView.qml`), wants its set-up before the application exists;
// its own process starts only when the first widget shows.
void init_web_engine()
{
    QtWebEngineQuick::initialize();
}
