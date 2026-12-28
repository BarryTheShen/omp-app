#include "items.h"

#include <QQuickTextDocument>
#include <QRegularExpression>
#include <QTextDocument>
#include <QTextDocumentFragment>

QString kindOf(const QObject *object)
{
    QString name = QString::fromUtf8(object->metaObject()->className());
    static const QRegularExpression made(QStringLiteral("(?:_QMLTYPE_\\d+|_QML_\\d+)+$"));
    name.remove(made);
    return name.startsWith(QStringLiteral("QQuick")) ? name.mid(6) : name;
}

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
