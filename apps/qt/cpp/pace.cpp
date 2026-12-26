#include "pace.h"

#include "applog.h"
#include "rest.h"

#include <QtCore/QAbstractEventDispatcher>
#include <QtCore/QCoreApplication>
#include <QtCore/QElapsedTimer>
#include <QtCore/QEvent>
#include <QtCore/QPointer>
#include <QtCore/QSet>
#include <QtCore/QSignalBlocker>
#include <QtCore/QTimer>
#include <QtGui/QAbstractTextDocumentLayout>
#include <QtGui/QFontDatabase>
#include <QtGui/QGuiApplication>
#include <QtGui/QImageReader>
#include <QtGui/QPainter>
#include <QtGui/QSyntaxHighlighter>
#include <QtGui/QTextBlock>
#include <QtGui/QTextCursor>
#include <QtGui/QTextDocument>
#include <QtGui/QTextLayout>
#include <QtNetwork/QNetworkAccessManager>
#include <QtNetwork/QNetworkRequest>
#include <QtQml/QQmlContext>
#include <QtQml/QQmlFileSelector>
#include <QtQml/QQmlIncubationController>
#include <QtQml/QQmlNetworkAccessManagerFactory>
#include <QtQml/qqml.h>
#include <QtQuick/QQuickImageProvider>
#include <QtQuick/QQuickItem>
#include <QtQuick/QQuickTextDocument>
#include <QtQuick/QQuickWindow>
#include <algorithm>
#include <deque>
#include <memory>
#if defined(__GLIBC__)
#include <malloc.h>
#endif

void keep_little()
{
#if defined(__GLIBC__)
    // Left to itself glibc has a pool of memory for each thread, and after the first large text let go keeps pieces of up to
    // 32 MB in them: a quarter of the app's memory was free and never went back.
    mallopt(M_ARENA_MAX, 2);
    mallopt(M_MMAP_THRESHOLD, 256 * 1024);
    mallopt(M_TRIM_THRESHOLD, 1024 * 1024);
#endif
}

namespace {
/**
 * Qt cleans its JavaScript up whole (`main.rs`), and what it takes comes on top of whatever the app does then: 25 to 80 ms
 * over a part of a chat that has its 40. It is done as soon as the building is over and the person rests, and has room for
 * what is made until then (`make_room`).
 */
QTimer *restOf(QQmlEngine *engine)
{
    static QTimer *const rest = [engine] {
        auto *timer = new QTimer(engine);
        timer->setSingleShot(true);
        timer->setInterval(600);
        QObject::connect(timer, &QTimer::timeout, engine, [engine, timer] {
            if (sinceInput() < timer->interval())
                timer->start();
            else {
                engine->collectGarbage();
                make_room(engine);
#if defined(__GLIBC__)
                // The memory of what was taken down, which glibc keeps for itself otherwise: 4 ms, 27 at most.
                malloc_trim(0);
#endif
            }
        });
        return timer;
    }();
    return rest;
}
}

void build_for(QObject *item, std::int32_t ms)
{
    QQmlEngine *engine = item ? qmlEngine(item) : nullptr;
    if (engine) {
        make_room(engine);
        restOf(engine)->start();
    }
    if (QQmlIncubationController *controller = engine ? engine->incubationController() : nullptr)
        controller->incubateFor(ms);
}

namespace {
/** How long the turn of the event loop has gone on that runs now, and who asked for room in it and got none. */
struct Turn
{
    QElapsedTimer began;
    QElapsedTimer waits;
    QPointer<QObject> waiting;
    int since = 0;

    Turn()
    {
        began.start();
        QAbstractEventDispatcher *const loop = QAbstractEventDispatcher::instance();
        const auto next = [this] {
            began.restart();
            since += 1;
        };
        // Either, by the kind of loop, says that a turn begins.
        QObject::connect(loop, &QAbstractEventDispatcher::aboutToBlock, loop, next);
        QObject::connect(loop, &QAbstractEventDispatcher::awake, loop, next);
    }
};
}

