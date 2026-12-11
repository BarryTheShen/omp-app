// The side panels' words (Progress, Agents, Jobs), as the web app says them: `goal/goalSaid.ts`, `goal/GoalDetails.tsx`,
// `todos/progress.ts`, `todos/TodoList.tsx`, `agents/agentsSaid.ts`, `panels/agents/AgentsPanel.tsx`,
// `panels/jobs/JobsPanel.tsx`, and the format library they use (`vendor/collab-web/lib/format.ts`). Held to them by
// `tools/details.test.ts`.

/** omp's goal states, as the app says them. */
export const GOAL_SAID = {
    active: "Working on it",
    paused: "Paused",
    "budget-limited": "Out of budget",
    complete: "Done",
    dropped: "Dropped",
}

/** "0", "999", "1.5k", "123k", "1.2M". */
export function fmtTokens(n) {
    if (!Number.isFinite(n) || n <= 0) return "0"
    if (n < 1000) return String(Math.round(n))
    if (n < 1000000) {
        const k = n / 1000
        return `${k >= 100 ? Math.round(k) : k.toFixed(1)}k`
    }
    const m = n / 1000000
    return `${m >= 100 ? Math.round(m) : m.toFixed(1)}M`
}

/** "250ms", "4.2s", "5m03s", "1h02m". */
export function fmtDuration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return "0ms"
    if (ms < 1000) return `${Math.round(ms)}ms`
    const s = ms / 1000
    if (s < 60) return `${s.toFixed(1)}s`
    const min = Math.floor(s / 60)
    if (min < 60) return `${min}m${String(Math.round(s % 60)).padStart(2, "0")}s`
    const h = Math.floor(min / 60)
    return `${h}h${String(min % 60).padStart(2, "0")}m`
}

/** "$0.004", "$0.42", "$4.20" (collab-web's `fmtCost`). */
export function fmtCost(usd) {
    if (!Number.isFinite(usd) || usd <= 0) return "$0.00"
    return `$${usd >= 1 ? usd.toFixed(2) : usd.toFixed(3)}`
}

/**
 * The model a subagent runs, as the Agent Hub's chip says it (the web's `ModelChip`): the model's name from `models`
 * (each `{provider, id, name}`) when listed, else its id, and " · " its thinking level, from omp's `provider/id:level`.
 */
export function agentModel(resolved, models) {
    const suffix = /:(off|minimal|low|medium|high|xhigh|max)$/.exec(resolved)
    const level = suffix === null ? null : suffix[1]
    const path = level === null ? resolved : resolved.slice(0, -(level.length + 1))
    const slash = path.indexOf("/")
    const provider = slash > 0 ? path.slice(0, slash) : null
    const id = slash > 0 ? path.slice(slash + 1) : path
    const found = (models || []).find((model) => model.id === id && (provider === null || model.provider === provider))
    return (found && found.name ? found.name : id) + (level === null ? "" : " · " + level)
}

/** The share of its context window a subagent's context fills, 0 to 100; null when omp did not say. */
export function contextPercent(progress) {
    if (!progress || progress.contextTokens === undefined || !progress.contextWindow) return null
    return Math.min(100, (progress.contextTokens / progress.contextWindow) * 100)
}

/** The goal's tokens: used, and of its budget when it has one. */
export function goalTokens(goal) {
    return fmtTokens(goal.tokensUsed) + (goal.tokenBudget === undefined || goal.tokenBudget === null ? "" : ` of ${fmtTokens(goal.tokenBudget)}`)
}

/** The goal's time: omp counts whole seconds, "42s" under a minute, then "5m03s", "1h02m". */
export function goalTime(seconds) {
    return seconds < 60 ? `${Math.max(0, Math.round(seconds))}s` : fmtDuration(seconds * 1000)
}

/** Whether the goal shows (a dropped one does not). */
export const showGoal = (goal) => goal !== null && goal !== undefined && goal.status !== "dropped"

/** Each todo status's word (a screen reader's) and how the panel draws it. */
export const TODO_SAID = {
    in_progress: { said: "Now", mark: "now" },
    pending: { said: "To do", mark: "todo" },
    completed: { said: "Done", mark: "done" },
    abandoned: { said: "Dropped", mark: "dropped" },
}

export const finished = (task) => task.status === "completed" || task.status === "abandoned"

/** Every task of the list, phase after phase. */
export function tasksOf(phases) {
    const tasks = []
    for (const phase of phases) for (const task of phase.tasks) tasks.push(task)
    return tasks
}

/** The task omp works on: the first in progress, else the first not finished; null once every task is. */
export function currentTask(phases) {
    const tasks = tasksOf(phases)
    return tasks.find((task) => task.status === "in_progress") || tasks.find((task) => !finished(task)) || null
}

/** "3/5 done", or "" without tasks. */
export function doneWords(phases) {
    const tasks = tasksOf(phases)
    return tasks.length === 0 ? "" : `${tasks.filter(finished).length}/${tasks.length} done`
}

/** How many subagents the chat has, and how many run: "2 agents running", "1 of 3 agents running", "3 agents". */
export function agentsSaid(running, total) {
    const agents = total === 1 ? "agent" : "agents"
    if (running === 0) return `${total} ${agents}`
    return running === total ? `${total} ${agents} running` : `${running} of ${total} agents running`
}

/** Each of omp's subagent states: the word, and its dot's colour (a theme colour's name). */
export const AGENT_SAID = {
    pending: { said: "pending", dot: "accent" },
    running: { said: "running", dot: "accent" },
    completed: { said: "completed", dot: "ok" },
    failed: { said: "failed", dot: "bad" },
    aborted: { said: "aborted", dot: "warn" },
}

export const agentRunning = (agent) => agent.status === "running" || agent.status === "pending"

/** What the agent does now, as omp reports it: its current tool's intent, else its last intent; "" when it does not run. */
export function doingNow(agent) {
    if (!agentRunning(agent) || !agent.progress) return ""
    return agent.progress.currentToolIntent || agent.progress.lastIntent || ""
}

/** The panel's line over the agents. */
export function agentsLine(agents) {
    return agentsSaid(agents.filter(agentRunning).length, agents.length)
}

/** omp's word and colour for each of a job's states (its jobs sheet). */
export const JOB_SAID = {
    running: { said: "Running", dot: "accent" },
    completed: { said: "Done", dot: "ok" },
    failed: { said: "Failed", dot: "bad" },
    cancelled: { said: "Cancelled", dot: "faint" },
}

/** How long a job ran, or has run so far. */
export function ageOf(job, now) {
    return fmtDuration((job.endTime === undefined || job.endTime === null ? now : job.endTime) - job.startTime)
}

/** omp's line over its jobs: "2 running · 3 recent". */
export function summaryOf(list) {
    const parts = []
    if (list.running.length > 0) parts.push(`${list.running.length} running`)
    if (list.recent.length > 0) parts.push(`${list.recent.length} recent`)
    return parts.join(" · ")
}

/** A command on one line, as omp's jobs sheet lists it. */
export const oneLine = (text) => text.replace(/\s+/g, " ").trim()

/** A job's label: a command or a cell on one line, a subagent's task as it is. */
export const jobLabel = (job) => (job.type !== "task" ? oneLine(job.label) : job.label)

/** The goal dialog's budget: why it is wrong, or "" (empty is no budget). */
export function budgetProblem(text) {
    if (text.trim() === "") return ""
    const tokens = Number(text)
    return Number.isInteger(tokens) && tokens > 0 ? "" : "The budget is a whole number of tokens."
}
