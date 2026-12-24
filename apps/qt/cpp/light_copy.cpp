// A heavy picture's light copy (`src/light_copy.rs`).
#include "light_copy.h"

#include <QBuffer>
#include <QByteArray>
#include <QImage>
#include <QImageReader>

#include <algorithm>

rust::Vec<std::uint8_t> webp_of(rust::Slice<const std::uint8_t> picture, std::int32_t longest_side, std::int32_t quality) {
    QByteArray bytes = QByteArray::fromRawData(reinterpret_cast<const char *>(picture.data()), static_cast<qsizetype>(picture.size()));
    QBuffer from(&bytes);
    QImageReader reader(&from);
    // A photo that was taken upright is drawn upright, as every picture of its kind says how it is held.
    reader.setAutoTransform(true);
    QImage image = reader.read();
    if (image.isNull())
        return {};
    if (std::max(image.width(), image.height()) > longest_side)
        image = image.scaled(longest_side, longest_side, Qt::KeepAspectRatio, Qt::SmoothTransformation);
    QByteArray webp;
    QBuffer into(&webp);
    into.open(QIODevice::WriteOnly);
    // Written by Qt's plugin for it; without that one there is no copy.
    if (!image.save(&into, "WEBP", quality))
        return {};
    rust::Vec<std::uint8_t> out;
    out.reserve(static_cast<std::size_t>(webp.size()));
    for (const char byte : webp)
        out.push_back(static_cast<std::uint8_t>(byte));
    return out;
}
