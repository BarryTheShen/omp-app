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

rust::Vec<std::uint8_t> bytes_of(const QByteArray &bytes) {
    rust::Vec<std::uint8_t> out;
    out.reserve(static_cast<std::size_t>(bytes.size()));
    for (const char byte : bytes)
        out.push_back(static_cast<std::uint8_t>(byte));
    return out;
}

rust::String text_of(const QByteArray &utf8) {
    return rust::String::lossy(utf8.constData(), static_cast<std::size_t>(utf8.size()));
}

} // namespace

rust::Vec<std::uint8_t> clipboard_picture(rust::String &mime) {
    const QMimeData *data = copied();
    if (data == nullptr)
        return {};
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
        return {};
    const QImage image = qvariant_cast<QImage>(data->imageData());
    if (image.isNull())
        return {};
    QByteArray png;
    QBuffer buffer(&png);
    buffer.open(QIODevice::WriteOnly);
    if (!image.save(&buffer, "PNG"))
        return {};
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
