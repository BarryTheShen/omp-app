// Made by apps/qt/tools/helpers-qt.ts from apps/ui/src/agents (tools/helpers.ts says which files): do not edit.
if (!Array.prototype.flatMap)
  Object.defineProperty(Array.prototype, "flatMap", {
    value: function (make) { return [].concat(...this.map(make)); },
    writable: true,
    configurable: true,
  });
if (!Array.prototype.at)
  Object.defineProperty(Array.prototype, "at", {
    value: function (at) { return this[at < 0 ? this.length + at : at]; },
    writable: true,
    configurable: true,
  });
function byNumbers(a, b) {
  const [left, right] = [a, b].map((id) => id.toLowerCase().match(/[0-9]+|[^0-9]+/g) || []);
  for (let at = 0;at < Math.min(left.length, right.length); at += 1) {
    if (left[at] === right[at])
      continue;
    const size = Number(left[at]) - Number(right[at]);
    if (size)
      return size;
    return left[at] < right[at] ? -1 : 1;
  }
  return left.length - right.length;
}
var __awaiter = function(thisArg, _arguments, P, generator) {
  function adopt(value) {
    return value instanceof P ? value : new P(function(resolve) {
      resolve(value);
    });
  }
  return new (P || (P = Promise))(function(resolve, reject) {
    function fulfilled(value) {
      try {
        step(generator.next(value));
      } catch (e) {
        reject(e);
      }
    }
    function rejected(value) {
      try {
        step(generator["throw"](value));
      } catch (e) {
        reject(e);
      }
    }
    function step(result) {
      result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected);
    }
    step((generator = generator.apply(thisArg, _arguments || [])).next());
  });
};
var EMPTY = { draft: "", going: [], problem: null };

