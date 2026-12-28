import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "appwords.mjs" as Words
import "pairing.mjs" as P

// Pairs a new device with a code to scan, or for one without a camera a code to type, as the web's `ShowCode.tsx`. Only one
// of them is on the screen: whoever enters a typed code is in at once, so a picture of the code to scan shows none.
ColumnLayout {
    id: show
    required property PortCalls calls
    property bool open: false
    /** The code to type, in the other's place; null while that one shows. */
    property var typed: null
    property string problem: ""
    readonly property var code: toScan.now
    readonly property var said: P.codeSays(code)

    function newCode() {
        problem = ""
        calls.call("A0.devices", "newCode", {}, (made) => { if (show.open) show.typed = made },
                   (words) => { if (show.open) show.problem = words })
    }
    onOpenChanged: {
        typed = null
        problem = ""
    }
    ShownCode { id: toScan; calls: show.calls; on: show.open && show.typed === null }

    visible: open
    // The page's whole width, which `columns` below goes by: a layout is no wider by itself than its parts may be.
    Layout.maximumWidth: Number.POSITIVE_INFINITY
    spacing: 16
    ColumnLayout {
        visible: show.typed === null
        Layout.fillWidth: true
        spacing: 12
        Accessible.role: Accessible.Grouping
        Accessible.name: "Code to scan"
        Label {
            visible: show.said !== null
            Layout.fillWidth: true
            text: show.said === null ? "" : show.said.words
            color: show.code.state === "failed" ? Theme.bad : show.code.state === "making" ? Theme.t3
                 : show.code.state === "allowed" || show.code.state === "twice" ? Theme.t1 : Theme.t2
            font.pixelSize: Theme.body
            font.weight: show.code.state === "twice" ? Font.Medium : Font.Normal
            wrapMode: Text.Wrap
            Accessible.role: show.code.state === "failed" || show.code.state === "twice" ? Accessible.AlertMessage : Accessible.StaticText
            WaitProbe { name: "settings: a code to scan"; screen: "settings"; waiting: show.open && show.code.state === "making" }
        }
        AppButton {
            visible: text !== ""
            size: "sm"
            variant: "outline"
            text: show.said === null ? "" : show.said.next
            onClicked: toScan.another()
        }
        GridLayout {
            visible: show.code.state === "shown"
            Layout.fillWidth: true
            // `flex-wrap`, the words at least 224 px wide.
            columns: show.width < picture.size + columnSpacing + 224 * Theme.rem ? 1 : 2
            columnSpacing: 20
            rowSpacing: 20
            QrPicture {
                id: picture
                // The web's 192, and 8 more: a usual address's code is drawn with whole pixels, 5 to a square, as large as there.
                size: Math.round(200 * Theme.rem)
                radius: Theme.radius(6)
                link: show.code.state === "shown" ? show.code.link : ""
                Accessible.name: "QR code for the new device to scan"
            }
            ColumnLayout {
                Layout.fillWidth: true
                Layout.maximumWidth: 320 * Theme.rem
                spacing: 6
                Label {
                    Layout.fillWidth: true
                    textFormat: Text.StyledText
                    text: "In Lantern Bay on the new device, press <b>Scan a code</b> and point it at this one. For its browser, use the device's camera."
                    color: Theme.t2
                    font.pixelSize: Theme.body
                    wrapMode: Text.Wrap
                }
                Label {
                    Layout.fillWidth: true
                    text: "You allow the device here once it scanned the code. It changes every two minutes and works for one device."
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    wrapMode: Text.Wrap
                }
            }
        }
        // A device scanned it: who it says it is and its digits, in the code's place.
        ColumnLayout {
            visible: show.code.state === "asks"
            Layout.fillWidth: true
            Layout.maximumWidth: 448 * Theme.rem
            spacing: 12
            Label {
                Layout.fillWidth: true
                textFormat: Text.StyledText
                text: show.code.state === "asks" ? P.scannedWords(show.code) : ""
                color: Theme.t2
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            PairDigits { Layout.fillWidth: true; code: show.code.state === "asks" ? show.code.number : "" }
            RowLayout {
                Layout.alignment: Qt.AlignRight
                spacing: 8
                AppButton { variant: "outline"; text: "Deny"; onClicked: toScan.answer(false) }
                AppButton { text: "Allow"; onClicked: toScan.answer(true) }
            }
        }
    }
    AppButton {
        visible: show.typed === null
        size: "sm"
        variant: "link"
        text: "Type a code instead"
        onClicked: show.newCode()
    }
    ColumnLayout {
        visible: show.typed !== null
        Layout.fillWidth: true
        spacing: 6
        Accessible.role: Accessible.Grouping
        Accessible.name: "One-time code"
        Label {
            text: show.typed === null ? "" : Words.formatPairingCode(show.typed.code)
            color: Theme.t1
            font.family: Theme.mono
            font.pixelSize: Math.round(24 * Theme.rem)
            font.letterSpacing: 2
        }
        Label {
            Layout.fillWidth: true
            text: show.typed === null ? "" : "On the new device, open " + show.typed.address + " and enter this code."
            color: Theme.t2
            font.pixelSize: Theme.body
            wrapMode: Text.Wrap
        }
        Label {
            Layout.fillWidth: true
            text: "Whoever enters it is paired at once. It works once, for 10 minutes."
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
    }
    RowLayout {
        visible: show.typed !== null
        spacing: 16
        AppButton { size: "sm"; variant: "link"; text: "New code"; onClicked: show.newCode() }
        AppButton { size: "sm"; variant: "link"; text: "Scan a code instead"; onClicked: { show.problem = ""; show.typed = null } }
    }
    Label {
        visible: text !== ""
        Layout.fillWidth: true
        text: show.problem
        color: Theme.bad
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }
}
