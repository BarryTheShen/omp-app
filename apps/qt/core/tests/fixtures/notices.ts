/**
 * Writes `notices.json`: omp's other messages and the app's notices as the web app's transcript reads them, made by the
 * web app's own functions (`vendor/collab-web/lib/notices.ts`, `lib/format.ts`, contracts' `splitAppNotice`) on many
 * inputs. The desktop app's Rust (`src/notices.rs`) is held to them by `tests/notices.rs`.
 *
 *   bun apps/qt/core/tests/fixtures/notices.ts
 */
import { splitAppNotice, withAppNotice } from "../../../../../packages/contracts/src/core/app-notice";
import { fmtDuration, fmtTokens } from "../../../../ui/src/vendor/collab-web/lib/format";
import {
  contentText,
  deliveredText,
  describeNotice,
  jobRows,
  noticeFolds,
  noticeStart,
  withoutWrapper,
} from "../../../../ui/src/vendor/collab-web/lib/notices";

const durations = [-1, 0, 0.4, 999.4, 999.5, 1000, 1250, 1349.99, 59_949, 59_950, 60_000, 187_400, 3_599_400, 3_600_000, 3_900_000, 90_061_000, Number.NaN];
const tokens = [-5, 0, 0.6, 842, 999.5, 1000, 1049, 1050, 1250, 99_949, 99_950, 312_400, 999_999, 1_000_000, 4_550_000, 120_000_000];

const thread = withAppNotice(
  "thread",
  'Thread mx7ga1fbsptuv2 "Fix the scroll bar" (no kind yet), opened by the person for this chat\n\nReply in the thread, not in this chat.',
);
const toAll =
  "The user sent this to all agents and chats on Dec 26, 7:04 PM (Asia/Shanghai), and it counts until Dec 28, 7:04 PM. Nobody waits for an answer to it: heed it where it matters to your work, and go on.\n\n  The build server is away until noon.\n\n  Use the *other* one.";
const messages = [
  thread,
  withAppNotice("wake", "Time to check the build <now> & then"),
  withAppNotice("issue-watch", "Issue #12 was opened"),
  "<app-notice source=\"Wake\">\nx\n</app-notice>",
  "<app-notice source=\"wake\">\n   \n</app-notice>",
  "<app-notice source=\"wake\">\nhas <b>tag</b>\n</app-notice>",
  "<app-notice source=\"wake\">\nno close",
  "hello <app-notice source=\"wake\">\nx\n</app-notice>",
  "just words",
  `<app-notice source="${"a".repeat(33)}">\nx\n</app-notice>`,
];

const wrapped = [
  "<irc from=\"a\">\n  hello there  \n</irc>",
  "<IRC>hi</irc>",
  "  <system-notice>\nBackground job done\n</system-notice>  ",
  "<a1-b_c x=1>body</a1-b_c>",
  "<1x>no</1x>",
  "<irc>unclosed",
  "<irc>one</irc> after",
  "plain text  ",
  "<irc>x</ir>",
];

const jobDetails = [
  undefined,
  null,
  "text",
  {},
  { type: "bash", jobId: "j1", status: "completed", durationMs: 4200 },
  { type: "task", jobId: "j2", status: "failed", durationMs: 125_000 },
  { jobs: [{ type: "bash", jobId: "a", status: "cancelled" }, { jobId: "b", durationMs: Number.POSITIVE_INFINITY }, 5, { type: "", jobId: "" }] },
  { jobs: [] },
];

const delivered = [
  "<system-notice>\nBackground job j1 completed\nResume your work.\nThe output was 42.\n</system-notice>",
  "<system-notice>3 background jobs finished\nall good</system-notice>",
  [{ type: "text", text: "<system-notice>\nBackground job x" }, { type: "image", data: "" }, { type: "text", text: "Resume your work\nkept\n</system-notice>" }],
  "No header here\nsecond",
  42,
];

