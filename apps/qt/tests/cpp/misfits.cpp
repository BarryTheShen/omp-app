// The look for what does not fit (`cpp/misfits.cpp`) over small pages: it names each fault that is planted, and nothing of
// what is right. tests/cpp/run.sh
#include "misfits.h"
#include "applog.h"

#include <QFontMetricsF>
#include <QGuiApplication>
#include <QQmlComponent>
#include <QQmlEngine>

#include <cstdio>
#include <memory>

void note_misfit(const QString &, int) {}
qint64 sinceInput() { return 0; }

namespace {

struct Page
{
    const char *name;
    const char *qml;
    /** What the look has to say, `kind: words`, in any order. */
    QStringList told;
};

const QList<Page> pages{
    {"words that fit", R"(
        Text { text: "All of it stands here" }
        Text { y: 40; width: 200; wrapMode: Text.WordWrap; text: "A sentence that goes on for more than one line of its room, as sentences do" }
        Text { y: 120; width: 160; elide: Text.ElideRight; text: "A long name of a chat that is told by its beginning" })",
     {}},
    {"a name with nothing left to tell it by", R"(
        Text { width: 44; elide: Text.ElideRight; text: "999 of 3680 done" }
        Text { y: 40; width: 44; height: 20; clip: true; text: "Short" })",
     {"cut: 999 of 3680 done"}},
    {"a count over two lines", R"(
        Text { width: 40; wrapMode: Text.WordWrap; text: "12 of 368" }
        Text { x: 100; width: 40; wrapMode: Text.WrapAnywhere; text: "a1b2c3d4" }
        Text { x: 200; text: "Two\nlines" })",
     {"broken: 12 of 368"}},
    {"a plain word broken in its middle", R"(
        Text { width: 70; wrapMode: Text.Wrap; text: "In consideration of it" }
        Text { x: 200; width: 70; wrapMode: Text.Wrap; text: "See /srv/projects/something/else" })",
     {"broken: In consideration of it"}},
    {"words in a narrow column", R"(
        Text { width: 80; wrapMode: Text.WordWrap; text: "Each of these words is on a line of its own, one over the other, down the page" })",
     {"squeezed: Each of these words is on a line of its own, one over the other, down the page"}},
    {"words past the window's side", R"(
        Text { x: 370; text: "Out of the window" }
        Text { x: 10; y: 60; text: "In it" })",
     {"off: Out of the window"}},
    {"a button past the window's side, and one past what holds it", R"(
        AbstractButton { x: 380; width: 40; height: 30; text: "Off" }
        Item { y: 60; width: 100; height: 40; clip: true
            AbstractButton { x: 70; width: 60; height: 30; text: "Half" } }
        Item { y: 120; width: 100; height: 40; clip: true
            AbstractButton { x: 120; width: 60; height: 30; text: "Folded away" } })",
     {"off: Off", "cut: Half"}},
    {"something pressed by its own handler past the window's side", R"(
        Rectangle { x: 380; width: 40; height: 30; TapHandler {} }
        Rectangle { x: 380; y: 60; width: 40; height: 30 })",
     {"off: "}},
    {"a line cut through its middle", R"(
        Item { width: 200; height: 26; clip: true
            Text { width: 200; wrapMode: Text.WordWrap; lineHeight: 20; lineHeightMode: Text.FixedHeight; text: "The first of its lines is whole and the second one is not" } }
        Item { y: 60; width: 200; height: 40; clip: true
            Text { width: 200; wrapMode: Text.WordWrap; lineHeight: 20; lineHeightMode: Text.FixedHeight; text: "Two of its lines are whole and the third one is not there at all, as in a preview" } })",
     {"cut: The first of its lines is whole and the second one is not"}},
    {"what scrolls into view", R"(
        Flickable { width: 200; height: 50; contentWidth: 200; contentHeight: 200; clip: true
            Text { y: 40; text: "Halfway" }
            AbstractButton { y: 45; x: 150; width: 40; height: 30; text: "Too" } })",
     {}},
    {"a row that scrolls down but not across", R"(
        Flickable { width: 200; height: 50; contentWidth: 200; contentHeight: 200; clip: true
            Text { x: 150; text: "Past its side" } })",
     {"cut: Past its side"}},
    {"words over words", R"(
        Text { text: "Under the other" }
        Text { x: 40; y: 4; text: "Over the one" }
        Text { y: 100; text: "A glow" }
        Text { y: 101; text: "A glow" })",
     {"covered: Over the one / Under the other"}},
    {"a button over the end of words", R"(
        Text { y: 200; text: "A name that runs under the button" }
        AbstractButton { x: 100; y: 195; width: 60; height: 24 }
        AbstractButton { y: 250; width: 200; height: 30
            contentItem: Text { text: "Its own words" } })",
     {"covered: A name that runs under the button /"}},
    {"round buttons beside each other, whose boxes share a corner", R"(
        Rectangle { x: 100; y: 100; width: 28; height: 28; radius: 14; TapHandler {} }
        Rectangle { x: 120; y: 121; width: 28; height: 28; radius: 14; TapHandler {} })",
     {}},
    {"round buttons into each other", R"(
        Rectangle { x: 100; y: 100; width: 28; height: 28; radius: 14; TapHandler {} }
        Rectangle { x: 112; y: 112; width: 28; height: 28; radius: 14; TapHandler {} })",
     {"covered: /"}},
    {"what floats over the rest", R"(
        Text { text: "Under a menu that is open" }
        Rectangle { z: 1; x: 40; width: 100; height: 40; Text { text: "In the menu" } })",
     {}},
    {"what cannot be seen", R"(
        Text { x: 370; opacity: 0; text: "Out of the window" }
        Text { x: 370; y: 40; visible: false; text: "Out of the window" }
        Item { x: 380; y: 80; width: 0; height: 20; clip: true; Text { text: "Out of the window" } })",
     {}},
    {"a field's own words", R"(
        TextInput { width: 60; clip: true; text: "Much longer than the field is wide" })",
     {}},
};

} // namespace

