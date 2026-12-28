// The application palette's link colour (`src/palette.rs`): Qt's Markdown text draws its links in it.
#include "palette.h"

#include <QColor>
#include <QGuiApplication>
#include <QPalette>
#include <QString>

void set_link_colour(rust::Str colour)
{
    const QColor link(QString::fromUtf8(colour.data(), static_cast<qsizetype>(colour.size())));
    if (!link.isValid())
        return;
    QPalette palette = QGuiApplication::palette();
    palette.setColor(QPalette::Link, link);
    palette.setColor(QPalette::LinkVisited, link);
    QGuiApplication::setPalette(palette);
}
