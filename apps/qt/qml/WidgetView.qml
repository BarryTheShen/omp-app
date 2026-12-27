import QtQuick
import QtWebEngine
import "widget.mjs" as W

// A reply's ` ```widget ` (`FigureBlock.qml`), run as in the web app (`apps/ui/src/visuals/Widget.tsx`): its page in Qt's
// web view, the only one in this app, made only when a widget shows. The page gets what the web's frame gives it: a
// policy with no network, the app's colours as `--omp-*`, the base stylesheet and the kit (`widget.mjs`, made from the
// web's), and the libraries its fence asks for (`libs="three"`, from the app's resources); then the widget's own
// document. It sits on the chat's background with no box, starts once its reply has finished, and takes its page's
// height within 120–800 px.
Item {
    id: view
    /** The widget's document (the fence's body). */
    required property string source
    /** The fence's `libs="…"`. */
    property var libs: []
    /** A notebook's output (`NotebookPage.qml`): drawn, and none of its programs run (the web's `FRAME_HEAD`). */
    property bool still: false
    readonly property string stillStyle: ":where(body){font-size:13px}\n:where(table){border-collapse:collapse;border:0}\n"
        + ":where(th,td){padding:4px 10px;border:0;border-bottom:1px solid var(--omp-border);text-align:right}"
    /** The reply is still streaming: the widget waits, its room held. */
    property bool streaming: false
    /** The room held before the page says its height. */
    property real reserved: 200
    property real pageHeight: 0
    implicitHeight: pageHeight > 0 ? Math.min(800, Math.max(120, Math.ceil(pageHeight))) : reserved
    /** When the reader last pressed in the widget; 0 once that press has opened something. */
    property double pressedAt: 0

    /** Opens what the widget asks for in the person's browser: a web page, and only as they press in it. */
    function openOutside(url) {
        const pressed = Date.now() - pressedAt < 2000
        pressedAt = 0
        if (pressed && /^https?:\/\//i.test(url.toString())) Qt.openUrlExternally(url)
    }

    /** The page's policy: the web's (`Widget.tsx` `POLICY`), and scripts from the app's own resources (the libraries). */
    readonly property string policy: "default-src 'none'; script-src " + (still ? "'none'" : "'unsafe-inline' qrc:")
        + "; style-src 'unsafe-inline'; "
        + "img-src data: blob:; media-src data: blob:; font-src data:"

    /** The app's colours as the page's variables (`widgetLook.ts` `themeVars`). */
    function themeVars() {
        // Not `toString`: that puts what shines through first (`#aarrggbb`), and CSS reads it last.
        const colour = (value) => "rgba(" + [value.r, value.g, value.b].map((part) => Math.round(part * 255)).join(",") + "," + value.a + ")"
        return ":root{color-scheme:" + (Theme.dark ? "dark" : "light")
            + ";--omp-fg:" + colour(Theme.t1) + ";--omp-muted:" + colour(Theme.t2)
            + ";--omp-accent:" + colour(Theme.accentInk) + ";--omp-border:" + colour(Theme.l2)
            + ";--omp-raised:" + colour(Theme.card) + ";--omp-bg:" + colour(Theme.codeBg) + "}"
    }
    function page() {
        const libs = (view.libs || []).filter((name) => W.LIBS.indexOf(name) !== -1)
        const missing = (view.libs || []).filter((name) => W.LIBS.indexOf(name) === -1)
        return "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\""
            + view.policy + "\"><style id=\"omp-vars\">" + themeVars() + "</style><style>" + W.BASE + "\n" + W.KIT_STYLE
            + "</style>" + (view.still ? "<style>" + stillStyle + "</style>" : W.KIT)
            + libs.map((name) => "<script src=\"widgetlibs/" + name + ".js\"></script>").join("")
            + (missing.length === 0 ? "" : "<p style=\"color:var(--omp-muted);font-size:12px\">This app has no "
               + missing.join(", ") + " for widgets (it has " + W.LIBS.join(", ") + ").</p>")
            + view.source
    }

    Loader {
        id: frame
        anchors.fill: parent
        active: !view.streaming && view.source !== ""
        sourceComponent: WebEngineView {
            backgroundColor: "transparent"
            settings.javascriptCanOpenWindows: false
            settings.localContentCanAccessRemoteUrls: false
            settings.localContentCanAccessFileUrls: false
            settings.javascriptEnabled: !view.still
            settings.webGLEnabled: !view.still
            onContentsSizeChanged: view.pageHeight = contentsSize.height
            /** Its own page has begun. */
            property bool begun: false
            // Its own page, once. Wherever it would go from there, by a link, a script or a refresh, is refused: a page of
            // someone else's would stand in the chat, with no policy, and its address tell what the widget held. A link
            // the reader presses opens in their browser.
            onNavigationRequested: (request) => {
                const url = request.url.toString()
                if (!request.isMainFrame) {
                    if (!/^about:/i.test(url)) request.reject()
                    return
                }
                if (!begun && /^(?:data|qrc):/i.test(url)) {
                    begun = true
                    return
                }
                request.reject()
                if (request.navigationType === WebEngineNavigationRequest.LinkClickedNavigation) view.openOutside(request.url)
            }
            onNewWindowRequested: (request) => view.openOutside(request.requestedUrl)
            // The base is the app's QML folder, so `widgetlibs/<name>.js` loads from its resources and nothing else can.
            Component.onCompleted: loadHtml(view.page(), Qt.resolvedUrl("."))
        }
    }

    // A press in the widget is its page's; the window only takes note of it.
    Item {
        anchors.fill: parent
        z: 1
        PointHandler {
            acceptedButtons: Qt.LeftButton | Qt.MiddleButton
            onActiveChanged: if (active) view.pressedAt = Date.now()
        }
    }

    // A theme change reaches the running widget: its variables are written again.
    Connections {
        target: Theme
        function onDarkChanged() { view.refreshTheme() }
        function onCChanged() { view.refreshTheme() }
    }
    function refreshTheme() {
        if (frame.item === null) return
        if (still) {
            frame.item.begun = false
            frame.item.loadHtml(page(), Qt.resolvedUrl("."))
            return
        }
        frame.item.runJavaScript("(function(c){var s=document.getElementById('omp-vars');if(s)s.textContent=c;"
            + "dispatchEvent(new Event('omp-theme'))})(" + JSON.stringify(themeVars()) + ")")
    }
}
