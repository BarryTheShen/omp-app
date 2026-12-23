#include "pace.h"

#include <QtGui/QImageReader>
#include <QtGui/QPainter>
#include <QtQml/QQmlFileSelector>
#include <QtQml/QQmlIncubationController>
#include <QtQml/qqml.h>
#include <QtQuick/QQuickImageProvider>
#include <QtQuick/QQuickItem>

void build_for(QObject *item, std::int32_t ms)
{
    const QQmlEngine *engine = item ? qmlEngine(item) : nullptr;
    if (QQmlIncubationController *controller = engine ? engine->incubationController() : nullptr)
        controller->incubateFor(ms);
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

void prepare_engine(QQmlApplicationEngine &engine)
{
    // It looked on the disk for another version of every icon and every text's base, for this system: 6 % of the time in
    // the app's halts (Dec 23). The app has none.
    delete engine.findChild<QQmlFileSelector *>(QString(), Qt::FindDirectChildrenOnly);
    engine.addImageProvider(QStringLiteral("icons"), new Icons);
}
