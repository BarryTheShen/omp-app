import QtQuick
import QtWebEngine

// An HTML file as its page (the web's `HtmlPreview.tsx`), in Qt's web view: made as it shows, gone when it is put away, and
// nothing of it is kept. The file is in a frame without an origin inside a page of the app's own: its programs and the
// network work, and nothing of the app, of this computer or of another page is in its reach. Its relative links lead
// nowhere (`previewDocument.ts`): Share as a page shows it with its files. A link that is pressed opens in the person's
// browser, and the page stays.
Item {
    id: view
    objectName: "html-page"
    required property string name
    /** The file's text, as it is edited. */
    required property string source
    onSourceChanged: if (web.begun) web.draw()
    /** When the reader last pressed in the page; 0 once that press has opened something. */
    property double pressedAt: 0

    /** Only what the reader presses opens: a program of the page's can press its links too. */
    function openOutside(url) {
        const pressed = Date.now() - pressedAt < 2000
        pressedAt = 0
        if (pressed && /^(?:https?|mailto):/i.test(url.toString())) Qt.openUrlExternally(url)
    }

    /** The page around it: from the network, and from the file itself; no `file:` and none of the app's own (`qrc:`). */
    readonly property string around: "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" "
        + "content=\"default-src * data: blob: 'unsafe-inline' 'unsafe-eval'\"><meta name=\"referrer\" content=\"no-referrer\">"
        + "<style>html,body{margin:0;height:100%;background:#fff}iframe{display:block;width:100%;height:100%;border:0}</style>"
        + "<iframe sandbox=\"allow-scripts\"></iframe>"
    /** `previewDocument`: a page's relative links lead nowhere, a doctype stays first. */
    function framed(html) {
        const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? ""
        return doctype + '<base href="about:srcdoc">' + html.slice(doctype.length)
    }

    WebEngineView {
        id: web
        anchors.fill: parent
        backgroundColor: "white"
        profile: WebEngineProfile { offTheRecord: true }
        settings.focusOnNavigationEnabled: false
        settings.javascriptCanOpenWindows: false
        settings.javascriptCanAccessClipboard: false
        settings.localContentCanAccessRemoteUrls: false
        settings.localContentCanAccessFileUrls: false
        settings.playbackRequiresUserGesture: true
        Accessible.name: view.name
        /** The page around the file is there. */
        property bool begun: false
        // Not in the page around it: that is an address to the engine, which takes 2 MB of one and no more.
        function draw() {
            runJavaScript("document.querySelector('iframe').srcdoc = " + JSON.stringify(view.framed(view.source)))
        }
        onLoadingChanged: (loading) => {
            if (begun || loading.status !== WebEngineView.LoadSucceededStatus) return
            begun = true
            draw()
        }
        onNavigationRequested: (request) => {
            const url = request.url.toString()
            if (request.isMainFrame) {
                if (begun || !/^(?:data|about):/i.test(url)) request.reject()
            } else if (request.navigationType === WebEngineNavigationRequest.LinkClickedNavigation) {
                request.reject()
                view.openOutside(request.url)
            } else if (!/^(?:https?|data|blob|about):/i.test(url)) request.reject()
        }
        onNewWindowRequested: (request) => view.openOutside(request.requestedUrl)
        // What a page says to its console is its own: it went into the app's log, among the app's own errors.
        onJavaScriptConsoleMessage: {}
        // The engine's own menu goes back, reloads and saves: nothing for a page that is only looked at.
        onContextMenuRequested: (request) => {
            request.accepted = true
            if (request.selectedText !== "") menu.popup()
        }
        Component.onCompleted: loadHtml(view.around)
    }
    AppMenu {
        id: menu
        AppMenuItem {
            text: "Copy"
            onTriggered: web.triggerWebAction(WebEngineView.Copy)
        }
    }

    // A press in the page is the page's; the window only takes note of it.
    Item {
        anchors.fill: parent
        z: 1
        PointHandler {
            acceptedButtons: Qt.LeftButton | Qt.MiddleButton
            onActiveChanged: if (active) view.pressedAt = Date.now()
        }
    }
}
