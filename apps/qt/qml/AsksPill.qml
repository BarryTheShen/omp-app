import QtQuick
import QtQuick.Controls
import app.omp.desktop
import "threads.mjs" as T

// How many questions wait on the person, over a chat's message box and at the top of the dashboard; a press asks them one
// at a time (the web's `AsksPill` in `AnswerQuestions.tsx`). None, no pill.
BoxPill {
    id: pill
    required property int count
    objectName: "asks-pill"
    visible: count > 0
    warns: true
    shape: "message-circle-question-mark"
    text: T.answerWords(count) ?? ""
    Accessible.name: text + " for you"
    ToolTip.visible: hovered
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: "Answer them one at a time"
    HoverHandler { cursorShape: Qt.PointingHandCursor }
}
