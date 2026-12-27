// Pure presentation rules shared by the in-chat controls and their tests.
export const GOAL_SAID = {
  active: "Working on it",
  paused: "Paused",
  "budget-limited": "Out of budget",
  complete: "Done",
  dropped: "Dropped",
};

export function showGoal(goal) {
  return goal !== null && goal !== undefined && goal.status !== "dropped";
}

export function goalTokens(goal) {
  const format = (value) => {
    if (!Number.isFinite(value) || value <= 0) return "0";
    if (value < 1000) return String(Math.round(value));
    if (value < 1000000) {
      const k = value / 1000;
      return `${k >= 100 ? Math.round(k) : k.toFixed(1)}k`;
    }
    const m = value / 1000000;
    return `${m >= 100 ? Math.round(m) : m.toFixed(1)}M`;
  };
  return `${format(goal.tokensUsed)}${goal.tokenBudget === undefined ? "" : ` of ${format(goal.tokenBudget)}`}`;
}

function two(value) {
  return value < 10 ? `0${value}` : String(value);
}

export function goalTime(seconds) {
  const s = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  if (s < 60) return `${s}s`;
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return `${minutes}m${two(s % 60)}s`;
  return `${Math.floor(minutes / 60)}h${two(minutes % 60)}m`;
}

export function planName(title) {
  const words = title.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function roleTrack(roles, current) {
  return { order: (roles || []).map((role) => role.role), current: current };
}

export function cycleRole(roles, current, direction) {
  const available = (roles || []).filter(
    (role) => typeof role.provider === "string" && typeof (role.modelId || role.id) === "string",
  );
  if (available.length < 2) return null;
  const at = available.findIndex((role) => role.role === current);
  const from = at < 0 ? (direction === "backward" ? 0 : -1) : at;
  return available[
    (from + (direction === "backward" ? available.length - 1 : 1)) % available.length
  ].role;
}

function stripAnsi(line) {
  let clean = "";
  for (let index = 0; index < line.length; index += 1) {
    if (line.charCodeAt(index) !== 27 || line[index + 1] !== "[") {
      clean += line[index];
      continue;
    }
    index += 2;
    while (index < line.length) {
      const code = line.charCodeAt(index);
      if (code >= 64 && code <= 126) break;
      index += 1;
    }
  }
  return clean;
}

export function withWidget(widgets, event) {
  const rest = widgets.filter((widget) => widget.key !== event.widgetKey);
  if (!Array.isArray(event.widgetLines) || event.widgetLines.length === 0) return rest;
  return rest.concat([
    {
      key: event.widgetKey,
      lines: event.widgetLines.map((line) => stripAnsi(String(line))),
      placement: event.widgetPlacement || "aboveEditor",
      host: event.widgetHost,
    },
  ]);
}

export function widgetsAt(widgets, placement, host) {
  return widgets.filter(
    (widget) =>
      widget.placement === placement && (widget.host === undefined || widget.host === host),
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The band at the top of a chat that reached its beginning (the web's `TranscriptList`): "Beginning of the chat" (or
 * `words`, an agent's log's "Beginning of its log"), and " · Dec 5, 2026" from the first entry's time (an ISO date) when
 * it reads as one.
 */
export function beginningLine(began, words = "Beginning of the chat") {
  // A date as the file has it, or ms as an event has them.
  const date = began === "" ? null : new Date(/^\d+$/.test(began) ? Number(began) : began);
  if (date === null || Number.isNaN(date.getTime())) return words;
  return words + " · " + MONTHS[date.getMonth()] + " " + date.getDate() + ", " + date.getFullYear();
}

/** The end of a folder's path, which names it: `…/projects/omp-app` for a long one (the web's `folderTail`). */
export function folderTail(folder) {
  const parts = folder.split("/").filter((part) => part !== "");
  return parts.length <= 2 ? folder : "…/" + parts.slice(-2).join("/");
}
