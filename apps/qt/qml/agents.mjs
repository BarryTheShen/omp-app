// What an agent's row, its page and its forms say, and what each change makes of the agent: the web's `standing/words.ts`
// and `standing/forms.ts`, which `tools/agents.test.ts` holds this to.
import { clockText, momentText } from "./threads.mjs";
import { count } from "./usage.mjs";

export const NAME_MAX = 40;
export const ABOUT_MAX = 120;
export const BRIEF_MAX = 8000;
export const WAKES_MAX = 20;
export const WAKE_TEXT_MAX = 2000;
export const AT_WORK_MAX = 10;

/** A row's mark: it asks, it works, its jobs only wait, it is off; "" when nothing is open. */
export function markOf(agent) {
  for (const state of ["asks", "working", "waiting"])
    if (agent.jobs.some((job) => job.state === state)) return state;
  return agent.on ? "" : "off";
}

/** What an agent does now, or what wakes it next: the line under its name. The jobs' own rows say which they are. */
export function rowLine(agent, now) {
  const said = (state, one, many) => {
    const count = agent.jobs.filter((job) => job.state === state).length;
    return count === 0 ? [] : [count === 1 ? one : `${count} ${many}`];
  };
  const doing = said("asks", "Asks you", "ask you").concat(
    said("working", "Working", "at work"),
    said("waiting", "1 job waits", "jobs wait"),
  );
  if (doing.length > 0) return doing.join(" · ");
  return agent.on ? nextWords(agent.next, now) : "Off";
}

/** What an agent used of the models in the last seven days, at its row's end: whole dollars from ten on; "": no cent. */
export function weekWords(agent) {
  const { week } = agent;
  if (week < 0.005) return "";
  return `$${week < 9.995 ? week.toFixed(2) : count(Math.round(week))}`;
}

/** An agent's row as a screen reader says it. */
export function rowLabel(agent, now) {
  const used = weekWords(agent);
  const line = `${agent.name}, ${rowLine(agent, now)}`;
  return used === "" ? line : `${line}, ${used} in seven days`;
}

/** How many of its open jobs' chats stand under an agent in the chat list. */
const CHATS_SHOWN = 3;

/** The chats of an agent's open jobs, as they stand under it. */
export function chatsUnder(agent) {
  return agent.jobs
    .filter((job) => job.chat !== null)
    .slice(0, CHATS_SHOWN)
    .map((job) => {
      const asks = job.state === "asks";
      return {
        chat: job.chat,
        folder: agent.folder,
        title: job.title,
        mark: asks ? "asks" : "working",
        label: `${job.title}, ${asks ? "asks you" : "running"}`,
      };
    });
}

/** Whether an agent's name or an open job of its holds a search's words, given in lower case; an empty search is in all. */
export function agentHolds(agent, words) {
  return [agent.name]
    .concat(agent.jobs.map((job) => job.title))
    .some((each) => each.toLowerCase().indexOf(words) !== -1);
}

export function nextWords(next, now) {
  switch (next === null ? "" : next.kind) {
    case "time":
      return next.at === null ? "At a set time" : `Next: ${momentText(next.at, now)}`;
    case "issue":
      return "At the next new issue";
    case "program":
      return "When a program wakes it";
    case "chat":
      return "When another chat wakes it";
    default:
      return "When you give it a job";
  }
}

/** The days in the order a week is read, Monday first: each with its number (0: Sunday). */
export const WEEK = [
  { day: 1, name: "Mon" },
  { day: 2, name: "Tue" },
  { day: 3, name: "Wed" },
  { day: 4, name: "Thu" },
  { day: 5, name: "Fri" },
  { day: 6, name: "Sat" },
  { day: 0, name: "Sun" },
];

export function daysWords(days) {
  const on = WEEK.filter(({ day }) => days.includes(day));
  const has = (these) => on.length === these.length && these.every((day) => days.includes(day));
  if (on.length === 7) return "Every day";
  if (has([1, 2, 3, 4, 5])) return "Weekdays";
  if (has([6, 0])) return "Weekends";
  return on.map(({ name }) => name).join(", ");
}

/** "09:00" as the reader's clock says it. */
export function clockWords(at) {
  const parts = at.split(":").map(Number);
  return clockText(new Date(2000, 0, 1, parts[0], parts[1]).getTime());
}

