// The app's own log (`src/applog.rs`): Qt's message handler, set before anything else runs, writes each message (QML's
// errors and warnings among them) to the log file, one line each, and hands it on to the handler before it (stderr).
// At 1 MiB the file starts again, the one before kept as `<file>.1`.
#include "applog.h"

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

void install_app_log(rust::Str path)
{
    logPath = QString::fromUtf8(path.data(), static_cast<qsizetype>(path.size()));
    QDir().mkpath(QFileInfo(logPath).absolutePath());
    before = qInstallMessageHandler(keep);
}