std::int32_t room_for(QObject *item, std::int32_t ms)
{
    static Turn *const turn = new Turn;
    // One that waited goes first; one that no longer asks is not waited for.
    const bool other = turn->waiting && turn->waiting != item && turn->since < 6;
    const std::int32_t left = ms - static_cast<std::int32_t>(qMin<qint64>(turn->began.elapsed(), ms));
    const bool waited = turn->waiting == item && turn->waits.elapsed() > 60;
    if (!other && (left >= ms / 2 || waited)) {
        turn->waiting = nullptr;
        return qMax(left, ms / 2);
    }
    if (!other && turn->waiting != item) {
        turn->waiting = item;
        turn->waits.start();
    }
    if (turn->waiting == item)
        turn->since = 0;
    return 0;
}

namespace {
void lay_out(QQuickItem *item)
{
    const bool lays = item->inherits("QQuickLayout") || item->inherits("QQuickBasePositioner");
    // Its parts' widths, then theirs, then its own size of what they came to.
    if (lays)
        item->ensurePolished();
    for (QQuickItem *child : item->childItems())
        lay_out(child);
    if (lays)
        item->ensurePolished();
}
}

void settle_sizes(QObject *object)
{
    QQuickItem *item = qobject_cast<QQuickItem *>(object);
    if (!item)
        return;
    // Words that wrap in the width they were given are taller than their line was: a layout around them is measured again.
    for (int round = 0; round < 4; ++round) {
        const qreal before = item->height();
        lay_out(item);
        if (round > 0 && item->height() == before)
            return;
    }
}

void add_face(const QString &file)
{
    static QSet<QString> added;
    if (added.contains(file))
        return;
    added.insert(file);
    // Unheard: at `fontDatabaseChanged` every text there is lays itself out once more, and none has words in this face yet.
    const QSignalBlocker unheard(qGuiApp);
    QFontDatabase::addApplicationFont(QStringLiteral(":/qt/qml/app/omp/desktop/qml/fonts/%1.woff2").arg(file));
}

namespace {
/**
 * What is typed into a text while it is still being put in: it waits, and comes in its order once all of it is there. A few
 * keys at a time, a frame between them: each takes 27 ms in 24,000 lines, which Qt all goes over for it.
 */
class HeldKeys : public QObject
{
public:
    explicit HeldKeys(QObject *box) : QObject(box)
    {
        box->installEventFilter(this);
        more.setInterval(1);
        connect(&more, &QTimer::timeout, this, &HeldKeys::pass);
    }

    static HeldKeys *of(QObject *box)
    {
        for (QObject *child : box->children())
            if (auto *held = dynamic_cast<HeldKeys *>(child))
                return held;
        return nullptr;
    }

    /** Another text is being put in: what has not passed waits for all of that one. */
    void hold() { more.stop(); }

    /** All of the text is in, or it was `emptied`: then nobody waits for what was typed. */
    void release(bool emptied)
    {
        if (emptied)
            events.clear();
        more.start();
        pass();
    }

protected:
    bool eventFilter(QObject *box, QEvent *event) override
    {
        if (passes || (event->type() != QEvent::KeyPress && event->type() != QEvent::KeyRelease && event->type() != QEvent::InputMethod))
            return QObject::eventFilter(box, event);
        events.emplace_back(event->clone());
        event->accept();
        return true;
    }

private:
    void pass()
    {
        auto *box = static_cast<QQuickItem *>(parent());
        const QPointer<HeldKeys> still(this);
        QElapsedTimer clock;
        clock.start();
        while (!events.empty() && more.isActive() && clock.elapsed() < 20) {
            const std::unique_ptr<QEvent> event = std::move(events.front());
            events.pop_front();
            passes = true;
            // By the window, for a key the box does not take goes on to what is around it.
            const bool byWindow = event->type() != QEvent::InputMethod && box->hasActiveFocus() && box->window();
            QCoreApplication::sendEvent(byWindow ? static_cast<QObject *>(box->window()) : box, event.get());
            if (!still)
                return;
            passes = false;
        }
        if (!events.empty() || !more.isActive())
            return;
        more.stop();
        box->removeEventFilter(this);
        setParent(nullptr);
        deleteLater();
    }

    std::deque<std::unique_ptr<QEvent>> events;
    QTimer more;
    bool passes = false;
};
}

