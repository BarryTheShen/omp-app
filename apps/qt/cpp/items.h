// What an item of the window is and says, for those who look at it: the log (`applog.cpp`), the look for what does not
// fit (`misfits.cpp`), the tests' eyes (`robot.cpp`).
#pragma once

#include <QQuickItem>
#include <QRectF>
#include <QString>

/** A QML type's name as written in QML: `ToolButton` for `ToolButton_QMLTYPE_12`, `Rectangle` for `QQuickRectangle`. */
QString kindOf(const QObject *object);

/** The words an item draws, as a person reads them. */
QString wordsOf(QQuickItem *item);

/** Where in a text item its words are drawn; null for what draws none itself. */
QRectF drawnIn(QQuickItem *item);
