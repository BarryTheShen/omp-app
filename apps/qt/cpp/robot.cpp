// The tests' eyes. The web app's tests see its page through the browser; a Qt Quick window has nothing of the kind, so this
// app was tested by looking at pictures of it. Started with OMP_DESKTOP_ROBOT=<path> the app answers on that socket, one
// JSON object a line, what is on screen: each item a person sees that has words, a name or takes a press, with its place in
// the window. It only reads. The tests press, type and scroll through the window system, as a person does.
//
//   {"do":"see"}     -> {"windows":[{"title","x","y","w","h","active","items":[...]}],"focus":{...}}
//   {"do":"whole"}   -> the same with what is scrolled out of view (`out`), icons (`icon`) and filled or framed boxes (`box`),
//                       for holding a screen against the web app's
//   {"do":"frames"}  -> {"frames": <drawn since the start>, "still": <ms since the last one>, "turn": <the longest the app
//                       did not answer its events since the last such question, in ms>, "busy": <the most work it did in one
//                       such turn, in ms of the processor: the same on a computer that has other work>}
#include "robot.h"

#include <QElapsedTimer>
#include <QGuiApplication>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLocalServer>
#include <QLocalSocket>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQmlProperty>
#include <QQuickItem>
#include <QQuickTextDocument>
#include <QQuickWindow>
#include <QRegularExpression>
#include <QScreen>
#include <QTextDocument>
#include <QTextDocumentFragment>
#include <QTimer>

#include <algorithm>
#include <ctime>

