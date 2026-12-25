// A heavy picture's light copy (`src/light_copy.rs`).
#include "light_copy.h"

#include <QBuffer>
#include <QByteArray>
#include <QImage>
#include <QImageReader>

#include <algorithm>

std::uint64_t picture_size(rust::Slice<const std::uint8_t> picture) {
    QByteArray bytes = QByteArray::fromRawData(reinterpret_cast<const char *>(picture.data()), static_cast<qsizetype>(picture.size()));
    QBuffer from(&bytes);
    QImageReader reader(&from);
    QSize size = reader.size();
    const bool lies = reader.transformation().testFlag(QImageIOHandler::TransformationRotate90);
    if (size.width() > 1000 || size.height() > 1000)
        reader.setScaledSize(size.scaled(1000, 1000, Qt::KeepAspectRatio));
    // Only what can be read is drawn: a file of another kind may have a picture's head.
    const QImage drawn = reader.read();
    if (drawn.isNull())
        return 0;
    if (!size.isValid())
        size = drawn.size();
    if (lies)
        size.transpose();
    return static_cast<std::uint64_t>(size.width()) << 32 | static_cast<std::uint64_t>(size.height());
}

std::unique_ptr<std::string> webp_of(rust::Slice<const std::uint8_t> picture, std::int32_t longest_side, std::int32_t quality) {
    QByteArray bytes = QByteArray::fromRawData(reinterpret_cast<const char *>(picture.data()), static_cast<qsizetype>(picture.size()));
    QBuffer from(&bytes);
    QImageReader reader(&from);
    // A photo that was taken upright is drawn upright, as every picture of its kind says how it is held.
    reader.setAutoTransform(true);
    QImage image = reader.read();
    if (image.isNull())
        return std::make_unique<std::string>();
    if (std::max(image.width(), image.height()) > longest_side)
        image = image.scaled(longest_side, longest_side, Qt::KeepAspectRatio, Qt::SmoothTransformation);
    QByteArray webp;
    QBuffer into(&webp);
    into.open(QIODevice::WriteOnly);
    // Written by Qt's plugin for it; without that one there is no copy.
    if (!image.save(&into, "WEBP", quality))
        return std::make_unique<std::string>();
    return std::make_unique<std::string>(webp.constData(), static_cast<std::size_t>(webp.size()));
}
