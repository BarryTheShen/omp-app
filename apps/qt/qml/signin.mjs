// A sign-in's page and the rows that say one is missing, as the web app has them (`apps/ui/src/chat/signInHref.ts`,
// `signInHere.ts`, `signBackIn.ts`; contracts' `chat-host/signed-out.ts`). `tools/signin.test.ts` holds them to it.

const KNOWN_AS = { anthropic: "Claude", "openai-codex": "ChatGPT" };
const LISTED_AS = [[/^Anthropic \(Claude/, "Claude"], [/^ChatGPT /, "ChatGPT"]];

/** What omp's name for a provider's sign-in comes down to in a sentence: `Claude`, `GitHub Copilot`. */
export function signInWord(listed) {
    const known = LISTED_AS.find((one) => one[0].test(listed));
    return known !== undefined ? known[1] : listed.replace(/ \(.*$/, "");
}

/** What a provider is called in a sentence, from omp's id and its name for the sign-in. */
export function providerWord(id, listed) {
    if (KNOWN_AS[id] !== undefined) return KNOWN_AS[id];
    return listed === undefined ? id : signInWord(listed);
}

/** omp's provider a row calls by `name`; undefined for one without a sign-in page. */
export function providerOf(providers, name) {
    return providers.find((each) => each.id === name || providerWord(each.id, each.name) === name);
}

/** Whether nobody is signed in to `provider`, whose model the chat (on a model of `modelProvider`, "" for none) needs. */
export function stillNobody(provider, modelProvider) {
    return !provider.authenticated && (modelProvider === "" || modelProvider === provider.id);
}

/** Whether the account a row names is not among the provider's. */
export function stillWithout(accounts, account) {
    return !accounts.some((one) => (one.detail || "").includes(account));
}

/** The address a sign-in page's link may open: http or https with no user name or password in it; null for any other. */
export function signInHref(url) {
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
        return parsed.username !== "" || parsed.password !== "" ? null : parsed.href;
    } catch (error) {
        return null;
    }
}

const OWN_COMPUTER = ["localhost", "127.0.0.1", "[::1]"];

/** Whether the app reaches its server under that computer's own name: it runs beside it. */
export function besideServer(address) {
    const host = /^(?:[a-z]+:\/\/)?(\[[^\]]*\]|[^:/]*)/i.exec(address);
    return host !== null && OWN_COMPUTER.includes(host[1]);
}

/** Whether the page sends the browser on to the server's own computer once it is approved (its `redirect_uri`). */
export function endsOnServer(url) {
    const next = /[?&]redirect_uri=([^&#]*)/.exec(url);
    if (next === null) return false;
    try {
        const host = new URL(decodeURIComponent(next[1].replace(/\+/g, " "))).hostname;
        // Qt's says an IPv6 address without its brackets.
        return OWN_COMPUTER.includes(host) || host === "::1";
    } catch (error) {
        return false;
    }
}

/** What to do then, on this computer's browser. */
export const COPY_BACK_STEPS = [
    "Open the sign-in page and approve it.",
    "Your browser then says it can't open the next page. That's expected: copy that page's address.",
    "Paste the address below.",
];

/** What signing in here is called, on every device. */
export const SIGN_IN_HERE = {
    button: "Sign in here",
    words: "The page opens in the app's own browser, on the app's computer. Nothing to copy back.",
    other: "Use this device's browser instead",
    live: "This page runs on the app's computer. It closes by itself once you are signed in.",
};

/** Whose page is shown, to check before a password goes in: `claude.ai`; "" for one without a site. */
export function siteOf(url) {
    try {
        return new URL(url).host || "";
    } catch (error) {
        return "";
    }
}

/** The page to show: one the sign-in's page (`mine`) opened itself (not among `before`) while it is in front, or `mine`. */
export function shownPage(browser, mine, before) {
    const popUp = browser.tabs.find((tab) => tab.id === browser.front && !before.includes(tab.id));
    return popUp || browser.tabs.find((tab) => tab.id === mine) || null;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** A sign-in's end is said this long before, and once more a day before. */
const WARN_BEFORE_MS = [DAY_MS, 3 * DAY_MS];

/**
 * The warning a sign-in's end calls for now, `{endsAt, before}` (contracts' `sign-ins.ts`); null while it is far off, once
 * it is past, and when `given` was this one or a later one. The end of one sign-in moves by some hours as its tokens are
 * made anew: less than a day is the same one.
 */
export function signInWarning(endsAt, now, given) {
    const left = endsAt - now;
    const before = WARN_BEFORE_MS.find((ms) => left <= ms);
    if (left <= 0 || before === undefined) return null;
    if (given && Math.abs(given.endsAt - endsAt) < DAY_MS && given.before <= before) return null;
    return { endsAt: endsAt, before: before };
}

/** How long until a sign-in ends: `in 3 days`, `in 20 hours`, `in less than an hour`. */
export function signInEndsIn(endsAt, now) {
    const hours = Math.round((endsAt - now) / HOUR_MS);
    if (hours >= 36) return "in " + Math.round(hours / 24) + " days";
    if (hours >= 2) return "in " + hours + " hours";
    return hours === 1 ? "in an hour" : "in less than an hour";
}