namespace {

/** A QML type's name as written in QML (`applog.cpp` `kindOf`). */
QString kindOf(const QObject *object)
{
    QString name = QString::fromUtf8(object->metaObject()->className());
    static const QRegularExpression made(QStringLiteral("_QMLTYPE_\\d+$|_QML_\\d+$"));
    name.remove(made);
    return name.startsWith(QStringLiteral("QQuick")) ? name.mid(6) : name;
}

QString readName(QQuickItem *item)
{
    // An item on its way out (a row just taken from its list) is still in the window with a context that is no longer
    // valid, and reading an attached property through that one crashes.
    QQmlContext *context = qmlContext(item);
    return context && context->isValid()
        ? QQmlProperty(item, QStringLiteral("Accessible.name"), context).read().toString() : QString();
}

/** The words an item draws, as a person reads them. */
QString wordsOf(QQuickItem *item)
{
    const QVariant format = item->property("textFormat");
    // A rich text's words are in its document. Its `text` is written out as HTML at each reading and read back below: that
    // held the window for longer than what the robot was measuring.
    if (format.isValid() && format.toInt() == Qt::RichText) {
        const auto *quick = item->property("textDocument").value<QQuickTextDocument *>();
        if (quick && quick->textDocument())
            return quick->textDocument()->toPlainText();
    }
    const QVariant text = item->property("text");
    if (!text.isValid())
        return {};
    const QString words = text.toString();
    // Plain (0) as it is; styled (4) and rich (1) text always marked up, automatic (2) where a tag says so.
    const int kind = format.isValid() ? format.toInt() : Qt::PlainText;
    const bool rich = kind == Qt::AutoText ? Qt::mightBeRichText(words)
        : kind != Qt::PlainText && (words.contains(QLatin1Char('<')) || words.contains(QLatin1Char('&')));
    return rich ? QTextDocumentFragment::fromHtml(words).toPlainText() : words;
}

/** A font's size in pixels, also when it is set in points (the only way to one with a part of a pixel). */
double pixels(const QFont &font)
{
    if (font.pixelSize() > 0)
        return font.pixelSize();
    return qRound(font.pointSizeF() * QGuiApplication::primaryScreen()->logicalDotsPerInchY() / 7.2) / 10.0;
}

QJsonObject placeOf(const QRectF &at)
{
    return {{"x", qRound(at.x() * 10) / 10.0}, {"y", qRound(at.y() * 10) / 10.0},
            {"w", qRound(at.width() * 10) / 10.0}, {"h", qRound(at.height() * 10) / 10.0}};
}

/** Where in a text item its words are drawn; null for what draws none itself. */
QRectF drawnIn(QQuickItem *item)
{
    const QVariant wide = item->property("contentWidth");
    const QVariant align = item->property("effectiveHorizontalAlignment");
    if (!wide.isValid() || !align.isValid())
        return {};
    const QSizeF words(wide.toReal(), item->property("contentHeight").toReal());
    const QRectF room = QRectF(0, 0, item->width(), item->height())
        .adjusted(item->property("leftPadding").toReal(), item->property("topPadding").toReal(),
                  -item->property("rightPadding").toReal(), -item->property("bottomPadding").toReal());
    const auto placed = [](int alignment, int end, int middle, qreal from, qreal space, qreal size) {
        return alignment & end ? from + space - size : alignment & middle ? from + (space - size) / 2 : from;
    };
    return {placed(align.toInt(), Qt::AlignRight, Qt::AlignHCenter, room.x(), room.width(), words.width()),
            placed(item->property("verticalAlignment").toInt(), Qt::AlignBottom, Qt::AlignVCenter, room.y(), room.height(),
                   words.height()),
            words.width(), words.height()};
}

/** A colour as "#aarrggbb"; empty for what draws nothing. */
QString inkOf(const QVariant &value)
{
    const QColor color = value.value<QColor>();
    return color.isValid() && color.alpha() > 0 ? color.name(QColor::HexArgb) : QString();
}

/** What an item draws besides words, for "whole": an icon, or a box with a fill or a frame. */
QJsonObject drawingOf(QQuickItem *item)
{
    if (kindOf(item) == QLatin1String("Icon")) {
        const QString shape = item->property("shape").toString();
        return shape.isEmpty() ? QJsonObject() : QJsonObject{{"icon", shape}, {"color", inkOf(item->property("color"))}};
    }
    if (!item->inherits("QQuickRectangle"))
        return {};
    const QString fill = inkOf(item->property("color"));
    // Its line only where it has one: reading `border` makes one, and Qt then draws a clear rectangle black.
    const QObject *border = nullptr;
    for (const QObject *each : item->children())
        if (each->inherits("QQuickPen"))
            border = each;
    const QString line = border && border->property("width").toReal() > 0 ? inkOf(border->property("color")) : QString();
    if (fill.isEmpty() && line.isEmpty())
        return {};
    return {{"box", true}, {"fill", fill}, {"line", line}, {"radius", item->property("radius").toReal()}};
}

/**
 * Adds what is seen of `item` and what is in it: `view` is what the items over it let through. With `scrolled` (what the
 * scrolled views over it let through) all that is in those views is added, in sight or not.
 */
void see(QQuickItem *item, QRectF view, qreal opacity, QJsonArray &out, const QRectF *scrolled = nullptr)
{
    opacity *= item->opacity();
    if (!item->isVisible() || opacity < 0.05)
        return;
    const QRectF at = item->mapRectToScene(QRectF(0, 0, item->width(), item->height()));
    QRectF through;
    if (scrolled != nullptr && item->inherits("QQuickFlickable")) {
        through = scrolled->intersected(view).intersected(at);
        view = QRectF(-1e6, -1e6, 2e6, 2e6);
        scrolled = &through;
    } else if (item->clip()) {
        view = view.intersected(at);
    }
    if (view.isEmpty())
        return;
    const QRectF seen = at.intersected(view);
    if (scrolled != nullptr && !seen.isEmpty()) {
        QJsonObject drawing = drawingOf(item);
        if (!drawing.isEmpty()) {
            const QJsonObject place = placeOf(at);
            for (auto each = place.begin(); each != place.end(); ++each)
                drawing[each.key()] = each.value();
            drawing["kind"] = kindOf(item);
            if (opacity < 0.99)
                drawing["opacity"] = opacity;
            if (seen.intersected(*scrolled).isEmpty())
                drawing["out"] = true;
            out.append(drawing);
        }
    }
    const QString words = wordsOf(item);
    const QString name = readName(item);
    const bool input = item->property("readOnly").isValid();
    if (!seen.isEmpty() && (!words.isEmpty() || !name.isEmpty() || !item->objectName().isEmpty() || input
                            || item->acceptedMouseButtons() != Qt::NoButton)) {
        QJsonObject one = placeOf(at);
        one["kind"] = kindOf(item);
        if (seen != at)
            one["seen"] = placeOf(seen);
        if (!words.isEmpty() || input)
            one["text"] = words;
        const QRectF drawn = words.isEmpty() ? QRectF() : drawnIn(item);
        if (!drawn.isNull())
            one["drawn"] = placeOf(item->mapRectToScene(drawn));
        if (item->property("truncated").toBool())
            one["cut"] = true;
        if (!name.isEmpty())
            one["name"] = name;
        if (!item->objectName().isEmpty())
            one["id"] = item->objectName();
        if (!item->isEnabled())
            one["disabled"] = true;
        if (item->hasActiveFocus())
            one["focus"] = true;
        const QVariant checked = item->property("checked");
        if (checked.isValid() && checked.toBool())
            one["checked"] = true;
        if (item->property("selected").toBool())
            one["selected"] = true;
        const QVariant color = item->property("color");
        if (!words.isEmpty() && color.isValid())
            one["color"] = color.toString();
        const QVariant font = item->property("font");
        if (!words.isEmpty() && font.canConvert<QFont>())
            one["px"] = pixels(font.value<QFont>());
        if (scrolled != nullptr) {
            if (!words.isEmpty() && font.canConvert<QFont>())
                one["weight"] = font.value<QFont>().weight();
            if (opacity < 0.99)
                one["opacity"] = opacity;
            if (seen.intersected(*scrolled).isEmpty())
                one["out"] = true;
        }
        out.append(one);
    }
    QList<QQuickItem *> children = item->childItems();
    std::stable_sort(children.begin(), children.end(), [](auto *a, auto *b) { return a->z() < b->z(); });
    for (QQuickItem *child : children)
        see(child, view, opacity, out, scrolled);
}

class Robot : public QObject
{
public:
    explicit Robot(const QString &path) : QObject(qApp)
    {
        clock.start();
        QLocalServer::removeServer(path);
        server.setSocketOptions(QLocalServer::UserAccessOption);
        if (!server.listen(path)) {
            qWarning("robot: no socket at %s: %s", qPrintable(path), qPrintable(server.errorString()));
            return;
        }
        connect(&server, &QLocalServer::newConnection, this, [this] {
            QLocalSocket *socket = server.nextPendingConnection();
            connect(socket, &QLocalSocket::disconnected, socket, &QObject::deleteLater);
            connect(socket, &QLocalSocket::readyRead, this, [this, socket] {
                while (socket->canReadLine()) {
                    const QJsonObject asked = QJsonDocument::fromJson(socket->readLine()).object();
                    socket->write(QJsonDocument(answer(asked["do"].toString())).toJson(QJsonDocument::Compact) + '\n');
                }
            });
        });
        // The longest wait between two turns of the event loop: how long the window stood still, without the time the
        // robot itself took to look at it (up to 60 ms in a large window full of a long chat).
        connect(&beat, &QTimer::timeout, this, [this] {
            const qint64 now = clock.elapsed();
            longest = qMax(longest, now - turned - own);
            turned = now;
            const qint64 worked = work();
            busiest = qMax(busiest, worked - before);
            before = worked;
            own = 0;
            for (QWindow *window : QGuiApplication::topLevelWindows()) {
                auto *quick = qobject_cast<QQuickWindow *>(window);
                if (quick == nullptr || watched.contains(quick))
                    continue;
                watched.append(quick);
                connect(quick, &QObject::destroyed, this, [this, quick] { watched.removeAll(quick); });
                connect(quick, &QQuickWindow::frameSwapped, this, [this] {
                    frames += 1;
                    drawn = clock.elapsed();
                });
            }
        });
        beat.start(10);
    }

private:
    /** What the window's thread has had of the processor, in ms. */
    static qint64 work()
    {
        timespec used{};
        clock_gettime(CLOCK_THREAD_CPUTIME_ID, &used);
        return used.tv_sec * 1000 + used.tv_nsec / 1000000;
    }