void add_text(QObject *text, const QString &more, bool all)
{
    const QQuickTextDocument *quick = qobject_cast<QQuickTextDocument *>(text);
    QTextDocument *document = quick ? quick->textDocument() : nullptr;
    if (!document)
        return;
    // Only its lines in the view are drawn. Qt sees to that when a text of over 10,000 characters is set, not when it grows
    // to that: 24,000 short lines were all drawn anew with each part, for minutes.
    if (auto *item = qobject_cast<QQuickItem *>(quick->parent()))
        item->setFlag(QQuickItem::ItemObservesViewport);
    if (!more.isEmpty()) {
        document->setUndoRedoEnabled(false);
        QTextCursor end(document);
        end.movePosition(QTextCursor::End);
        end.insertText(more);
    }
    document->setUndoRedoEnabled(all);
    HeldKeys *held = HeldKeys::of(quick->parent());
    if (!all && !held)
        new HeldKeys(quick->parent());
    else if (!all)
        held->hold();
    else if (held)
        held->release(document->isEmpty());
}

void hold_colours(QObject *colours)
{
    auto *of = colours ? colours->findChild<QSyntaxHighlighter *>() : nullptr;
    QTextDocument *document = of ? of->document() : nullptr;
    if (!document)
        return;
    // For each line it colours it asks to colour the next one later on, and holds on to that line. Gone by then, the app
    // crashed: a file closed, or put in anew, while it was still coming into the editor. What was asked for is dropped as
    // lines go, and it colours on after them.
    auto *after = new QObject(of);
    QObject::connect(document, &QTextDocument::contentsChange, after, [of, after](int at, int removed, int added) {
        if (removed == 0)
            return;
        QCoreApplication::removePostedEvents(of, QEvent::MetaCall);
        // Its own first round over a text it was just given; nothing if that is over.
        QMetaObject::invokeMethod(of, "_q_delayedRehighlight", Qt::QueuedConnection);
        QMetaObject::invokeMethod(after, [of, at, added] {
            const QTextBlock changed = of->document() ? of->document()->findBlock(at + added) : QTextBlock();
            if (changed.isValid() && changed.next().isValid())
                of->rehighlightBlock(changed.next());
        }, Qt::QueuedConnection);
    });
}

QString line_numbers(const QObject *text, double from, double to)
{
    const QQuickTextDocument *quick = qobject_cast<const QQuickTextDocument *>(text);
    const QTextDocument *document = quick ? quick->textDocument() : nullptr;
    if (!document)
        return QString();
    const QAbstractTextDocumentLayout *layout = document->documentLayout();
    QTextBlock line = document->findBlock(std::max(0, layout->hitTest(QPointF(0, std::max(0., from)), Qt::FuzzyHit)));
    const qreal top = layout->blockBoundingRect(line).top();
    QString rows = QString::number(top) + QLatin1Char('\n');
    qsizetype past = rows.size();
    for (qreal at = top; line.isValid() && at < to; line = line.next()) {
        rows += QString::number(line.blockNumber() + 1);
        past = rows.size();
        rows += QString(std::max(1, line.layout()->lineCount()), QLatin1Char('\n'));
        at += layout->blockBoundingRect(line).height();
    }
    rows.truncate(past);
    return rows;
}

namespace {
// `image://icons/<name>/<rrggbb or aarrggbb>`: an icon of `qml/icons` in that colour. Qt keeps each picture made, for all
// the places that show it.
class Icons : public QQuickImageProvider
{
public:
    Icons() : QQuickImageProvider(QQuickImageProvider::Image) {}

    QImage requestImage(const QString &id, QSize *size, const QSize &wanted) override
    {
        const qsizetype cut = id.lastIndexOf(QLatin1Char('/'));
        QImageReader reader(QStringLiteral(":/qt/qml/app/omp/desktop/qml/icons/%1.svg").arg(id.left(cut)));
        if (wanted.isValid())
            reader.setScaledSize(wanted);
        QImage drawn = reader.read().convertToFormat(QImage::Format_ARGB32_Premultiplied);
        *size = drawn.size();
        if (drawn.isNull())
            return drawn;
        QPainter painter(&drawn);
        painter.setCompositionMode(QPainter::CompositionMode_SourceIn);
        painter.fillRect(drawn.rect(), QColor(QLatin1Char('#') + id.mid(cut + 1)));
        return drawn;
    }
};
}

