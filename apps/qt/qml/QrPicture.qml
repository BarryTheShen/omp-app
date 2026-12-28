import QtQuick

// A QR code of `link`, black on white in both looks, as scanners read best, with the light border that they need. Its name
// never holds the link: the app's log names what is clicked.
Rectangle {
    id: qr
    property string link: ""
    property int size: 160
    readonly property var rows: link === "" ? [] : JSON.parse(session.qrRows(link))
    implicitWidth: size
    implicitHeight: size
    color: "#ffffff"
    Accessible.role: Accessible.Graphic
    onRowsChanged: modules.requestPaint()
    Canvas {
        id: modules
        anchors.fill: parent
        onPaint: {
            const context = getContext("2d")
            context.reset()
            context.fillStyle = "#000000"
            const count = qr.rows.length
            const cell = Math.max(1, Math.floor((qr.size - 8) / (count + 4)))
            const from = Math.floor((qr.size - cell * count) / 2)
            for (let row = 0; row < count; row += 1)
                for (let column = 0; column < count; column += 1)
                    if (qr.rows[row][column] === "1") context.fillRect(from + column * cell, from + row * cell, cell, cell)
        }
    }
}
