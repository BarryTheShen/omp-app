import QtQuick
import QtQuick.Layouts
import app.omp.desktop
import "look.mjs" as Look

// A part of Settings → App that shows and changes the look. Every change goes through `session.changeLook`, which keeps
// it here or writes it to the server.
ColumnLayout {
    readonly property var look: Look.readLook(session.look)
    readonly property string darkId: typeof look.themeDark === "string" && ThemeData.themes[look.themeDark] !== undefined ? look.themeDark : "tern-dark"
    readonly property string lightId: typeof look.themeLight === "string" && ThemeData.themes[look.themeLight] !== undefined ? look.themeLight : "tern-light"
    readonly property string styleId: Look.styleOf(look, Theme.styles)

    function change(patch) {
        session.changeLook(JSON.stringify(Object.assign({}, look, patch)))
    }
    spacing: 0
}