const notices: [string, unknown, string][] = [
  ["app-notice", { source: "thread" }, thread],
  ["app-notice", { source: "job" }, "A job for you, Board keeper, from the user: \"slow_tool 25\"."],
  ["app-notice", { source: "wake" }, "short"],
  ["app-notice", { source: "wake" }, withAppNotice("wake", "Left <here> without a turn")],
  ["app-notice", { source: "broadcast" }, toAll],
  ["app-notice", { source: "broadcast" }, withAppNotice("broadcast", toAll)],
  ["app-notice", { source: "wake" }, toAll],
  ["app-notice", { source: "broadcast" }, `The agent "Scout \\"2\\"" sent this to all chats on Dec 26, 2:30 PM (Asia/Shanghai). Nobody waits.\n\n  One\n\n    two\n  three\n\nThe user's words:\n> yes`],
  ["app-notice", { source: "broadcast" }, "The user sent this to all agents.\n\n  Without its time"],
  ["app-notice", { source: "broadcast" }, "The user sent this to ALL on Dec 26 (UTC).\n\n  x"],
  ["app-notice", { source: "broadcast" }, "The agent Scout sent this to all chats on Dec 26 (UTC).\n\n  x"],
  ["app-notice", { source: "custom-bot" }, "x"],
  ["app-notice", {}, "x"],
  ["irc:incoming", { from: "Builder", message: "  done  " }, "<irc>ignored</irc>"],
  ["irc:incoming", {}, "<irc from=\"x\">\nthe body\n</irc>"],
  ["irc:autoreply", { to: "Main", body: "on it" }, ""],
  ["irc:autoreply", { to: "  " }, "<irc>auto</irc>"],
  ["irc:relay", { from: "A" }, "<irc>relayed</irc>"],
  ["irc:workpool", { pool: "p1", to: "w2", mode: "steer", body: "go" }, ""],
  ["irc:workpool", {}, "<irc>pool text</irc>"],
  ["advisor", { notes: [{ note: "First" }, { note: "" }, "x", { note: "Second" }] }, "<advisor>fallback</advisor>"],
  ["advisor", { notes: [] }, "<advisor>fallback</advisor>"],
  ["launch-completion", { daemons: [{ name: "server", state: "exited", exitCode: 0, startedAt: 1000, exitedAt: 66_000 }, { name: "", exitCode: 3 }, { state: "failed" }, 7] }, ""],
  ["launch-completion", { daemons: [] }, "<launch>it ended</launch>"],
  ["background-tan-dispatch", { jobId: "t9", work: "  look   into the\nflaky test that fails on the build server when the queue is full  " }, "<tan>sent</tan>"],
  ["background-tan-dispatch", { work: "short" }, "x"],
  ["background-tan-dispatch", {}, "x"],
  ["something-new", { a: 1 }, "<new-kind>its text</new-kind>"],
];

const bodies = [
  "",
  "one short line",
  "x".repeat(200),
  "x".repeat(201),
  "first\nsecond",
  "# Heading\n\n- **bold** item\n> quote",
  "  12. numbered `code` _em_ line\nmore",
  "##NoSpace\nnext",
  'Thread mx7a "Fix it": the person wrote:\n\nIt jumps\n\nReply in the thread, not in this chat',
  'Thread mx7a "Fix it" (no kind yet), opened by the person\n\nThread mx7a still has no kind, and its title\n\nReply in the thread',
  'Thread mx7a "Only title"',
  "The __first__ run of `check_all` _failed_ in build_x, é_a, _",
  "Thread  two spaces \"x\"",
  "The person sent an image\nreal words",
  "\n\n   \n",
  "🙂".repeat(101),
];

const output = {
  durations: durations.map((ms) => ({ input: Number.isNaN(ms) ? null : ms, output: fmtDuration(ms) })),
  tokens: tokens.map((n) => ({ input: n, output: fmtTokens(n) })),
  splits: messages.map((message) => ({ input: message, output: splitAppNotice(message) })),
  wrapped: wrapped.map((text) => ({ input: text, output: withoutWrapper(text) })),
  jobs: jobDetails.map((details) => ({ input: details ?? null, output: jobRows(details) })),
  delivered: delivered.map((content) => ({ input: content, output: deliveredText(content), text: contentText(content) })),
  notices: notices.map(([type, details, text]) => {
    const view = describeNotice(type, details, text);
    return { type, details, text, output: view, folds: noticeFolds(view) };
  }),
  starts: bodies.map((body) => ({ input: body, output: noticeStart(body), folds: noticeFolds({ known: true, rows: [], body }) })),
};
await Bun.write(new URL("./notices.json", import.meta.url), `${JSON.stringify(output, null, 1)}\n`);
console.log(`notices.json: ${Object.values(output).reduce((sum, list) => sum + list.length, 0)} cases, from the web app's own code.`);
