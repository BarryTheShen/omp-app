#!/usr/bin/env bash
# Runs the QML tests here (`tst_*.qml`) with Qt's qmltestrunner, without a screen: tests/qml/run.sh [runner]
#   QML_TESTS="PopSurface::test_a SmoothScroll::test_b"  only those
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
runner=${1:-$(command -v qmltestrunner || echo /usr/lib/qt6/bin/qmltestrunner)}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# The parts under test, beside stand-ins for what needs the app itself (`stand-ins/`: its Theme's colours, its Markdown, its icons).
parts="SteadyList SteadyRow SmoothScroll AppScrollBar Motion KeyedRows AskCard AppButton AppSelect PopSurface PressStop CheckMark RadioMark ChoiceWords VoiceParts PortCalls AppSwitch Scrim Palette AppField FieldFace AppToggle ThreadRow SettingRow AppCheck Recording AppLine FoldLine SignedOutRow SignBack SignInPage TableControl OpenFolder AppDialog DialogTitle TextPicture AppTip TipWords TipFace PortsPanel PanelButton KeyedRepeater Bench ThreadChats FactButton AccessPanel PagesRow SideScroll AppMenu AppMenuItem AppMenuTitle AppMenuLine QuestionMark DashboardWaiting WaitingQuestions GoesAhead Later Round RoundDialog RoundQuestion RoundChoice RoundStop RoundEnd Confetti ThreadAsk AnsweredCard KeptBox PickRow AppArea AppAlert DevicesSection ShowCode ShownCode QrPicture PairDigits AskedFrom PairingPrompt PdfPage SheetRow NotShown AppSlider MediaPage TablePage NotebookPage ArchivePage JsonPage EntryQuotes NamedField MessageToAll YourYesSection WordsNotice Problem Label PageShare FileViewer SentFiles ChatListRow AgentListRow AgentMark HelpersArrow HelperListRow ListHold ChatHelpers HelperView HelperBox BoxSend"
cp "$here"/tst_*.qml "$here"/stand-ins/*.qml "$here"/../../qml/{scroll,keyed,asks,palette,threads,roundlink,attach,sent,settings,tables,folder,voice,signin,ports,pressed,access,mdblocks,links,proposal,appwords,pairing,pdfpages,segments,tools,merge,filetree,toall,chatlist,agents,helperlist,details,keys,usage,omp}.mjs "$work/"
cp -r "$here/../../qml/vendor" "$here/pdfs" "$here/media" "$work/"
# What the app's own code gives its parts (`cpp/`), under its module's name.
native="$work/native/app/omp/desktop"
mkdir -p "$native"
cp "$here"/stand-ins/native/*.qml "$native/"
printf 'module app.omp.desktop\nsingleton Pace 1.0 Pace.qml\nSession 1.0 Session.qml\n' > "$native/qmldir"
printf 'singleton Theme 1.0 Theme.qml\nsingleton Boxes 1.0 Boxes.qml\nVoiceRecorder 1.0 VoiceRecorder.qml\nMarkdownText 1.0 MarkdownText.qml\nIcon 1.0 Icon.qml\nKindMenu 1.0 KindMenu.qml\nWaitProbe 1.0 WaitProbe.qml\nPlanProposal 1.0 PlanProposal.qml\nThreadView 1.0 ThreadView.qml\nChatView 1.0 ChatView.qml\n' > "$work/qmldir"
for part in $parts; do
  cp "$here/../../qml/$part.qml" "$work/"
  if [ "$part" = Motion ] || [ "$part" = Recording ] || [ "$part" = Later ]; then printf 'singleton '; fi >> "$work/qmldir"
  echo "$part 1.0 $part.qml" >> "$work/qmldir"
done
# The app's own MarkdownText and Theme, in a folder by themselves (`long/`), over blocks that only count.
long="$work/long"
mkdir -p "$long"
cp "$here"/long/*.qml "$here"/../../qml/{MarkdownText,MdPart,SteadyRepeater,Theme,ThemeData}.qml "$here"/../../qml/{links,mdblocks,proposal,look}.mjs "$long/"
cp -r "$here/../../qml/vendor" "$long/"
printf 'singleton Theme 1.0 Theme.qml\nsingleton ThemeData 1.0 ThemeData.qml\n' > "$long/qmldir"
# The garbage collector runs whole, not in steps, as in the app (`src/main.rs`).
# shellcheck disable=SC2086 # several names
QV4_GC_TIMELIMIT=0 QT_QPA_PLATFORM=${QT_QPA_PLATFORM:-offscreen} "$runner" -import "$work/native" -input "$work" ${QML_TESTS:-}
