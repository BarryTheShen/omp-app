import QtQuick
import QtTest

// The app's own `MarkdownText` (the others here have a stand-in for it): what of a long reply is read again as it comes, and
// as the app is drawn in another style or theme.
Item {
    width: 600
    height: 400
    MarkdownText { id: reply; width: 600; streaming: true; fontFamily: Theme.prose; fontSize: Theme.proseSize; leading: Theme.proseLeading }

    TestCase {
        name: "LongText"

        function parts(item, out) {
            for (const child of item.children) {
                if (child.times !== undefined) out.push(child)
                parts(child, out)
            }
            return out
        }
        function part(n, more) {
            return "## Part " + n + "\n\n" + ("Words of part " + n + ", with **bold** ones and `code`. ").repeat(60) + "\n\n" + more
        }

        // Each change of a face, a size, a line height or a colour laid every part out anew: a style gives a text five of them
        // one after another, a theme nine.
        function test_anotherStyleComesToEachPartOnce_data() {
            return [
                { tag: "style", change: () => { Theme.styleWanted = "paper" }, back: () => { Theme.styleWanted = "tern" },
                  of: (face) => [face.family, face.size, face.leading, face.mono], now: ["Source Serif 4", 17.5, 1.68, "JetBrains Mono"] },
                { tag: "theme", change: () => { Theme.themeId = "tern-light" }, back: () => { Theme.themeId = "tern-dark" },
                  of: (face) => [face.link, face.codeFill], now: ["#2448c4", "#ffffff"] },
            ]
        }
        function test_anotherStyleComesToEachPartOnce(data) {
            Theme.lookShown = true
            reply.markdown = ""
            reply.markdown = part(1, "") + part(2, "") + part(3, "")
            tryCompare(Theme, "turning", false)
            const each = parts(reply, [])
            verify(each.length >= 3, each.length + " parts")
            const times = each.map((one) => one.times)
            const before = data.of(each[0].face)
            data.change()
            verify(Theme.turning)
            // None has it before the window's own texts do.
            compare(JSON.stringify(data.of(each[0].face)), JSON.stringify(before))
            tryCompare(Theme, "turning", false)
            compare(Theme.restyles, false)
            for (let at = 0; at < each.length; at++) {
                compare(each[at].times, times[at] + 1, "part " + (at + 1))
                compare(JSON.stringify(data.of(each[at].face)), JSON.stringify(data.now), "part " + (at + 1))
            }
            data.back()
            tryCompare(Theme, "turning", false)
            compare(JSON.stringify(data.of(each[0].face)), JSON.stringify(before))
        }
        function test_thoseInSightComeFirst() {
            reply.markdown = ""
            reply.markdown = part(1, "") + part(2, "") + part(3, "") + part(4, "")
            const each = parts(reply, [])
            each.forEach((one, at) => one.implicitHeight = 300)
            tryVerify(() => reply.height >= 1200 || reply.implicitHeight >= 1200)
            compare(each.map((one) => one.away() > 0).join(), "false,false,true,true")
            verify(each[3].away() > each[2].away())
            reply.visible = false
            verify(each[0].away() > each[3].away() || each[0].away() === 1e9)
            reply.visible = true
        }
        // One that goes while it waits for its turn is not asked for it.
        function test_aTextMayGoWhileItWaits() {
            Theme.lookShown = true
            reply.markdown = ""
            reply.markdown = part(1, "") + part(2, "") + part(3, "")
            Theme.styleWanted = "roomy"
            reply.markdown = "One line."
            tryCompare(Theme, "turning", false)
            compare(parts(reply, []).length, 1)
            compare(parts(reply, [])[0].face.size, 17)
            Theme.styleWanted = "tern"
            tryCompare(Theme, "turning", false)
        }
        function test_onlyTheLastPartIsReadAgainAsATextGrows_data() {
            return [
                { tag: "words", more: "" },
                { tag: "a table with its chart", more: "| name | value |\n|---|---|\n| a | 1 |\n| b | 2 |\n\n" },
                { tag: "a link defined", more: "[one]: https://example.com\n\n" },
            ]
        }
        function test_onlyTheLastPartIsReadAgainAsATextGrows(data) {
            reply.markdown = ""
            reply.markdown = part(1, data.more) + part(2, "") + part(3, "") + "## Part 4\n\nIts words: "
            const before = parts(reply, [])
            verify(before.length >= 3, before.length + " parts")
            const times = before.map((each) => each.times)
            for (let word = 0; word < 40; word++) reply.markdown += "more "
            const after = parts(reply, [])
            compare(after.length, before.length)
            for (let at = 0; at < before.length - 1; at++) compare(after[at].times, times[at], "part " + (at + 1))
            compare(after[before.length - 1].times, times[before.length - 1] + 40)
        }
        // A definition may change what stands anywhere before it: then all of it is read once more.
        function test_aLinkDefinedLaterReachesThePartsBefore() {
            reply.markdown = ""
            reply.markdown = part(1, "See [one].\n\n") + part(2, "") + part(3, "")
            const words = () => JSON.stringify(parts(reply, []).map((each) => each.blocks))
            verify(words().indexOf("example.com") === -1)
            reply.markdown += "\n\n[one]: https://example.com\n"
            verify(words().indexOf("example.com") !== -1)
        }
    }
}
