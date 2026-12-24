// The clipboard as the message box reads it on a paste (`src/clipboard.rs`).
#include "clipboard.h"

#include <QBuffer>
#include <QByteArray>
#include <QClipboard>
#include <QGuiApplication>
#include <QImage>
#include <QMimeData>

namespace {

const QMimeData *copied() {
    QClipboard *clipboard = QGuiApplication::clipboard();
    return clipboard == nullptr ? nullptr : clipboard->mimeData();
}

// Copied whole: a `rust::Vec` takes one byte after the other, a tenth of a second for a big picture.
std::unique_ptr<std::string> bytes_of(const QByteArray &bytes) {
    return std::make_unique<std::string>(bytes.constData(), static_cast<std::size_t>(bytes.size()));
}

rust::String text_of(const QByteArray &utf8) {
    return rust::String::lossy(utf8.constData(), static_cast<std::size_t>(utf8.size()));
}

} // namespace

std::unique_ptr<std::string> clipboard_picture(rust::String &mime) {
    const QMimeData *data = copied();
    if (data == nullptr)
        return bytes_of({});
    // The picture as it was copied, when it is in a type the models read.
    for (const char *type : {"image/png", "image/jpeg", "image/gif", "image/webp"}) {
        if (!data->hasFormat(QString::fromLatin1(type)))
            continue;
        const QByteArray bytes = data->data(QString::fromLatin1(type));
        if (bytes.isEmpty())
            continue;
        mime = rust::String(type);
        return bytes_of(bytes);
    }
    if (!data->hasImage())
        return bytes_of({});
    const QImage image = qvariant_cast<QImage>(data->imageData());
    if (image.isNull())
        return bytes_of({});
    QByteArray png;
    QBuffer buffer(&png);
    buffer.open(QIODevice::WriteOnly);
    if (!image.save(&buffer, "PNG"))
        return bytes_of({});
    mime = rust::String("image/png");
    return bytes_of(png);
}

rust::String clipboard_uri_list() {
    const QMimeData *data = copied();
    return data == nullptr ? rust::String() : text_of(data->data(QStringLiteral("text/uri-list")));
}

rust::String clipboard_text() {
    const QMimeData *data = copied();
    return data == nullptr ? rust::String() : text_of(data->text().toUtf8());
}
void clipboard_set_text(rust::Str text) {
    QClipboard *clipboard = QGuiApplication::clipboard();
    if (clipboard != nullptr)
        clipboard->setText(QString::fromUtf8(text.data(), static_cast<qsizetype>(text.size())));
}
