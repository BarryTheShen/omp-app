import QtQuick
import QtTest

// The app's own `MarkdownText` (the others here have a stand-in for it): what of a long reply is read again as it comes.
Item {
    MarkdownText { id: reply; width: 600; streaming: true }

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
