// The Usage panel's words, as the web app says them: `panels/usage/usage-words.ts` and `panels/usage/UsagePanel.tsx`.
// Qt's engine has no `Intl`: the numbers `Intl` formats there (counts with thousands separators, the compact "545.6K",
// dollars) are made here as en-US does. Held to the web's functions and to `Intl` by `tools/usage.test.ts`.

/** How far a limit's bar is drawn: the used share, held within the track. An unknown share draws nothing. */
export function barPercent(usedPercent) {
    if (!Number.isFinite(usedPercent)) return 0
    return Math.min(100, Math.max(0, usedPercent))
}

/** The colour step of a limit's bar: warning from 75% used, danger from 90%. */
export function limitTone(usedPercent) {
    if (!Number.isFinite(usedPercent)) return "normal"
    if (usedPercent >= 90) return "danger"
    if (usedPercent >= 75) return "warning"
    return "normal"
}

/** The time left until a limit resets, in plain words: "resets in 2 h 5 min", "resets in 1 d 1 h". */
export function resetsInWords(resetsAt, now) {
    if (resetsAt === null || resetsAt === undefined) return "reset time unknown"
    const at = new Date(resetsAt)
    if (Number.isNaN(at.getTime())) return "reset time unknown"
    const minutes = Math.round((at.getTime() - now) / 60000)
    if (minutes <= 0) return "resets now"
    if (minutes < 60) return `resets in ${minutes} min`
    if (minutes < 24 * 60) {
        const rest = minutes % 60
        return `resets in ${Math.floor(minutes / 60)} h${rest > 0 ? ` ${rest} min` : ""}`
    }
    const hours = Math.floor((minutes % (24 * 60)) / 60)
    return `resets in ${Math.floor(minutes / (24 * 60))} d${hours > 0 ? ` ${hours} h` : ""}`
}

/**
 * When a window resets, as a clock time: "resets at 4:30 PM" on the same day, "resets on Tuesday at 4:30 PM" otherwise.
 * `clock` and `weekday` format a time (the window passes its locale's).
 */
export function resetAtWords(resetsAt, now, clock, weekday) {
    if (resetsAt === null || resetsAt === undefined) return "omp did not say when it resets"
    const at = new Date(resetsAt)
    if (Number.isNaN(at.getTime())) return "omp did not say when it resets"
    if (at.toDateString() === new Date(now).toDateString()) return `resets at ${clock(at.getTime())}`
    return `resets on ${weekday(at.getTime())} at ${clock(at.getTime())}`
}

/**
 * A window two or more accounts report, as omp's combined line counts it: their shares added up out of how many
 * accounts, what is left in accounts' worth, and the bar's share of them all. Null for one account, and from a server
 * that sends only the fullest account's share.
 */
export function combinedShare(window) {
    if (window.accounts < 2 || window.usedAccounts === undefined || window.usedAccounts === null) return null
    return {
        percent: (window.usedAccounts / window.accounts) * 100,
        used: `${window.usedAccounts.toFixed(2)} of ${window.accounts} used`,
        left: `${Math.max(0, window.accounts - window.usedAccounts).toFixed(2)}× quota left`,
    }
}

/** A chat's part of a window as words: "under 0.1%", one decimal under 10% ("4.2%"), whole from 10% ("15%"). */
export function partWords(share) {
    if (!Number.isFinite(share) || share <= 0) return "0%"
    if (share < 0.1) return "under 0.1%"
    if (share < 9.95) return `${(Math.round(share * 10) / 10).toString()}%`
    return `${Math.round(share)}%`
}

/** A whole number with en-US thousands separators: "12,345". */
function grouped(whole) {
    const digits = String(Math.abs(whole))
    let out = ""
    for (let i = 0; i < digits.length; i += 1) {
        if (i > 0 && (digits.length - i) % 3 === 0) out += ","
        out += digits[i]
    }
    return (whole < 0 ? "-" : "") + out
}

/** A count as `toLocaleString` writes it in en-US: "12,345", "0.5". */
export function count(value) {
    if (!Number.isFinite(value)) return String(value)
    const rounded = Math.round(value * 1000) / 1000
    const whole = Math.trunc(rounded)
    const fraction = Math.abs(rounded - whole)
    const tail = fraction === 0 ? "" : fraction.toFixed(3).slice(1).replace(/0+$/, "")
    return (rounded < 0 && whole === 0 ? "-" : "") + grouped(whole) + tail
}

/** A big number in brief, as en-US compact notation with one decimal: 999, 1.5K, 545.6K, 14.6M, 2B. */
export function short(value) {
    if (!Number.isFinite(value)) return String(value)
    const units = [["", 1], ["K", 1e3], ["M", 1e6], ["B", 1e9], ["T", 1e12]]
    const size = Math.abs(value)
    let at = 0
    while (at < units.length - 1 && size >= units[at + 1][1]) at += 1
    let tenths = Math.round((size / units[at][1]) * 10)
    // 999.95K rounds up to 1M, as Intl does.
    if (tenths >= 10000 && at < units.length - 1) {
        at += 1
        tenths = Math.round((size / units[at][1]) * 10)
    }
    return `${value < 0 ? "-" : ""}${(tenths / 10).toString()}${units[at][0]}`
}