/** What wakes it, in words: "Weekdays at 9:00 AM", "A new issue in owner/repo from owner". `here`: the reader's time zone. */
export function wakeWords(wake, here) {
  switch (wake.kind) {
    case "time": {
      const city = wake.zone.slice(wake.zone.lastIndexOf("/") + 1).replace(/_/g, " ");
      return `${daysWords(wake.days)} at ${clockWords(wake.at)}${wake.zone === here ? "" : `, ${city} time`}`;
    }
    case "issue": {
      const label = wake.label === null ? "" : ` with the label ${wake.label}`;
      return `A new issue in ${wake.repo} from ${wake.by.join(", ")}${label}`;
    }
    case "program":
      return `The program ${wake.name}`;
    default:
      return "Another chat";
  }
}

/** The kinds of wake to add, in the order the menu offers them, each with its icon. */
export const WAKE_KINDS = [
  { kind: "time", label: "At a set time", shape: "calendar-clock" },
  { kind: "issue", label: "A new GitHub issue", shape: "circle-dot" },
  { kind: "program", label: "A program on this computer", shape: "square-terminal" },
  { kind: "chat", label: "Another chat", shape: "message-square" },
];
export function wakeKind(kind) {
  return WAKE_KINDS.find((each) => each.kind === kind);
}

/** The kinds of wake that can be added: another chat needs to be let in once only. */
export function kindsToAdd(wakes) {
  return WAKE_KINDS.filter(({ kind }) => kind !== "chat" || !wakes.some((wake) => wake.kind === "chat"));
}

/** What a job is told, by what gives it. */
export const WAKE_TEXT_LABELS = {
  time: "What it does then",
  issue: "What it does with it (may stay empty)",
  program: "What it does with it (may stay empty)",
  chat: "What it is told first (may stay empty)",
};

export const WAKE_HINTS = {
  by: "GitHub names. Anybody can open an issue in a public repository, so only these count.",
  program: "A script on the server's computer wakes it with this command:",
  chat: "A chat hands it a job by its name; the answers go back to that chat's thread.",
};

/** The form of one wake as it is typed: the fields of every kind, of which its own are read; null: a new one. */
export function wakeTyped(wake) {
  const field = (name, none) => (wake === null || wake[name] === undefined ? none : wake[name]);
  return {
    days: field("days", [1, 2, 3, 4, 5]),
    at: field("at", "09:00"),
    repo: field("repo", ""),
    by: field("by", []).join(", "),
    label: field("label", "") ?? "",
    name: field("name", ""),
    text: field("text", ""),
  };
}

const REPOSITORY = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const PERSON = /^[\w.-]{1,100}$/;

/**
 * The wake as the form says it (`{wake}`), in place of `wake` when it changes one; or `{refused}`, what is missing. `zone`:
 * the reader's own.
 */
