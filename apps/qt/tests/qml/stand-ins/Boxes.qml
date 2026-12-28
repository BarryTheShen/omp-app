pragma Singleton
import QtQuick

// The kept boxes, with nobody to keep them: what is written in them is there while the test runs. A window's session,
// where a test gives one.
QtObject {
    property var session: null
    property var texts: ({})
    property var places: ({})
    /** What a box that writes to a helper keeps on this computer. */
    property var here: ({})
    signal changed(string key, string before, string next)
    signal cameBack(string from, string text, string problem)
    function text(key) { return texts[key] ?? "" }
    function hold(key, text) { texts = Object.assign({}, texts, { [key]: text }) }
    function keep(key, text) { hold(key, text) }
    function value(key) { return text(key) === "" ? undefined : JSON.parse(text(key)) }
    function keepValue(key, value) { hold(key, value === undefined ? "" : JSON.stringify(value)) }
    function putBefore(key, words) {
        const held = text(key)
        hold(key, [words, held].filter((each) => each !== "").join("\n\n"))
        changed(key, held, text(key))
    }
    function show(key) { places[key] = (places[key] ?? 0) + 1 }
    function leave(key) { places[key] -= 1 }
    function keptHere(key) { return here[key] ?? "" }
    function keepHere(key, text) { here[key] = text }
}
