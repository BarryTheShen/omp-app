// What does not fit in the app's windows (`misfits.cpp`).
#pragma once

#include "rust/cxx.h"

#include <QList>
#include <QPointF>
#include <QPointer>
#include <QQuickItem>
#include <QQuickWindow>
#include <QString>

/** Something that does not fit. */
struct Misfit
{
    /** What is wrong: `cut`, `broken`, `squeezed`, `covered`, `off`. */
    QString kind;
    /** Where, by the names of the app's own QML files, the outermost first: `ThreadRow › Label`. */
    QString place;
    /** How much of it is missing, or lies over another. */
    int px = 0;
    /** What it says: for the tests, told to nobody. */
    QString words;
};

/** One look at a window, a piece at a time, so that the app has its turn in between. */
class MisfitLook
{
public:
    explicit MisfitLook(QQuickWindow *window);
    /** Goes on for `ms`; whether it is through. */
    bool goOn(qint64 ms);
    /** What it found, once it is through; null when something it still had to look at went away meanwhile. */
    const QList<Misfit> *found() const { return gone ? nullptr : &misfits; }

private:
    /** One side of what is left to see of something, and whether what is past it can be scrolled to. */
    struct Side
    {
        qreal at;
        bool open = false;
        /** It is the window's own. */
        bool window = false;
    };
    struct Frame
    {
        Side left, right, top, bottom;
        QRectF seen(const QRectF &at) const;
    };
    /** What an item hands on to what is in it. The items are only compared, never read. */
    struct Around
    {
        Frame frame;
        qreal opacity = 1;
        /** The popup it is in, the nearest item that floats over its neighbours, the nearest that scrolls. */
        const void *surface = nullptr;
        const void *floats = nullptr;
        const void *scrolls = nullptr;
    };
    struct Next
    {
        QPointer<QQuickItem> item;
        Around around;
    };
    /** Words or a control, as far as they show. */
    struct Shown
    {
        QPointer<QQuickItem> item;
        QRectF at;
        const void *surface;
        const void *floats;
        const void *scrolls;
        QString words;
    };

    static Side inner(const Side &one, qreal at, bool rolls, bool most);
    static bool beside(const Shown &one, const Shown &other);
    static bool roundAndApart(const Shown &one, const Shown &other);
    void visit(QQuickItem *item, const Around &around);
    void lookAtWords(QQuickItem *item, const Around &around);
    void lookAtControl(QQuickItem *item, const QRectF &at, const Around &around);
    void holdAgainst(const Shown &one, qsizetype from);
    void say(const char *kind, QQuickItem *item, qreal px, const QString &words);

    Frame whole;
    QPointF pointer;
    QList<Next> next;
    QList<Shown> words;
    QList<Shown> controls;
    /** How many of the words and then the controls were held against the others. */
    qsizetype held = 0;
    bool gone = false;
    QList<Misfit> misfits;
};

// Looks at the windows whenever they stand still while the person uses the app, and tells of what does not fit
// (`note_misfit`). `isNew`: whether a place was not told today.
void watch_misfits(rust::Fn<bool(rust::Str)> isNew);
