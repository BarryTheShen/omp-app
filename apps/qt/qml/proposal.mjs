// The AI round of the setup, as the web's (`apps/ui/src/setup/proposal.ts`): omp interviews the person in a chat and ends
// with the settings it proposes, as one fenced block in the language `PROPOSAL_LANGUAGE` holding a JSON list of
// `{ key, value, why }`. The chat shows the block with Review these settings, which opens the setup's plan of changes:
// nothing is written before Apply.

export const PROPOSAL_LANGUAGE = "omp-app-setup";

/** The omp settings a chat may propose: ones the app's chats read, not secrets, of a simple type. */
function proposable(defs) {
    return defs.filter((def) => def.secret !== true && def.terminalOnly !== true
        && (def.type === "boolean" || def.type === "enum" || def.type === "number" || def.type === "string"));
}

/** Whether `value` is one `def` takes: its type, and one of its values or choices when it lists them. */
function fits(def, value) {
    switch (def.type) {
    case "boolean":
        return typeof value === "boolean";
    case "enum":
        return typeof value === "string" && (def.values || []).includes(value);
    case "number":
        return typeof value === "number" && Number.isFinite(value)
            && (def.choices === undefined || def.choices.some((choice) => Number(choice.value) === value));
    case "string":
        return typeof value === "string" && value.length <= 500;
    default:
        return false;
    }
}

/**
 * The block's proposals that name a setting a chat may propose with a value it takes; the rest are left out, each with
 * why, so the plan can say so. Unreadable JSON proposes nothing.
 */
export function readProposal(text, defs) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        return { proposed: [], left: ["The proposal is not readable JSON."] };
    }
    if (!Array.isArray(parsed)) return { proposed: [], left: ["The proposal is not a list."] };
    const byKey = new Map(proposable(defs).map((def) => [def.key, def]));
    const proposed = [];
    const left = [];
    for (const item of parsed.slice(0, 40)) {
        const one = item === null || item === undefined ? {} : item;
        const def = typeof one.key === "string" ? byKey.get(one.key) : undefined;
        if (def === undefined) left.push(`${String(one.key)}: not a setting the setup changes.`);
        else if (!fits(def, one.value)) left.push(`${def.key}: ${JSON.stringify(one.value)} is not a value it takes.`);
        else if (!proposed.some((each) => each.key === def.key))
            proposed.push({ key: def.key, value: one.value, why: typeof one.why === "string" ? one.why.slice(0, 200) : "" });
    }
    return { proposed: proposed, left: left };
}

/** A chat's proposal as the setup's changes from the values in force (`SetupDialog.tsx`), and what it named wrongly. */
export function proposalPlan(text, defs, entries) {
    const read = readProposal(text, defs);
    const changes = [];
    for (const each of read.proposed) {
        const def = defs.find((one) => one.key === each.key);
        const entry = entries[each.key];
        const now = entry !== undefined && !entry.secret && entry.value !== undefined && entry.value !== null ? entry.value : def.default;
        const from = now === undefined ? null : now;
        if (from === each.value) continue;
        changes.push({
            where: "omp", key: each.key, from: from, to: each.value,
            theirs: entry !== undefined && entry.source !== "default", why: each.why, label: def.label,
        });
    }
    return { changes: changes, left: read.left };
}

/** One line of the interview's list of settings: key, type, values or choices, and what it does. */
function line(def) {
    const takes = def.type === "enum" ? (def.values || []).join(" | ")
        : def.type === "number" && def.choices !== undefined ? def.choices.map((choice) => choice.value).join(" | ")
        : def.type;
    const description = def.description.replace(/\s+/g, " ").slice(0, 140);
    return `- ${def.key} (${takes}): ${def.label}. ${description}`;
}

/** The interview's first message: what to ask, the settings it may propose, and the form of the proposal. */
export function interviewPrompt(defs) {
    const tabs = ["model", "interaction", "context", "tasks", "tools"];
    const listed = proposable(defs).filter((def) => tabs.includes(def.tab));
    return [
        "Help me fine-tune your settings for how I work. Ask me a few short questions with ask_async (at most 6, a few at a time, with choices), about the work I do here and how I like you to behave. Do not change any setting yourself.",
        `When you have my answers, reply with one fenced code block in the language ${PROPOSAL_LANGUAGE}: a JSON list of the settings you propose, each {"key": "<setting>", "value": <value>, "why": "<one short reason>"}, only from the list below and only with a value it takes. Propose only what my answers call for (at most 10). Before the block, say in two or three sentences what you propose and why; I review the changes in the app before anything changes.`,
        "Settings you may propose:",
    ].concat(listed.map(line)).join("\n\n");
}
