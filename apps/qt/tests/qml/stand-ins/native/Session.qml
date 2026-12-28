import QtQuick

// A session of a log's own (`startLog`), which here reads what the test gives it.
QtObject {
    property string agentLog: ""
    property string chatProblem: ""
    /** What was asked of it, for the test to see. */
    property var asked: []
    function startLog(server) { asked = asked.concat(["log of " + server]) }
    function followAgent(file, running) { asked = asked.concat([file + (running ? " running" : "")]) }
    function readBrief() { asked = asked.concat(["brief"]) }
}
