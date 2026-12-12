// The app's own log (`src/applog.rs`): Qt's message handler, set before anything else runs, writes each message (QML's
// errors and warnings among them) to the log file, one line each, and hands it on to the handler before it (stderr).
// At 1 MiB the file starts again, the one before kept as `<file>.1`.
#include "applog.h"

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

namespace {

constexpr qint64 LOG_BYTES = 1024 * 1024;

QString logPath;
QMutex logLock;
QtMessageHandler before = nullptr;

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
    {
        QMutexLocker locked(&logLock);
        QFile file(logPath);
        if (file.size() > LOG_BYTES) {
            QFile::remove(logPath + QStringLiteral(".1"));
            QFile::rename(logPath, logPath + QStringLiteral(".1"));
        }
        if (file.open(QIODevice::Append | QIODevice::Text)) {
            const QString category = context.category && qstrcmp(context.category, "default") != 0
                ? QStringLiteral(" [%1]").arg(QString::fromUtf8(context.category))
                : QString();
            const QString line = QStringLiteral("%1 %2%3 %4\n")
                                     .arg(QDateTime::currentDateTime().toString(Qt::ISODateWithMs),
                                          QString::fromUtf8(levelOf(type)), category,
                                          QString(message).replace(QLatin1Char('\n'), QStringLiteral(" | ")));
            file.write(line.toUtf8());
        }
    }
    if (before)
        before(type, context, message);
}

} // namespace

// How long the app has run, from before anything else (the probes' `shown` and `stall` lines).
QElapsedTimer sinceStart;

void install_app_log(rust::Str path)
{
    sinceStart.start();
    logPath = QString::fromUtf8(path.data(), static_cast<qsizetype>(path.size()));
    QDir().mkpath(QFileInfo(logPath).absolutePath());
    before = qInstallMessageHandler(keep);
}

// ---- Probes (thread "Desktop app: probes and logs"): what the person did, as lines in the same log ----------------
// One line each, `info [omp.probe] <kind> {json}`: every click with the control it landed on (its accessible name or
// object name, and its kind), key chords with Ctrl, Alt or Meta (never plain typing), the window gaining or losing
// focus, and at start the display server and scale. Nothing typed and nothing on screen is recorded, only names.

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

namespace {

Q_LOGGING_CATEGORY(probeLog, "omp.probe")

void probe(const char *kind, const QJsonObject &fields)
{
    qCInfo(probeLog).noquote() << kind << QString::fromUtf8(QJsonDocument(fields).toJson(QJsonDocument::Compact));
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

/** What a person or a screen reader would call the item: its Accessible.name, else its text, else its objectName. */
QString nameOf(QQuickItem *item)
{
    QQmlContext *context = qmlContext(item);
    if (context) {
        const QVariant accessible = QQmlProperty(item, QStringLiteral("Accessible.name"), context).read();
        if (accessible.isValid() && !accessible.toString().isEmpty())
            return accessible.toString();
    }
    const QVariant text = item->property("text");
    if (text.isValid() && !text.toString().isEmpty())
        return text.toString().left(80);
    return item->objectName();
}

/**
 * The first visible text inside `item` (its own children first, then theirs), a few levels deep: a row or a button
 * whose label is a child beside the mouse area a click lands on. Empty when none.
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
    return holds && !item->inherits("QQuickOverlay") ? item : nullptr;
}

class Probes : public QObject
{
public:
    using QObject::QObject;

protected:
    bool eventFilter(QObject *watched, QEvent *event) override
    {
        switch (event->type()) {
        case QEvent::MouseButtonRelease: {
            auto *window = qobject_cast<QQuickWindow *>(watched);
            if (!window)
                break;
            const auto *mouse = static_cast<QMouseEvent *>(event);
            QQuickItem *hit = deepestAt(window->contentItem(), mouse->scenePosition());
            // The control: the nearest item from the hit up that has a name, or (for the hit and its three nearest
            // parents) a label inside it, as a row's text beside the mouse area the click lands on; its kind.
            QString name;
            QString kind;
            QString object;
            int level = 0;
            for (QQuickItem *item = hit; item && name.isEmpty(); item = item->parentItem(), ++level) {
                name = nameOf(item);
                if (name.isEmpty() && level < 4)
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
            break;
        }
        // Keys at Qt's shortcut step: it goes once to the focused control before the key does, also for a key that
        // control takes for itself (Ctrl+K in a text box), which the window's own key event never shows.
        case QEvent::ShortcutOverride: {
            const auto *key = static_cast<QKeyEvent *>(event);
            const Qt::KeyboardModifiers chord = key->modifiers() & (Qt::ControlModifier | Qt::AltModifier | Qt::MetaModifier);
            const bool named = key->key() == Qt::Key_Escape || (key->key() >= Qt::Key_F1 && key->key() <= Qt::Key_F35);
            if ((chord == Qt::NoModifier && !named) || key->isAutoRepeat() || key->key() == Qt::Key_Control
                || key->key() == Qt::Key_Alt || key->key() == Qt::Key_Meta || key->key() == Qt::Key_Shift)
                break;
            // One key reaches the window and then its focused control: one line, by the event's time and keys.
            const quint64 stamp = key->timestamp();
            const int combination = key->keyCombination().toCombined();
            if (stamp == lastKeyStamp && combination == lastKey)
                break;
            lastKeyStamp = stamp;
            lastKey = combination;
            probe("key", {{QStringLiteral("keys"),
                           QKeySequence(key->keyCombination()).toString(QKeySequence::PortableText)}});
            break;
        }
        case QEvent::WindowActivate:
        case QEvent::WindowDeactivate: {
            auto *window = qobject_cast<QQuickWindow *>(watched);
            if (!window)
                break;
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
    quint64 lastKeyStamp = 0;
    int lastKey = 0;
};

/**
 * How the window keeps up on this computer (round 28: the owner's laptop lagged where the test screens did not): a tick
 * every 100 ms that comes late means the app was busy that long and could not draw or take a click. `shown` once, when
 * the first window is on screen, with how long that took from start; `stall` for each wait past 250 ms, with its length,
 * so the line's time sits beside the click or key just before it (at most 20 a minute).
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
        const qint64 waited = last.restart();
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
        if (minute.elapsed() >= 60000) {
            told = 0;
            minute.restart();
        }
        if (waited > 250 && told < 20) {
            ++told;
            probe("stall", {{QStringLiteral("ms"), waited}, {QStringLiteral("atMs"), sinceStart.elapsed()}});
        }
    }
    QTimer tick;
    QElapsedTimer last;
    QElapsedTimer minute;
    bool shown = false;
    int told = 0;
};

} // namespace

#include <QQmlDebuggingEnabler>

void install_probes()
{
    auto *app = qobject_cast<QGuiApplication *>(QCoreApplication::instance());
    if (!app)
        return;
    app->installEventFilter(new Probes(app));
    new Stalls(app);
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
