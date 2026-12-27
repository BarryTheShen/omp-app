// What does not fit in the app's windows, as the web page and the phone look for it on themselves
// (`apps/ui/src/perf/misfits.ts`, `apps/native/src/misfits.ts`): words cut so short that nothing is left to tell them by,
// a short label or a plain word broken over two lines, words squeezed into a narrow column, words or a button past the
// window's side or past the edge of what holds them, one over another. The person found each of these on their own screen,
// with their own long names and big numbers. The desk tests look too, after each of their checks (`robot.cpp`, "fits").
//
// It tells what is wrong, where by the names of the app's own files and by how much, never the words, each place once a
// day (`omp_core::misfits`). It takes nothing from the person: a look a second after they last did something, at most every
// five seconds while they use the app, three milliseconds at a time.
#include "misfits.h"
#include "applog.h"
#include "items.h"

#include <QCursor>
#include <QElapsedTimer>
#include <QFontMetricsF>
#include <QGuiApplication>
#include <QHash>
#include <QLineF>
#include <QRegularExpression>
#include <QSet>
#include <QTextOption>
#include <QTimer>

#include <algorithm>
#include <cmath>
#include <memory>
#include <optional>
#include <vector>

namespace {

/** An ellipsis that leaves fewer characters than this of a longer text leaves nothing to tell it by. */
constexpr int LEAST_SHOWN = 8;
/** A label this short belongs on one line. */
constexpr int LABEL_CHARS = 12;
/** More lines than this in a column narrower than this are words squeezed into it. */
constexpr int COLUMN_LINES = 4;
constexpr qreal COLUMN_PX = 130;
/** What may be past an edge: a rounding, a frame; what two controls may share; and two lines of words. */
constexpr qreal EDGE_PX = 2;
constexpr qreal SHARED_PX = 3;
constexpr qreal LINES_PX = 4;

/** Written without spaces: broken anywhere. */
bool isUnspaced(const QString &words)
{
    static const QRegularExpression script(
        QStringLiteral("[\\p{Han}\\p{Hiragana}\\p{Katakana}\\p{Thai}]"), QRegularExpression::UseUnicodePropertiesOption);
    return words.contains(script);
}

/** The widest word anyone expects whole on its line, with nothing beside it but a space or a sentence's mark. */
qreal widestWord(const QString &words, const QFontMetricsF &metrics)
{
    static const QRegularExpression plain(
        QStringLiteral("(?<![^\\s\"“‘(])\\p{L}{4,14}(?![^\\s\"”’).,:;!?…])"), QRegularExpression::UseUnicodePropertiesOption);
    qreal widest = 0;
    for (auto each = plain.globalMatch(words.left(2'000)); each.hasNext();)
        widest = std::max(widest, metrics.horizontalAdvance(each.next().captured()));
    return widest;
}

/** Whether one of the app's own QML files made it. */
bool isOwn(const QObject *object)
{
    const QByteArrayView name(object->metaObject()->className());
    return name.contains("_QMLTYPE_") || (name.contains("_QML_") && !name.startsWith("QQuick"));
}

/** Whether it has a handler of presses of its own: a row of a list, a chip. */
bool isPressed(const QQuickItem *item)
{
    const QObjectList &own = item->children();
    return std::any_of(own.cbegin(), own.cend(), [](const QObject *one) { return one->inherits("QQuickTapHandler"); });
}

QString placeOf(QQuickItem *item)
{
    static const QRegularExpression name(QStringLiteral("^[A-Za-z][\\w-]{0,39}$"));
    QStringList names{name.match(item->objectName()).hasMatch() ? item->objectName() : kindOf(item)};
    for (QQuickItem *up = item->parentItem(); up && names.size() < 4; up = up->parentItem())
        if (isOwn(up) && kindOf(up) != names.first())
            names.prepend(kindOf(up));
    return names.join(QStringLiteral(" › ")).right(100);
}

} // namespace

QRectF MisfitLook::Frame::seen(const QRectF &at) const
{
    return at.intersected(QRectF(QPointF(left.at, top.at), QPointF(right.at, bottom.at)));
}

/** A side of what is in an item whose own edge is `at`: what is past it comes into view if the item scrolls. */
MisfitLook::Side MisfitLook::inner(const Side &one, qreal at, bool rolls, bool most)
{
    const bool tighter = most ? at < one.at : at > one.at;
    if (rolls)
        return {tighter ? at : one.at, true, false};
    return tighter ? Side{at, false, false} : one;
}

MisfitLook::MisfitLook(QQuickWindow *window)
    : whole{{0, false, true}, {qreal(window->width()), false, true}, {0, false, true}, {qreal(window->height()), false, true}}
    , pointer(window->mapFromGlobal(QCursor::pos()))
{
    next.append({window->contentItem(), {whole}});
}

bool MisfitLook::goOn(qint64 ms)
{
    QElapsedTimer clock;
    clock.start();
    while (!next.isEmpty()) {
        const Next one = next.takeLast();
        if (one.item.isNull()) {
            gone = true;
            return true;
        }
        visit(one.item, one.around);
        if (clock.elapsed() >= ms)
            return false;
    }
    for (; held < words.size() + controls.size(); ++held) {
        holdAgainst(held < words.size() ? words.at(held) : controls.at(held - words.size()), held + 1);
        if (clock.elapsed() >= ms)
            return false;
    }
    return true;
}

void MisfitLook::say(const char *kind, QQuickItem *item, qreal px, const QString &says)
{
    misfits.append({QString::fromLatin1(kind), placeOf(item), qRound(px), says.simplified().left(80)});
}

void MisfitLook::visit(QQuickItem *item, const Around &given)
{
    Around around = given;
    around.opacity *= item->opacity();
    if (!item->isVisible() || around.opacity < 0.05)
        return;
    const QRectF at = item->mapRectToScene(QRectF(0, 0, item->width(), item->height()));
    if (item->inherits("QQuickPopupItem"))
        around = {whole, around.opacity, item, nullptr, nullptr};
    else if (item->z() > 0)
        around.floats = item;

    // A field's own words scroll in it.
    const bool isField = item->property("readOnly").isValid() && !item->property("readOnly").toBool();
    if (isField || item->inherits("QQuickAbstractButton") || isPressed(item))
        lookAtControl(item, at, around);
    if (isField)
        return;
    if (item->inherits("QQuickText") || item->inherits("QQuickTextEdit"))
        lookAtWords(item, around);

    const bool rolls = item->inherits("QQuickFlickable");
    if (rolls || item->clip()) {
        const bool across = rolls && item->property("contentWidth").toReal() > item->width() + 1;
        const bool down = rolls && item->property("contentHeight").toReal() > item->height() + 1;
        Frame &frame = around.frame;
        if (across || item->clip()) {
            frame.left = inner(frame.left, at.left(), across, false);
            frame.right = inner(frame.right, at.right(), across, true);
        }
        if (down || item->clip()) {
            frame.top = inner(frame.top, at.top(), down, false);
            frame.bottom = inner(frame.bottom, at.bottom(), down, true);
        }
        if (frame.right.at - frame.left.at < 2 || frame.bottom.at - frame.top.at < 2)
            return;
        if (rolls)
            around.scrolls = item;
    }
    const QList<QQuickItem *> children = item->childItems();
    for (QQuickItem *child : children)
        next.append({child, around});
}

void MisfitLook::lookAtWords(QQuickItem *item, const Around &around)
{
    const Frame &frame = around.frame;
    const QRectF drawn = item->mapRectToScene(drawnIn(item));
    const bool isText = item->inherits("QQuickText");
    // Of words chosen from and copied (a chat's, a file's) only where they are: reading them all is a chat's worth of work.
    const QString text = isText ? wordsOf(item).trimmed() : QString();
    if (drawn.width() < 1 || drawn.height() < 1 || (isText && text.isEmpty()))
        return;
    const QRectF seen = frame.seen(drawn);
    if (seen.width() < 1 || seen.height() < 1)
        return;
    words.append({item, seen, around.surface, around.floats, around.scrolls, text});

    const int lines = std::max(1, item->property("lineCount").toInt());
    const qreal line = drawn.height() / lines;
    if (item->property("truncated").toBool()) {
        const QFontMetricsF metrics(item->property("font").value<QFont>());
        const qreal full = metrics.horizontalAdvance(QString(text).replace(QLatin1Char('\n'), QLatin1Char(' ')));
        const qreal room = item->width() * lines;
        if (full > room + 1 && std::floor(text.size() * room / full) - 1 < LEAST_SHOWN)
            say("cut", item, full - room, text);
        return;
    }

    if (!frame.right.open && drawn.right() > frame.right.at + EDGE_PX)
        return say(frame.right.window ? "off" : "cut", item, drawn.right() - frame.right.at, text);
    if (!frame.left.open && drawn.left() < frame.left.at - EDGE_PX)
        return say(frame.left.window ? "off" : "cut", item, frame.left.at - drawn.left(), text);
    // A line cut through its middle; what ends between two lines is a preview, with its own way to the rest.
    if (!frame.bottom.open && drawn.bottom() > frame.bottom.at + SHARED_PX) {
        const qreal part = std::fmod(frame.bottom.at - drawn.top(), line);
        if (part > SHARED_PX && part < line - SHARED_PX)
            return say(frame.bottom.window ? "off" : "cut", item, drawn.bottom() - frame.bottom.at, text);
    }

    if (!isText || lines < 2 || text.contains(QLatin1Char('\n')))
        return;
    const int wrap = item->property("wrapMode").toInt();
    // Code and addresses are broken anywhere on purpose.
    if (wrap == QTextOption::WrapAnywhere || isUnspaced(text))
        return;
    if (text.size() <= LABEL_CHARS)
        return say("broken", item, drawn.height() - line, text);
    if (lines > COLUMN_LINES && item->width() < COLUMN_PX)
        return say("squeezed", item, COLUMN_PX - item->width(), text);
    if (wrap == QTextOption::WrapAtWordBoundaryOrAnywhere && item->width() < 2 * COLUMN_PX) {
        const qreal room = item->width() - item->property("leftPadding").toReal() - item->property("rightPadding").toReal();
        const qreal word = widestWord(text, QFontMetricsF(item->property("font").value<QFont>()));
        if (word > room + 1)
            say("broken", item, word - room, text);
    }
}

void MisfitLook::lookAtControl(QQuickItem *item, const QRectF &at, const Around &around)
{
    const Frame &frame = around.frame;
    if (at.width() < 2 || at.height() < 2)
        return;
    const QRectF seen = frame.seen(at);
    // Wholly past an edge of what holds it: a fold has its own way to the rest.
    if (seen.width() < 1 || seen.height() < 1)
        return;
    const auto beyond = [&](const Side &side, qreal px) {
        if (side.open || px <= SHARED_PX)
            return false;
        say(side.window ? "off" : "cut", item, px, wordsOf(item));
        return true;
    };
    if (beyond(frame.right, at.right() - frame.right.at) || beyond(frame.left, frame.left.at - at.left())
        || beyond(frame.bottom, at.bottom() - frame.bottom.at) || beyond(frame.top, frame.top.at - at.top()))
        return;
    controls.append({item, seen, around.surface, around.floats, around.scrolls, {}});
}

/** Whether both are of one layer: nothing floats over the other, or over what scrolls under it, on purpose. */
bool MisfitLook::beside(const Shown &one, const Shown &other)
{
    return one.surface == other.surface && one.floats == other.floats && one.scrolls == other.scrolls;
}

/** Whether both are round and do no more than touch, as the hours on a clock's face: their boxes share corners that neither fills. */
bool MisfitLook::roundAndApart(const Shown &one, const Shown &other)
{
    const auto isRound = [](const Shown &shown) {
        return std::abs(shown.at.width() - shown.at.height()) < 1
            && shown.item->property("radius").toReal() >= shown.item->width() / 2 - 1;
    };
    return isRound(one) && isRound(other)
        && QLineF(one.at.center(), other.at.center()).length() > (one.at.width() + other.at.width()) / 2 - SHARED_PX;
}

/** Holds one of the words or controls against those after it: words over words, a control half over another or over words. */
void MisfitLook::holdAgainst(const Shown &one, qsizetype from)
{
    const auto holds = [](const QRectF &large, const QRectF &small) {
        return large.adjusted(-1, -1, 1, 1).contains(small);
    };
    const bool isWords = from <= words.size();
    for (qsizetype at = from; at < words.size() + controls.size(); ++at) {
        const bool overWords = at < words.size();
        const Shown &other = overWords ? words.at(at) : controls.at(at - words.size());
        const QRectF both = one.at.intersected(other.at);
        if (both.width() <= SHARED_PX || both.height() <= (isWords && overWords ? LINES_PX : SHARED_PX) || !beside(one, other))
            continue;
        if (one.item.isNull() || other.item.isNull()) {
            gone = true;
            return;
        }
        if (isWords && overWords) {
            // The same words twice, one over the other: a glow, or one that fades into the next.
            if (!one.words.isEmpty() && one.words == other.words)
                continue;
        } else if (isWords) {
            // A button with its words, or a row that is pressed anywhere.
            if (holds(other.at, one.at) || other.item->isAncestorOf(one.item))
                continue;
            // Buttons that come over the end of a row while the pointer is on it, and go with it.
            if (pointer.y() > other.at.top() - 2 && pointer.y() < other.at.bottom() + 2)
                continue;
        } else if (holds(one.at, other.at) || holds(other.at, one.at) || one.item->isAncestorOf(other.item)
                   || other.item->isAncestorOf(one.item) || roundAndApart(one, other)) {
            continue;
        }
        misfits.append({QStringLiteral("covered"),
                        placeOf(one.item) + QStringLiteral(" and ") + placeOf(other.item).section(QStringLiteral(" › "), -1),
                        qRound(std::min(both.width(), both.height())),
                        (one.words + QStringLiteral(" / ") + other.words).simplified().left(80)});
    }
}

namespace {

constexpr int STILL_MS = 1'000;
constexpr int EVERY_MS = 5'000;
/** Without a hand on it this long nobody is at the app. */
constexpr qint64 AWAY_MS = 120'000;
constexpr qint64 SLICE_MS = 3;

/** The looks at the windows, one after another. */
class Watch : public QObject
{
public:
    Watch(QObject *parent, rust::Fn<bool(rust::Str)> isNew) : QObject(parent), isNew(isNew)
    {
        timer.setSingleShot(true);
        connect(&timer, &QTimer::timeout, this, [this] { looks.empty() ? begin() : goOn(); });
        timer.start(EVERY_MS);
    }

private:
    void begin()
    {
        const qint64 idle = sinceInput();
        if (idle < STILL_MS || idle > AWAY_MS || (!drew && !first)) {
            first.reset();
            timer.start(idle < STILL_MS ? STILL_MS : EVERY_MS);
            return;
        }
        drew = false;
        found.clear();
        for (QWindow *window : QGuiApplication::topLevelWindows()) {
            auto *quick = qobject_cast<QQuickWindow *>(window);
            if (!quick || !quick->isExposed())
                continue;
            if (!watched.contains(quick)) {
                watched.insert(quick);
                connect(quick, &QQuickWindow::afterAnimating, this, [this] { drew = true; });
                connect(quick, &QObject::destroyed, this, [this, quick] { watched.remove(quick); });
            }
            looks.push_back(std::make_unique<MisfitLook>(quick));
        }
        timer.start(looks.empty() ? EVERY_MS : 0);
    }

    void goOn()
    {
        // A hand on the app meanwhile: what was read is of two different screens.
        if (sinceInput() < STILL_MS)
            return again();
        if (!looks.back()->goOn(SLICE_MS))
            return timer.start(0);
        const QList<Misfit> *some = looks.back()->found();
        if (!some)
            return again();
        for (const Misfit &one : *some)
            found.insert((one.kind + QStringLiteral(": ") + one.place).left(120), one.px);
        looks.pop_back();
        if (looks.empty())
            conclude();
        else
            timer.start(0);
    }

    void again()
    {
        looks.clear();
        first.reset();
        timer.start(STILL_MS);
    }

    /** What still stands at a second look a moment later is told. */
    void conclude()
    {
        if (!first && !found.isEmpty()) {
            first = found;
            timer.start(STILL_MS);
            return;
        }
        for (auto one = found.cbegin(); first && one != found.cend(); ++one) {
            const auto before = first->constFind(one.key());
            if (before == first->cend() || std::abs(*before - one.value()) > 1)
                continue;
            const QByteArray name = one.key().toUtf8();
            if (isNew(rust::Str(name.constData(), static_cast<size_t>(name.size()))))
                note_misfit(one.key(), one.value());
        }
        first.reset();
        timer.start(EVERY_MS);
    }

    QTimer timer;
    rust::Fn<bool(rust::Str)> isNew;
    QSet<QQuickWindow *> watched;
    /** Something was drawn since the last look. */
    bool drew = true;
    std::vector<std::unique_ptr<MisfitLook>> looks;
    QHash<QString, int> found;
    std::optional<QHash<QString, int>> first;
};

} // namespace

void watch_misfits(rust::Fn<bool(rust::Str)> isNew)
{
    new Watch(qApp, isNew);
}
