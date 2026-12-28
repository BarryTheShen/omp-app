// The pictures of formulas in a rich text (`src/formulas.rs`).
#include "formulas.h"

#include <QBuffer>
#include <QCache>
#include <QGuiApplication>
#include <QImage>
#include <QImageReader>
#include <QQuickTextDocument>
#include <QTextBlock>
#include <QTextDocument>
#include <QUrl>

namespace {

/** The picture `name` holds (`data:image/svg+xml;base64,…`, `omp_core::math`), `size` pixels large in the text. */
QImage drawn(const QString &name, QSizeF size)
{
    // At twice the screen's pixels where those are large, so its thin lines are as clear as the words' round it.
    const qreal ratio = qGuiApp->devicePixelRatio();
    const QSize pixels = (size * (ratio < 2 ? ratio * 2 : ratio)).toSize();
    // A reply still coming sets its words again with each update.
    static QCache<QString, QImage> kept(16 * 1024);
    const QString key = QString::number(pixels.width()) + QLatin1Char('x') + QString::number(pixels.height()) + name;
    if (const QImage *known = kept.object(key))
        return *known;
    QByteArray svg = QByteArray::fromBase64(QStringView(name).mid(name.indexOf(QLatin1Char(',')) + 1).toLatin1());
    QBuffer source(&svg);
    QImageReader reader(&source, "svg");
    reader.setScaledSize(pixels);
    const QImage picture = reader.read();
    kept.insert(key, new QImage(picture), 1 + static_cast<int>(picture.sizeInBytes() / 1024));
    return picture;
}

} // namespace

void draw_formulas(QObject *text)
{
    auto *quick = qobject_cast<QQuickTextDocument *>(text);
    QTextDocument *document = quick ? quick->textDocument() : nullptr;
    if (!document)
        return;
    for (QTextBlock block = document->begin(); block.isValid(); block = block.next()) {
        for (auto part = block.begin(); !part.atEnd(); ++part) {
            const QTextCharFormat format = part.fragment().charFormat();
            if (!format.isImageFormat())
                continue;
            const QTextImageFormat image = format.toImageFormat();
            if (!image.name().startsWith(QLatin1String("data:image/svg+xml;base64,")))
                continue;
            const QImage picture = drawn(image.name(), QSizeF(image.width(), image.height()));
            if (!picture.isNull())
                document->addResource(QTextDocument::ImageResource, document->baseUrl().resolved(QUrl(image.name())), picture);
        }
    }
}
