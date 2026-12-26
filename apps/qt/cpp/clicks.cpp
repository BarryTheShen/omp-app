// A press long after a double click is a press of its own. Qt's text areas (6.11) hold a press back until the pointer moves
// or lets go, and hand it on without its time; one without a time came before the last double click's end, so after one
// double click the next press at the same place, minutes later, was taken for a triple click's third: it selected the whole
// paragraph, and the next letter typed went in its place. They take a press for a third one within the drag distance only,
// so for a press that comes too late to be one there is no such distance.
#include "clicks.h"

#include <QCoreApplication>
#include <QGuiApplication>
#include <QMouseEvent>
#include <QQuickWindow>
#include <QStyleHints>
#include <QTimer>

namespace {
class Clicks : public QObject
{
public:
    using QObject::QObject;

protected:
    bool eventFilter(QObject *watched, QEvent *event) override
    {
        const QEvent::Type type = event->type();
        if (type != QEvent::MouseButtonPress && type != QEvent::MouseButtonDblClick && type != QEvent::MouseMove
            && type != QEvent::MouseButtonRelease)
            return false;
        QStyleHints *hints = QGuiApplication::styleHints();
        // The window's own events come here first, then each again at the item it reaches.
        if (qobject_cast<QQuickWindow *>(watched)) {
            const quint64 now = static_cast<QMouseEvent *>(event)->timestamp();
            if (type == QEvent::MouseButtonDblClick)
                doubled = now;
            else if (type == QEvent::MouseButtonPress)
                late = doubled != 0 && now - doubled > quint64(hints->mouseDoubleClickInterval());
            return false;
        }
        if (!late)
            return false;
        const int distance = hints->startDragDistance();
        if (distance > 0 && watched->inherits("QQuickTextEdit")) {
            hints->setStartDragDistance(0);
            QTimer::singleShot(0, hints, [hints, distance] { hints->setStartDragDistance(distance); });
        }
        return false;
    }

private:
    quint64 doubled = 0;
    bool late = false;
};
}

void install_clicks()
{
    qApp->installEventFilter(new Clicks(qApp));
}