class AgentBoxes {
  constructor() {
    this.__p_boxes = new Map;
    this.__p_listeners = new Set;
    this.subscribe = (listener) => {
      this.__p_listeners.add(listener);
      return () => void this.__p_listeners.delete(listener);
    };
  }
  of(agent) {
    var _a;
    return (_a = this.__p_boxes.get(agent)) !== null && _a !== undefined ? _a : EMPTY;
  }
  change(agent, change) {
    this.__p_boxes.set(agent, Object.assign(Object.assign({}, this.of(agent)), change));
    for (const listener of this.__p_listeners)
      listener();
  }
  send(agent, steer) {
    return __awaiter(this, undefined, undefined, function* () {
      const message = this.of(agent).draft.trim();
      if (message === "")
        return;
      this.change(agent, { draft: "", going: [...this.of(agent).going, message], problem: null });
      const arrived = () => {
        const { going } = this.of(agent);
        const at = going.indexOf(message);
        return going.filter((_, index) => index !== at);
      };
      try {
        yield steer(message);
        this.change(agent, { going: arrived() });
      } catch (failure) {
        const { draft } = this.of(agent);
        this.change(agent, {
          going: arrived(),
          draft: draft.trim() === "" ? message : `${message}

${draft}`,
          problem: `Not sent: ${failure instanceof Error ? failure.message : String(failure)}`
        });
      }
    });
  }
}
var agentBoxes = new AgentBoxes;
var agentRuns = ({ status }) => status === "running" || status === "pending";
var startOf = (agent) => {
  var _a, _b, _c;
  return (_a = agent.startedAt) !== null && _a !== undefined ? _a : agent.lastUpdate - ((_c = (_b = agent.progress) === null || _b === undefined ? undefined : _b.durationMs) !== null && _c !== undefined ? _c : 0);
};
var TOGETHER_MS = 1000;
function byStart(agents) {
  const started = [...agents].sort((a, b) => startOf(a) - startOf(b));
  const moments = [];
  for (const agent of started) {
    const moment = moments.at(-1);
    const last = moment === null || moment === undefined ? undefined : moment.at(-1);
    if (moment !== undefined && last !== undefined && startOf(agent) - startOf(last) <= TOGETHER_MS)
      moment.push(agent);
    else
      moments.push([agent]);
  }
  return moments.flatMap((moment) => moment.sort((a, b) => a.index - b.index || byNumbers(a.id, b.id)));
}
function agentsInOrder(known) {
  const latest = [...known].reverse();
  const ended = latest.filter((agent) => !agentRuns(agent));
  return [...latest.filter(agentRuns), ...ended.sort((a, b) => b.lastUpdate - a.lastUpdate)];
}
function agentsSaid(running, total) {
  const said = `${total} ${total === 1 ? "subagent" : "subagents"}`;
  if (running === 0)
    return said;
  return running === total ? `${said} running` : `${running} of ${said} running`;
}
function endedAgent(transcript) {
  var _a, _b;
  const status = (_a = transcript.recordedStatus) !== null && _a !== undefined ? _a : transcript.status;
  if (status === "unknown" || transcript.endedAt === null)
    return [];
  const endedAt = Date.parse(transcript.endedAt);
  if (!Number.isFinite(endedAt))
    return [];
  const { startedAt, description } = transcript;
  return [
    Object.assign(Object.assign({
      id: transcript.agentId,
      index: 0,
      agent: (_b = transcript.agent) !== null && _b !== undefined ? _b : "",
      agentSource: "bundled",
      status: status === "stopped" ? "aborted" : status,
      sessionFile: transcript.sessionFile,
      lastUpdate: endedAt
    }, startedAt === undefined ? {} : { startedAt: Date.parse(startedAt) }), description === undefined ? {} : { description })
  ];
}
var HELPERS_RECENT_MS = 86400000;
var lookUp = (table, word, other) => table[word] === undefined ? other : table[word];
var HELPER_ROWS = 8;
var helpersSaid = (working, recent) => `${recent} ${recent === 1 ? "helper" : "helpers"}${working === 0 ? "" : `, ${working} working`}`;
var STATES = {
  pending: "Working",
  running: "Working",
  completed: "Finished",
  failed: "Failed",
  aborted: "Stopped"
};
var stateSaid = ({ status }) => lookUp(STATES, status, status);
var doingNow = ({ progress }) => {
  var _a, _b;
  return (_b = (_a = progress === null || progress === undefined ? undefined : progress.currentToolIntent) !== null && _a !== undefined ? _a : progress === null || progress === undefined ? undefined : progress.lastIntent) !== null && _b !== undefined ? _b : progress === null || progress === undefined ? undefined : progress.currentTool;
};
function helperName(id, known) {
  const parts = id.split(".");
  return parts.map((part, index) => {
    var _a, _b;
    const whole = parts.slice(0, index + 1).join(".");
    return (_b = (_a = known.find((agent) => agent.id === whole)) === null || _a === undefined ? undefined : _a.description) !== null && _b !== undefined ? _b : part;
  }).join(" › ");
}
function howLong(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1)
    return "<1 min";
  if (minutes < 60)
    return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest === 0 ? "" : ` ${rest} min`}`;
}
function workedFor(agent, now) {
  var _a;
  const reported = (_a = agent.progress) === null || _a === undefined ? undefined : _a.durationMs;
  if (agentRuns(agent))
    return reported === undefined ? null : reported + Math.max(0, now - agent.lastUpdate);
  if (reported !== undefined)
    return reported;
  return agent.startedAt === undefined ? null : Math.max(0, agent.lastUpdate - agent.startedAt);
}
function helperRows(live, ended, before, { working, now }) {
  const runs = new Map(live.filter(agentRuns).map((agent) => [agent.id, agent]));
  const over = ended.filter(({ id, lastUpdate }) => !runs.has(id) && lastUpdate > now - HELPERS_RECENT_MS);
  const known = new Set(over.map(({ id }) => id));
  const kept = before.filter((agent) => agentRuns(agent) && !known.has(agent.id)).flatMap((agent) => {
    var _a;
    return (_a = runs.get(agent.id)) !== null && _a !== undefined ? _a : working === 0 ? [] : agent;
  });
  const there = new Set(kept.map(({ id }) => id));
  const begun = byStart([...runs.values()].filter(({ id }) => !there.has(id)));
  return [...kept, ...begun, ...over.sort((a, b) => b.lastUpdate - a.lastUpdate)].slice(0, HELPER_ROWS);
}
function inPlace(shown, next) {
  const now = new Map(next.map((agent) => [agent.id, agent]));
  return shown.map((agent) => {
    var _a;
    return (_a = now.get(agent.id)) !== null && _a !== undefined ? _a : agent;
  });
}
function runTimeAt(mark, now, running) {
  if (!running)
    return mark.reported;
  return Math.max(mark.floor, mark.reported + Math.max(0, now - mark.at));
}
function markRunTime(previous, reported, now, running) {
  return { reported, at: now, floor: previous === null ? 0 : runTimeAt(previous, now, running) };
}
export {
  workedFor,
  stateSaid,
  runTimeAt,
  markRunTime,
  inPlace,
  howLong,
  helpersSaid,
  helperRows,
  helperName,
  endedAgent,
  doingNow,
  byStart,
  agentsSaid,
  agentsInOrder,
  agentRuns,
  HELPER_ROWS,
  AgentBoxes
};