    QJsonObject answer(const QString &what)
    {
        if (what == QLatin1String("frames")) {
            const QJsonObject told{{"frames", frames}, {"still", clock.elapsed() - drawn}, {"turn", longest}, {"busy", busiest}};
            longest = 0;
            busiest = 0;
            return told;
        }
        const bool whole = what == QLatin1String("whole");
        if (!whole && what != QLatin1String("see"))
            return {{"error", QStringLiteral("unknown: %1").arg(what)}};
        const qint64 from = clock.elapsed();
        const qint64 worked = work();
        QJsonArray windows;
        for (QWindow *window : QGuiApplication::topLevelWindows()) {
            auto *quick = qobject_cast<QQuickWindow *>(window);
            if (quick == nullptr || !quick->isVisible())
                continue;
            QJsonArray items;
            const QRectF room(0, 0, quick->width(), quick->height());
            see(quick->contentItem(), room, 1, items, whole ? &room : nullptr);
            windows.append(QJsonObject{{"title", quick->title()}, {"x", quick->x()}, {"y", quick->y()},
                                       {"w", quick->width()}, {"h", quick->height()},
                                       {"active", quick->isActive()}, {"items", items}});
        }
        own += clock.elapsed() - from;
        before += work() - worked;
        return {{"windows", windows}, {"took", clock.elapsed() - from}};
    }

    QLocalServer server;
    QTimer beat;
    QElapsedTimer clock;
    QList<QQuickWindow *> watched;
    qint64 turned = 0;
    qint64 longest = 0;
    qint64 before = 0;
    qint64 busiest = 0;
    qint64 own = 0;
    qint64 drawn = 0;
    qint64 frames = 0;
};

} // namespace

void install_robot(rust::Str path)
{
    new Robot(QString::fromUtf8(path.data(), static_cast<qsizetype>(path.size())));
}
