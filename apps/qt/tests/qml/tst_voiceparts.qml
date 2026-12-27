import QtQuick
import QtTest

// `VoiceParts`: a recording's parts reach the server in order, also when the connection goes away between them.
Item {
    QtObject {
        id: server
        property string state: "connected"
        property var asked: []
        property var removed: []
        signal portAnswered(string tag, bool failed, string answer)
        function keptAnswer() { return "" }
        function voiceFileBase64(url) { return url === "long" ? "A".repeat(699052) + "AAA=" : "AAAA" }
        function removeVoiceFile(url) { removed = removed.concat([url]) }
        function portCall(tag, port, method, args) {
            const one = JSON.parse(args)
            asked = asked.concat([{ tag: tag, what: method + " " + (method === "finish" ? one.pieceCount : one.index + "@" + one.offset + "/" + one.size) }])
        }
        function answer(failed) { portAnswered(asked[asked.length - 1].tag, failed, failed ? "gone" : "{}") }
        function said() { return asked.map((each) => each.what) }
    }
    VoiceParts { id: parts; session: server }
    SignalSpy { id: sent; target: parts; signalName: "sent" }

    TestCase {
        name: "VoiceParts"

        function test_partsGoInOrderAndAgainAfterAFailure() {
            parts.add("r", 1, 0, "long")
            parts.add("r", 1, 1, "short")
            parts.finish("r", 2)
            compare(parts.waiting("r"), 2)
            compare(server.said(), ["putPiece 0@0/524291"])
            server.answer(false)
            compare(server.said()[1], "putPiece 0@524286/524291")
            server.answer(true)
            compare(server.removed, [])
            compare(parts.waiting(""), 2)
            server.state = "connecting"
            compare(server.asked.length, 2)
            server.state = "connected"
            compare(server.said()[2], "putPiece 0@0/524291")
            server.answer(false)
            server.answer(false)
            compare(server.removed, ["long"])
            compare(server.said()[4], "putPiece 1@0/3")
            server.answer(false)
            compare(sent.count, 2)
            compare(server.said()[5], "finish 2")
            server.answer(false)
            compare(parts.jobs, [])
            compare(server.removed, ["long", "short"])
        }
    }
}