int main(int argc, char **argv)
{
    QGuiApplication app(argc, argv);
    QFont font;
    font.setPixelSize(14);
    app.setFont(font);
    QQmlEngine engine;
    int failed = 0;
    for (const Page &page : pages) {
        QQmlComponent component(&engine);
        component.setData(QByteArray("import QtQuick\nimport QtQuick.Window\nimport QtQuick.Templates\n"
                                     "Window { width: 400; height: 300; visible: true\n")
                              + page.qml + "\n}",
                          QUrl());
        const std::unique_ptr<QObject> made(component.create());
        auto *window = qobject_cast<QQuickWindow *>(made.get());
        if (!window) {
            std::printf("FAIL %s: %s\n", page.name, qPrintable(component.errorString()));
            ++failed;
            continue;
        }
        for (int turn = 0; turn < 20; ++turn)
            QCoreApplication::processEvents(QEventLoop::AllEvents, 5);
        MisfitLook look(window);
        while (!look.goOn(1)) { }
        QStringList told;
        if (const QList<Misfit> *found = look.found())
            for (const Misfit &one : *found)
                told.append(one.kind + QStringLiteral(": ") + one.words);
        else
            told.append(QStringLiteral("something went away"));
        QStringList expected = page.told;
        for (QString &one : expected)
            one = one.left(one.indexOf(QLatin1Char(' ')) + 81);
        told.sort();
        expected.sort();
        const bool same = told == expected;
        failed += same ? 0 : 1;
        std::printf("%s %s\n", same ? "ok  " : "FAIL", page.name);
        if (!same)
            std::printf("     told:     %s\n     expected: %s\n", qPrintable(told.join(QStringLiteral(" | "))),
                        qPrintable(expected.join(QStringLiteral(" | "))));
    }
    std::printf("%lld pages, %d failed\n", static_cast<long long>(pages.size()), failed);
    return failed ? 1 : 0;
}
