export const QUESTIONS = [
    {
        id: "uses", title: "What will you mostly use omp for?",
        detail: "Pick all that fit. This picks a starting point; the next questions adjust it.", multi: true,
        options: [
            { value: "coding", label: "Coding in a project", detail: "omp thinks hard and asks before changing files" },
            { value: "writing", label: "Research and writing", detail: "Balanced thinking; asks before changing files" },
            { value: "study", label: "Study and notes", detail: "Asks before every action, so you see each step" },
            { value: "parallel", label: "Running many agents at once", detail: "Suggests splitting work; waits out usage limits" },
            { value: "trying", label: "Just trying it out", detail: "omp's own defaults" },
        ],
    },
    { id: "devices", title: "Where will you use it?", detail: "Pick all that fit.", multi: true,
        options: [
            { value: "computer", label: "This computer" },
            { value: "phone", label: "A phone" },
            { value: "tablet", label: "A tablet" },
            { value: "other-computer", label: "Another computer" },
        ],
    },
    { id: "away", title: "While a chat works, do you…", options: [
        { value: "false", label: "Watch it work" },
        { value: "true", label: "Leave it and come back", detail: "Notifications tell you when it needs you" },
    ] },
    { id: "notify", title: "Notify you when a chat needs you or a reply ends?",
        detail: "On this device; the setup turns them on and sends a test.", options: [
            { value: "true", label: "Yes, on this device" },
            { value: "false", label: "Not now" },
        ],
    },
    { id: "themeMode", title: "Light or dark?", options: [
        { value: "system", label: "Match the system" },
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
    ] },
    { id: "style", title: "How should the app be drawn?",
        detail: "Any style goes with light or dark. You can change it later in Settings → App.", options: [
            { value: "tern", label: "Tern", detail: "The app's own look: Geist, compact, cards." },
            { value: "paper", label: "Paper", detail: "Answers in a serif reading column; quiet sans around them." },
            { value: "console", label: "Console", detail: "Dense and neutral, hairlines instead of cards." },
            { value: "blocks", label: "Blocks", detail: "Every tool call a typed block with a mono header." },
            { value: "glass", label: "Glass", detail: "Large radii, floating translucent panes on the theme's own page." },
            { value: "roomy", label: "Roomy", detail: "iPhone text sizes and finger-size rows everywhere." },
        ],
    },
    { id: "groupTools", title: "When omp makes several tool calls in a row…", options: [
        { value: "true", label: "Show them as one line", detail: "Click it to see each call" },
        { value: "false", label: "Show every call" },
    ] },
    { id: "closeAfter", title: "Workspaces you have not looked at for a while…",
        detail: "A pinned workspace always stays.", options: [
            { value: "12", label: "Close after 12 hours" },
            { value: "24", label: "Close after a day" },
            { value: "never", label: "Keep them open" },
        ],
    },
    { id: "approval", title: "Before omp changes files or runs commands, should it ask you?", options: [
        { value: "always-ask", label: "Ask before every action" },
        { value: "write", label: "Ask before changing files" },
        { value: "yolo", label: "Just work", detail: "omp's default" },
    ] },
    { id: "waitForReset", title: "When your model's usage limit is reached…", options: [
        { value: "true", label: "Wait for it to reset, then go on" },
        { value: "false", label: "Stop and tell me", detail: "omp's default" },
    ] },
];

export function answerOf(question, picked) {
    if (question.multi) return picked.slice();
    const one = picked[0];
    if (one === undefined) return undefined;
    if (one === "true" || one === "false") return one === "true";
    if (question.id === "closeAfter") return one === "never" ? null : Number(one);
    return one;
}

const KEYS = ["defaultThinkingLevel", "tools.approvalMode", "todo.eager", "task.autoParallel", "retry.waitForUsageReset", "completion.notify"];
const PRESETS = {
    coding: { defaultThinkingLevel: "high", "tools.approvalMode": "write", "todo.eager": "default" },
    writing: { defaultThinkingLevel: "medium", "tools.approvalMode": "write" },
    study: { defaultThinkingLevel: "medium", "tools.approvalMode": "always-ask" },
    parallel: { "task.autoParallel": "suggest", "retry.waitForUsageReset": true, "tools.approvalMode": "yolo" },
    trying: {},
};
const APPROVALS = ["always-ask", "write", "yolo"];
const THINKING = ["minimal", "low", "medium", "high", "xhigh"];

export function planFor(answers, current) {
    const target = {};
    for (const use of answers.uses || []) {
        const preset = PRESETS[use];
        if (!preset) continue;
        for (const key of Object.keys(preset)) {
            const value = preset[key];
            if (target[key] === undefined) target[key] = value;
            else if (key === "tools.approvalMode") target[key] = APPROVALS[Math.min(APPROVALS.indexOf(target[key]), APPROVALS.indexOf(value))];
            else if (key === "defaultThinkingLevel") target[key] = THINKING[Math.max(THINKING.indexOf(target[key]), THINKING.indexOf(value))];
        }
    }
    if (answers.approval !== undefined) target["tools.approvalMode"] = answers.approval;
    if (answers.waitForReset !== undefined) target["retry.waitForUsageReset"] = answers.waitForReset;
    if (answers.notify === true) target["completion.notify"] = "on";

    const out = [];
    const lookValues = {
        themeMode: answers.themeMode,
        style: answers.style,
        groupTools: answers.groupTools,
        closeAfter: answers.closeAfter,
    };
    for (const setting of ["themeMode", "style", "groupTools", "closeAfter"]) {
        const to = lookValues[setting];
        if (to === undefined || to === current.look[setting]) continue;
        out.push({ where: "look", key: setting, from: current.look[setting], to,
            theirs: current.lookTheirs === true });
    }
    for (const key of KEYS) {
        if (target[key] === undefined) continue;
        const entry = current.config[key];
        if (entry && entry.secret) continue;
        const from = entry ? entry.value : key === "completion.notify" ? "on" : null;
        if (from === target[key]) continue;
        out.push({ where: "omp", key, from, to: target[key],
            theirs: entry !== undefined && entry.source !== "default" });
    }
    const steps = [];
    if (answers.notify === true && current.notifying !== true) steps.push("notifications");
    if ((answers.devices || []).some((device) => device !== "computer")) steps.push("notifications-elsewhere");
    steps.push("sign-in");
    return { changes: out, steps };
}

export function settingName(key) {
    const names = {
        themeMode: "Light or dark", style: "Style", groupTools: "Group tool calls",
        closeAfter: "Close workspaces not used for", defaultThinkingLevel: "omp: thinking level",
        "tools.approvalMode": "omp: ask before acting", "todo.eager": "omp: create to-dos by itself",
        "task.autoParallel": "omp: split work across agents", "retry.waitForUsageReset": "omp: wait out usage limits",
        "completion.notify": "omp: completion notifications",
    };
    return names[key] ?? key;
}

export function settingWords(key, value) {
    if (value === null || value === undefined) return key === "closeAfter" ? "never" : "not set";
    if (typeof value === "boolean") return value ? "on" : "off";
    if (key === "themeMode") return value === "system" ? "match the system" : value;
    if (key === "closeAfter") return value === 24 ? "1 day" : value + " hours";
    const words = { "always-ask": "before every action", write: "before changing files", yolo: "never (just work)",
        suggest: "suggest", off: "off", on: "on", default: "omp's default" };
    return words[String(value)] ?? String(value);
}