namespace {
/**
 * What the window no longer shows, taken down in parts. Qt deletes all that was given up in one go, as soon as it comes
 * by: 0.15 s for the rows of the chat another one took the place of, in the turn that built the new one's.
 * Only what says `goesInParts` waits. A piece of a text its Repeater let go must go at once: the text it reads its colours
 * and face from may be gone a moment later, and by then nothing tells to which text it belonged.
 */
class TakeDown : public QObject
{
public:
    explicit TakeDown(QObject *parent) : QObject(parent)
    {
        more.setInterval(1);
        connect(&more, &QTimer::timeout, this, [this] {
            spent = 0;
            while (!waiting.empty() && spent < MOST) {
                const QPointer<QObject> next = waiting.front();
                waiting.pop_front();
                if (next)
                    take(next);
            }
            if (waiting.empty())
                more.stop();
        });
        gone.setSingleShot(true);
        connect(&gone, &QTimer::timeout, this, [this] { restOf(static_cast<QQmlEngine *>(this->parent()))->start(); });
        qApp->installEventFilter(this);
    }

    bool eventFilter(QObject *object, QEvent *event) override
    {
        if (event->type() != QEvent::DeferredDelete || !object->isQuickItemType())
            return false;
        // What was let go is given back too: with nothing built after it the memory of a closed file stayed, 90 MB. Once
        // in ten seconds at most: a reply lets pieces of its text go all the time it comes, 25 to 40 ms each time.
        if (!gone.isActive())
            gone.start(10'000);
        if (object->metaObject()->indexOfProperty("goesInParts") == -1)
            return false;
        // The timer ends the turn's count too.
        if (!more.isActive()) {
            spent = 0;
            more.start();
        }
        if (waiting.empty() && spent < MOST)
            take(object);
        else
            waiting.push_back(object);
        return true;
    }

private:
    static constexpr qint64 MOST = 12'000'000;

    /** Whether `object` was made by something inside `outer`, by the contexts its words are read in. */
    static bool madeIn(QObject *object, const QObject *outer)
    {
        for (const QQmlContext *context = qmlContext(object); context; context = context->parentContext())
            for (const QObject *at = context->contextObject(); at; at = at->parent())
                if (at == outer)
                    return true;
        return false;
    }

    void take(QObject *object)
    {
        QElapsedTimer clock;
        clock.start();
        // What waits and was made inside it goes first: it would read from it once more, and find nothing.
        for (std::size_t at = 0; at < waiting.size(); ++at) {
            const QPointer<QObject> inner = waiting[at];
            if (inner && inner != object && madeIn(inner, object))
                delete inner;
        }
        delete object;
        spent += clock.nsecsElapsed();
    }

    std::deque<QPointer<QObject>> waiting;
    QTimer more;
    QTimer gone;
    qint64 spent = 0;
};
}

namespace {
// The window's engine asks the network for nothing: what the app reads, its core reads. A text names pictures by address,
// and drawing it fetched them, with whatever words the address held.
class NoNetwork final : public QNetworkAccessManager
{
public:
    using QNetworkAccessManager::QNetworkAccessManager;

protected:
    QNetworkReply *createRequest(Operation operation, const QNetworkRequest &request, QIODevice *outgoing) override
    {
        const QString scheme = request.url().scheme();
        if (scheme == u"qrc" || scheme == u"file" || scheme == u"data")
            return QNetworkAccessManager::createRequest(operation, request, outgoing);
        QNetworkRequest nothing(request);
        nothing.setUrl(QUrl(QStringLiteral("data:,")));
        return QNetworkAccessManager::createRequest(GetOperation, nothing);
    }
};

class NoNetworks final : public QQmlNetworkAccessManagerFactory
{
public:
    QNetworkAccessManager *create(QObject *parent) override { return new NoNetwork(parent); }
};
} // namespace

void prepare_engine(QQmlApplicationEngine &engine)
{
    static NoNetworks none;
    engine.setNetworkAccessManagerFactory(&none);
    new TakeDown(&engine);
    // It looked on the disk for another version of every icon and every text's base, for this system: 6 % of the time in
    // the app's halts (Dec 23). The app has none.
    delete engine.findChild<QQmlFileSelector *>(QString(), Qt::FindDirectChildrenOnly);
    engine.addImageProvider(QStringLiteral("icons"), new Icons);
}
