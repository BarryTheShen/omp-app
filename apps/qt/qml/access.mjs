// Agent access in the web panel's words and rules (apps/ui/src/panels/access/: AccessPanel.tsx, ThisComputer.tsx,
// DirectGrants.tsx, time.ts), held to them by tools/access.test.ts. Times are written as en-US writes them ("2:47 AM").

/** The lengths offered, in minutes: one click each, the system asking the password. */
export const ON_FOR = [30, 60, 120, 240, 480]
export const EXTEND_BY = [15, 30, 60]
export const SUDO_FOR = [5, 15, 30]
/** The most of a session's terminal text kept on screen, and of the recent activity. */
export const TEXT_KEPT = 60000
export const FEED_KEPT = 200

/** Characters that reorder the text around them (bidirectional overrides and isolates): shown, they could hide a part. */
const REORDERING = /[\u202A-\u202E\u2066-\u2069]/g
export function unreordered(text) {
    return text.replace(REORDERING, "")
}

const ESC = String.fromCharCode(27)
const BEL = String.fromCharCode(7)
const ESCAPES = new RegExp(ESC + "\\[[0-?]*[ -/]*[@-~]|" + ESC + "\\][^" + BEL + ESC + "]*(" + BEL + "|" + ESC + "\\\\)|" + ESC + "[@-_]", "g")
const CONTROLS = new RegExp("[" + String.fromCharCode(0) + "-" + String.fromCharCode(8) + String.fromCharCode(11) + "-"
                            + String.fromCharCode(31) + String.fromCharCode(127) + "]", "g")

/** A terminal's text as plain text: escape sequences, reordering and other control characters out, line breaks kept. */
export function plainTerminalText(text) {
    return text.replace(ESCAPES, "").replace(/\r\n?/g, "\n").replace(CONTROLS, "").replace(REORDERING, "")
}

const two = (number) => (number < 10 ? "0" : "") + number

/** "2:47 AM". */
export function clock(at) {
    const date = new Date(at)
    const hours = date.getHours()
    return (hours % 12 === 0 ? 12 : hours % 12) + ":" + two(date.getMinutes()) + (hours < 12 ? " AM" : " PM")
}

/** "2:47:05 AM", as a time with its seconds. */
export function clockSeconds(at) {
    const date = new Date(at)
    const hours = date.getHours()
    return (hours % 12 === 0 ? 12 : hours % 12) + ":" + two(date.getMinutes()) + ":" + two(date.getSeconds())
        + (hours < 12 ? " AM" : " PM")
}

/** "12/3/2026, 2:47:05 AM", as a day and a time. */
export function dayAndTime(at) {
    const date = new Date(at)
    return (date.getMonth() + 1) + "/" + date.getDate() + "/" + date.getFullYear() + ", " + clockSeconds(at)
}

/** A length in minutes as "15 min", "1 h" or "1 h 30 min". */
export function lengthText(minutes) {
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    return hours === 0 ? rest + " min" : rest === 0 ? hours + " h" : hours + " h " + rest + " min"
}

/** "1 h 45 min left · until 2:47 AM". */
export function timeLeft(until, now) {
    const end = Date.parse(until)
    const minutes = Math.max(0, Math.ceil((end - now) / 60000))
    return lengthText(minutes) + " left · until " + clock(end)
}

function onText(state, now) {
    const sudo = state.sudoUntil === null ? "" : " · sudo until " + clock(state.sudoUntil)
    return "On · " + timeLeft(state.until, now) + " · " + state.sessions + " session" + (state.sessions === 1 ? "" : "s") + sudo
}

/** This computer's switch, as its section says it. */
export function stateText(state, now) {
    return state.on ? onText(state, now) : "Off"
}

/** A computer of the server's list, as its row says it. */
export function machineStateText(machine, now) {
    if (machine.state.on) return onText(machine.state, now)
    if (machine.reviewPending) return "Off · review required on the computer"
    return machine.lastSeenAt === null ? "Off · never connected" : "Off · last connected " + dayAndTime(machine.lastSeenAt)
}

/** One row per run: a record sent when a command starts and again when it ends; the finished one is kept. */
export function oneRowPerRun(activity) {
    const rows = new Map()
    for (const each of activity) {
        const key = each.record.machineId + "-" + each.record.seq
        const kept = rows.get(key)
        if (kept === undefined || (kept.record.endedAt === null && each.record.endedAt !== null)) rows.set(key, each)
    }
    return Array.from(rows.values())
}

/** The recent activity with one more record: a finished record replaces its start; newest first, at most FEED_KEPT. */
export function feedWith(feed, activity) {
    const rest = feed.filter((each) => !(each.record.machineId === activity.record.machineId
                                         && each.record.seq === activity.record.seq))
    return [activity].concat(rest).slice(0, FEED_KEPT)
}

/** How a run ended: running, its session cut off, or its exit code, with how long it took. */
export function endedText(record) {
    if (record.endedAt === null) return "running"
    const seconds = Math.max(0, Math.round((Date.parse(record.endedAt) - Date.parse(record.startedAt)) / 1000))
    return record.exitCode === null ? "ended with its session · " + seconds + " s" : "exit code " + record.exitCode + " · " + seconds + " s"
}