export function wakeOf(kind, typed, wakes, wake, zone, now) {
  const own = {
    id: wake === null ? `w${now.toString(36)}` : wake.id,
    on: wake === null ? true : wake.on,
    text: typed.text.trim(),
  };
  const refused = (words) => ({ refused: words });
  const made = (fields) => ({ wake: Object.assign(own, { kind }, fields) });
  switch (kind) {
    case "time":
      if (typed.days.length === 0) return refused("Pick at least one day.");
      if (own.text === "") return refused("Write what it does then.");
      return made({ days: typed.days, at: typed.at, zone: wake === null ? zone : wake.zone });
    case "issue": {
      const by = typed.by.split(/[\s,]+/).map((each) => each.replace(/^@/, "")).filter((each) => each !== "");
      if (by.length === 0) return refused("Say whose issues count: anybody can open one.");
      const repo = typed.repo.trim().replace(/^https?:\/\/github\.com\//, "");
      const label = typed.label.trim();
      if (!REPOSITORY.test(repo) || by.length > 20 || !by.every((each) => PERSON.test(each)))
        return refused("Write the repository as owner/name.");
      return made({ repo, by, label: label === "" ? null : label });
    }
    case "program": {
      if (typed.name.trim() === "") return refused("Give the program a name.");
      const name = agentIdOf(typed.name, []);
      const taken = wakes.some((each) => each.kind === "program" && each.name === name && each.id !== own.id);
      return taken ? refused(`${name} wakes it already.`) : made({ name });
    }
    default:
      return made({});
  }
}

/** The command a program wakes it with, by the name typed so far. */
export function wakeCommand(id, name) {
  return `omp-app agent wake ${id} --from ${name.trim() === "" ? "<name>" : agentIdOf(name, [])} "what happened"`;
}

/** The wakes with this one in its place, or after them all when it is new. */
export function withWake(wakes, next) {
  return wakes.some(({ id }) => id === next.id) ? wakes.map((each) => (each.id === next.id ? next : each)) : wakes.concat([next]);
}

/** How long something has gone on: "less than a minute", "4 min", "2 h 10 min". */
export function spanWords(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest === 0 ? "" : ` ${rest} min`}`;
}

/** Whether a job is still open: it waits, works or asks. */
export function isOpen(job) {
  return job.state === "waiting" || job.state === "working" || job.state === "asks";
}

/** A page's jobs: the open ones first, then the others, each part as the server lists it (the newest first). */
export function jobsInOrder(jobs) {
  return jobs.filter(isOpen).concat(jobs.filter((job) => !isOpen(job)));
}

/** How a job stands. */
export function stateWords(job, now) {
  const ended = job.endedAt === null ? "" : ` ${momentText(job.endedAt, now)}`;
  switch (job.state) {
    case "waiting":
      return job.problem === null ? "Waits for its turn" : job.problem;
    case "working":
      return `Working for ${spanWords(now - (job.startedAt === null ? now : job.startedAt))}`;
    case "asks":
      return "Asks you";
    case "done":
      return `Done${ended}`;
    case "stopped":
      return `Stopped${ended}`;
    default:
      return job.problem === null ? `Failed${ended}` : `Failed: ${job.problem}`;
  }
}

/** What gave a job. */
export function whyWords(job) {
  const from = job.why.from;
  switch (job.why.kind) {
    case "person":
      return "from you";
    case "time":
      return "at its set time";
    case "issue":
      return from === null ? "from an issue" : `from issue ${from}`;
    case "program":
      return from === null ? "from a program" : `from the program ${from}`;
    default:
      return from === null ? "from another chat" : `from “${from}”`;
  }
}

/** The job that left a note, while the page still lists it. */
export function jobOf(note, jobs) {
  return note.thread === null ? undefined : jobs.find((job) => job.thread === note.thread);
}

/** The line under a note: when it was written, and by which job. */
export function noteWords(note, job, now) {
  return `Noted ${momentText(note.at, now)}${job === undefined ? "" : ` · ${job.title}`}`;
}

/** The first line of a job's words, as the server names it by. */
export function titleOf(text) {
  const line = text.split("\n").find((each) => each.trim() !== "");
  return line === undefined ? "A job" : line.trim();
}

/** The jobs given to an agent that its page does not have yet (`Pressed.pressesOf(…, "jobs given")`); `made`: the jobs the
 *  server made of them, by the press. */
export function onItsWay(presses, agent, jobs, made) {
  return presses
    .filter((press) => press.makes.agent === agent && !jobs.some((job) => job.id === made[press.on]))
    .map((press) => ({ id: press.on, title: titleOf(press.makes.text) }));
}

/**
 * omp's tools as an agent's page offers them, by what they let it do. A tool of an agent's that is in none of them keeps
 * its name on the page.
 */
export const TOOL_GROUPS = [
  { label: "Read and search files", hint: "In its own folder and the folders below", tools: ["read", "grep", "glob"] },
  { label: "Change files", hint: "In its own folder and the folders below that it may change", tools: ["edit", "write"] },
  { label: "Run commands", hint: "With what it may read, change and reach here", tools: ["bash", "wait"] },
  { label: "Search the web", hint: "A page it opens needs its site below", tools: ["web_search"] },
  { label: "Start helpers of its own", hint: "They may use what it may", tools: ["task"] },
  { label: "Your to-do list", hint: "Reads it, adds to it and ticks things off", tools: ["shared_todos"] },
];

/** The repository whose copy each job works in (`can.repo`), as the page and the choice of one say it. */
export const REPO = {
  title: "A repository it works on",
  about:
    "Each job works in a copy of its own, made from the last commit there. What it commits comes back as a branch, and your files stay as they are.",
  add: "Choose a repository",
  other: "Choose another",
};

/** The tools an agent has beside those of the groups. */
export function otherTools(tools) {
  return tools.filter((tool) => !TOOL_GROUPS.some((group) => group.tools.includes(tool)));
}

/** An id for a new agent of this name, other than the ones taken (the contracts' `agentIdOf`). */
export function agentIdOf(name, taken) {
  const plain =
    name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]+/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 28)
      .replace(/-+$/, "") || "agent";
  let id = plain;
  for (let at = 2; taken.includes(id); at += 1) id = `${plain}-${at}`;
  return id;
}

/** What a new agent lacks; "": nothing. */
export function newAgentLacks(name, brief) {
  if (name.trim() === "") return "Give it a name.";
  return brief.trim() === "" ? "Say what it does." : "";
}

/** An agent as it is made: enough to do a job in its own folder and to write its notes, and nothing beyond it. */
export function newAgent(name, brief, taken, now) {
  return {
    id: agentIdOf(name, taken),
    name: name.trim(),
    about: "",
    brief: brief.trim(),
    model: null,
    on: true,
    wakes: [],
    can: {
      tools: TOOL_GROUPS.slice(0, 3).reduce((all, group) => all.concat(group.tools), []),
      reads: [],
      writes: [],
      hosts: [],
    },
    jobsADay: 8,
    dollarsAWeek: 200,
    createdAt: now,
    updatedAt: now,
  };
}

/** What a delete asks first, and what it does. */
export function deleteWords(name) {
  return {
    title: `Delete ${name}?`,
    text: "Nothing wakes it any more, and its open jobs stop. Its threads and chats stay, and its folder is put aside on the server's computer.",
  };
}

/** An agent with some of its fields as given. */
export function withFields(agent, fields) {
  return Object.assign({}, agent, fields);
}

/** What an agent may use, with a group's tools or without them. */
export function withTools(can, group, on) {
  const rest = can.tools.filter((tool) => !group.tools.includes(tool));
  return withFields(can, { tools: on ? rest.concat(group.tools) : rest });
}

/** The folders it may use beside its own, by name. */
export function foldersOf(can) {
  return can.reads
    .map((folder) => ({ folder, changes: false }))
    .concat(can.writes.map((folder) => ({ folder, changes: true })))
    .sort((a, b) => a.folder.localeCompare(b.folder));
}

/** `as`: what it may do in the folder from now on ("reads", "writes"); null: nothing. */
export function withFolder(can, folder, as) {
  const others = (list) => list.filter((each) => each !== folder);
  return withFields(can, {
    reads: as === "reads" ? others(can.reads).concat([folder]) : others(can.reads),
    writes: as === "writes" ? others(can.writes).concat([folder]) : others(can.writes),
  });
}

/** A site's name, `*.name` for all under it, or `*` for every one. */
const SITE = /^(?:\*|(?:\*\.)?(?:[a-z0-9-]+\.)*[a-z0-9-]+(?::\d+)?)$/;
export const SITE_REFUSED = "Write a site as example.com.";

/** The site that was typed, a pasted address as its site; null: it is none. */
export function siteOf(typed) {
  const name = typed
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  return SITE.test(name) ? name : null;
}
export function withSite(can, site) {
  return can.hosts.includes(site) ? can : withFields(can, { hosts: can.hosts.concat([site]) });
}
export function withoutSite(can, site) {
  return withFields(can, { hosts: can.hosts.filter((each) => each !== site) });
}

/** The agent's numbers, each with its field's words and what it may be. */
export const LIMITS = {
  jobsADay: { label: "Jobs a day, at most", hint: "Further ones wait until the next day.", min: 1, max: 200 },
  dollarsAWeek: {
    label: "Dollars in seven days, at most",
    hint: "By the models' prices. Past it no job begins, and one at work gets no answer. Empty: no end.",
    min: 0.01,
    max: 100000,
  },
};

/** What a typed number makes of the agent's `limit`: `{fields}`; or `{refused}`, why it is not taken. */
export function limitOf(limit, typed) {
  const { min, max } = LIMITS[limit];
  const said = typed.trim();
  const next = said === "" ? null : Number(said);
  const refused = { refused: `Write a number from ${min} to ${max}.` };
  if (next !== null && !(next >= min && next <= max)) return refused;
  if (limit === "dollarsAWeek") return { fields: { dollarsAWeek: next } };
  return next === null ? refused : { fields: { jobsADay: Math.round(next) } };
}

/** The models to choose from; null: what a new chat takes. The agent's own stands there also while the list is read. */
export function modelsToChoose(models, chosen) {
  const listed = models.map((model) => ({
    value: `${model.provider}/${model.modelId}`,
    label: `${model.name === "" ? model.modelId : model.name} · ${model.provider}`,
  }));
  const own = chosen === null || listed.some(({ value }) => value === chosen) ? [] : [{ value: chosen, label: chosen }];
  return [{ value: null, label: "As a new chat takes it" }].concat(own, listed);
}