/** A cost in US dollars as words: "$3.40", "$1,234.50", and "under $0.01" for one too small to show. */
export function spendWords(cost) {
    if (!Number.isFinite(cost) || cost <= 0) return "$0.00"
    if (cost < 0.005) return "under $0.01"
    const cents = Math.round(cost * 100)
    return `$${grouped(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`
}

/** A limit as typed: a whole percent from 1 to 100, or null. */
export function percentOf(text) {
    const value = Number(String(text).trim())
    return Number.isInteger(value) && value >= 1 && value <= 100 ? value : null
}

/** A labelled group of numbers: `{title, rows: [[label, value, exact?]], note}`; a row without a value is left out. */
function numbers(title, rows, note) {
    return { title, rows: rows.filter((row) => row), note: note || "" }
}

/** "The whole chat", from omp's statistics: what it spent, its replies, tool calls, subagents and tokens. */
export function wholeChatNumbers(whole) {
    const title = "The whole chat"
    if (whole === null || whole === undefined) return numbers(title, [], "Counting…")
    if (whole.problem) return numbers(title, [], whole.problem)
    const chat = whole.chat
    if (chat === null || chat === undefined) return numbers(title, [], "omp's statistics hold nothing of this chat yet.")
    const unpriced = chat.unpriced === 0 ? "" : `; ${count(chat.unpriced)} ${chat.unpriced === 1 ? "reply" : "replies"} had no price and are left out`
    return numbers(
        title,
        [
            ["Spent", spendWords(chat.cost), `$${chat.cost.toFixed(4)}`],
            ["omp's replies", count(chat.requests)],
            ["Tool calls", count(chat.toolCalls)],
            chat.subagents > 0 && ["Subagents", count(chat.subagents)],
            ["Tokens", short(chat.tokens), count(chat.tokens)],
        ],
        `With its subagents, as omp's statistics count it${unpriced}.`,
    )
}

/** omp's /session counts for the chat in its context now: what it spent, the messages, and the tokens. */
export function contextNumbers(stats) {
    const premium = Math.round((stats.premiumRequests + Number.EPSILON) * 100) / 100
    return [
        numbers("In its context now", [
            stats.cost > 0 && ["Spent", spendWords(stats.cost), `$${stats.cost.toFixed(4)}`],
            premium > 0 && ["Premium requests", count(premium)],
            ["Your messages", count(stats.userMessages)],
            ["omp's replies", count(stats.assistantMessages)],
            ["Tool calls", count(stats.toolCalls)],
        ]),
        numbers("Tokens in its context now", [
            ["New input", short(stats.tokens.input), count(stats.tokens.input)],
            stats.tokens.cacheRead > 0 && ["Read from the cache", short(stats.tokens.cacheRead), count(stats.tokens.cacheRead)],
            stats.tokens.cacheWrite > 0 && ["Written to the cache", short(stats.tokens.cacheWrite), count(stats.tokens.cacheWrite)],
            ["Output", short(stats.tokens.output), count(stats.tokens.output)],
        ]),
    ]
}

/** One limit window's texts: the bar's percent and tone, the share in words, and the line under it. */
export function limitTexts(window, now) {
    const combined = combinedShare(window)
    const percent = combined !== null ? combined.percent : window.usedPercent
    const known = Number.isFinite(percent)
    const percentText = !known ? "usage unknown" : combined !== null ? combined.used : `${Math.round(percent)}% used`
    const reset = resetsInWords(window.resetsAt, now)
    // A server from before combined lines sends the fullest account's share alone.
    const below = combined !== null ? `${combined.left} · ${reset} for the fullest`
        : window.accounts > 1 ? `${reset} (the fullest of ${window.accounts} accounts)` : reset
    return { percent: barPercent(percent), tone: limitTone(percent), percentText, below }
}

/** What Pause chats or Continue chats on a provider came to. */
export function providerPauseWords(providerId, paused, chats) {
    if (chats === 0) return `No chat runs on ${providerId} now.`
    return `${paused ? "Paused" : "Continued"} ${chats === 1 ? "1 chat" : `${chats} chats`}.`
}

/** The chat's part of its provider's 5-hour window, in words; "" while not known. */
export function partLine(provider, shares, threadId) {
    if (provider === null || provider === undefined || shares === null || shares === undefined) return ""
    const window = shares.providers.find((each) => each.providerId === provider)
    if (window === undefined) return `No reading of ${provider}'s 5-hour window yet: the part counts from the next one.`
    const part = window.chats.find((each) => each.threadId === threadId)
    if (part === undefined) return `No part of ${provider}'s 5-hour window counted for this chat yet.`
    return `This chat used about ${partWords(part.share)} of ${provider}'s 5-hour window (${spendWords(part.cost)}).`
}