/** The line under a run's command: where, when, how it ended, sudo, and its chat (`chat` undefined when unknown). */
export function activityMeta(activity, alias, chat) {
    const record = activity.record
    const from = activity.threadId === null ? " · not from a chat" : chat === undefined ? "" : " · “" + chat + "”"
    return (alias === undefined ? "Unknown computer" : alias) + " · " + clockSeconds(record.startedAt) + " · " + endedText(record)
        + (record.sudo ? " · sudo allowed" : "") + from
}

/** A server's address as a host, for a line of text. */
export function hostOf(server) {
    const found = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/?#@]*@)?([^/?#]*)/.exec(server)
    return found === null || found[2] === "" ? server : found[2].toLowerCase().replace(/:(80|443)$/, (port) =>
        (server.toLowerCase().startsWith("https:") && port === ":443") || (server.toLowerCase().startsWith("http:") && port === ":80") ? "" : port)
}

/**
 * The agent sessions with one more of the agent's events (`wrapper`: a command started, its output as text, its end):
 * `told` maps each session's stream to `{stream, chat?, commands: [{text, exit}], text}`; a new map is returned.
 */
export function sessionsWith(told, event) {
    if (event.type !== "wrapper") return told
    const each = event.event
    const chat = typeof event.chat === "string" ? event.chat : undefined
    const was = told[each.stream] || { stream: each.stream, chat: chat, commands: [], text: "" }
    let commands = was.commands
    let text = was.text
    if (each.type === "start") {
        const at = each.startedAt === undefined ? "" : "  (" + clock(each.startedAt) + ")"
        commands = commands.concat([{ text: unreordered(each.command || "") + at, exit: null }])
    } else if (each.type === "output" && typeof each.text === "string") {
        text = (text + plainTerminalText(each.text)).slice(-TEXT_KEPT)
    } else if (each.type === "end" && commands.length > 0) {
        const last = commands[commands.length - 1]
        const exit = each.exitCode === undefined || each.exitCode === null ? "?" : String(each.exitCode)
        commands = commands.slice(0, -1).concat([{ text: last.text, exit: exit }])
    }
    const next = Object.assign({}, told)
    next[each.stream] = { stream: was.stream, chat: was.chat, commands: commands, text: text }
    return next
}

/** The sessions, newest first. */
export function sessionsList(told) {
    return Object.keys(told).map((key) => told[key]).sort((a, b) => b.stream - a.stream)
}

/** A session's heading. */
export function sessionTitle(session) {
    return session.chat === undefined ? "Session " + session.stream : "“" + unreordered(session.chat) + "”, session " + session.stream
}

/**
 * The chats offered to give access: the one open beside the panel first ("This chat: …"), then the recent ones, none
 * twice, none with access already. `recent` holds `{threadId, name}`; `allowed` the ids with access.
 */
export function chatChoices(current, recent, allowed) {
    const here = current === null ? undefined : recent.find((each) => each.threadId === current)
    const first = current === null ? [] : [{
        threadId: current,
        name: here === undefined ? "This chat" : here.name,
        label: "This chat: " + (here === undefined ? "the open chat" : here.name),
    }]
    const rest = recent.filter((each) => each.threadId !== current)
        .map((each) => ({ threadId: each.threadId, name: each.name, label: each.name }))
    return first.concat(rest).filter((each) => allowed.indexOf(each.threadId) < 0)
}

/** The first line of what setup or remove did. */
export function doneLead(done) {
    if (!done.ok) return "The operation did not complete:"
    return done.problems.length > 0 ? done.title + " Resolve the following before turning access on:"
                                    : done.title + " Changes made to this computer:"
}

/** A folder request's first sentence: who asks, to do what, with which folder. */
export function folderAskText(ask) {
    const who = ask.chat === undefined ? "An agent"
        : "The chat “" + unreordered(ask.chat) + "”" + (typeof ask.server === "string" && ask.server !== "" ? " on " + ask.server : "")
    return who + " asks to " + (ask.write ? "read and change" : "read") + " the files in " + unreordered(ask.path) + "."
}

/** A shared folder's line under its path. */
export function sharedText(folder) {
    const how = folder.write ? "Read and change" : "Read only"
    if (folder.chat === null) return how + ", shared by you"
    if (typeof folder.chat !== "string") return how
    return how + ", asked for by “" + unreordered(folder.chat) + "”"
        + (typeof folder.server === "string" && folder.server !== "" ? " on " + folder.server : "")
}

/**
 * Where this computer stands with the window's server: `linkedHere` (its alias, and the server lists it), `elsewhere`
 * (the server it is linked to instead), `forgotten` (linked here, but the server no longer lists it), and `controls`.
 */
export function standing(here, listed) {
    const alias = here !== null && here.here === true && here.linked !== null ? here.linked.alias : null
    const linkedHere = alias !== null && listed.indexOf(alias) >= 0
    const elsewhere = here !== null && here.setUp === true && here.linked !== null && !here.here ? here.linked.server : null
    return { alias: alias, linkedHere: linkedHere, elsewhere: elsewhere, forgotten: alias !== null && !linkedHere,
             controls: linkedHere || elsewhere !== null }
}
