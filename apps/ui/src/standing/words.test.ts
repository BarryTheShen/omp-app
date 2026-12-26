import { Agent, type AgentJob, type AgentWake } from "@omp-app/contracts";
import { describe, expect, it } from "vitest";
import {
  daysWords,
  jobOf,
  jobsInOrder,
  newAgent,
  noteWords,
  rowLabel,
  rowLine,
  spanWords,
  stateWords,
  wakeWords,
  weekWords,
} from "./words";

const NOW = new Date(2026, 11, 26, 8, 0).getTime();
const job = (state: AgentJob["state"], over: Partial<AgentJob> = {}): AgentJob => ({
  id: state,
  agent: "scout",
  why: { kind: "person", wake: null, from: null },
  title: "Look around",
  state,
  thread: null,
  chat: null,
  createdAt: NOW,
  startedAt: null,
  endedAt: null,
  problem: null,
  spent: 0,
  ...over,
});

describe("the agents' words", () => {
  it("says what an agent does before what wakes it next, and what waits beside it", () => {
    const next = { kind: "time", at: NOW + 3_600_000 } as const;
    const line = (jobs: AgentJob[], on = true) => rowLine({ on, jobs, next }, NOW);
    expect(line([])).toBe("Next: 9:00 AM");
    expect(line([job("asks"), job("working"), job("working"), job("waiting")])).toBe(
      "Asks you · 2 at work · 1 job waits",
    );
    // Its jobs go on while nothing wakes it any more.
    expect(line([job("working")], false)).toBe("Working");
    expect(line([], false)).toBe("Off");
    expect(rowLine({ on: true, jobs: [], next: null }, NOW)).toBe("When you give it a job");
  });

  it("lists the open jobs before those that ended, each part as it came", () => {
    const jobs = [job("done"), job("waiting"), job("failed"), job("working")];
    expect(jobsInOrder(jobs).map(({ state }) => state)).toEqual([
      "waiting",
      "working",
      "done",
      "failed",
    ]);
  });

  it("names days as people do, a week from Monday on", () => {
    expect(daysWords([0, 1, 2, 3, 4, 5, 6])).toBe("Every day");
    expect(daysWords([5, 4, 3, 2, 1])).toBe("Weekdays");
    expect(daysWords([0, 6])).toBe("Weekends");
    expect(daysWords([0, 5, 1])).toBe("Mon, Fri, Sun");
  });

  it("names the place of a time that is not the reader's", () => {
    const wake: AgentWake = {
      id: "w",
      on: true,
      text: "",
      kind: "time",
      days: [1],
      at: "21:05",
      zone: "America/New_York",
    };
    expect(wakeWords(wake, "Asia/Shanghai")).toBe("Mon at 9:05 PM, New York time");
    expect(wakeWords(wake, "America/New_York")).toBe("Mon at 9:05 PM");
  });

  it("says how long a job works, and why one waits or failed", () => {
    expect(spanWords(59_000)).toBe("less than a minute");
    expect(spanWords(130 * 60_000)).toBe("2 h 10 min");
    expect(spanWords(120 * 60_000)).toBe("2 h");
    expect(stateWords(job("waiting", { problem: "Claude is at 63 %" }), NOW)).toBe(
      "Claude is at 63 %",
    );
    expect(stateWords(job("failed", { problem: "Its chat ended." }), NOW)).toBe(
      "Failed: Its chat ended.",
    );
  });

  it("a row ends with what the agent used in seven days, once it is a cent", () => {
    const agent = { name: "Scout", on: true, jobs: [job("working")], next: null, week: 0.004 };
    expect(weekWords(agent)).toBeNull();
    expect(rowLabel(agent, NOW)).toBe("Scout, Working");
    expect(weekWords({ week: 0.4 })).toBe("$0.40");
    expect(weekWords({ week: 9.999 })).toBe("$10");
    expect(rowLabel({ ...agent, week: 1_234.4 }, NOW)).toBe("Scout, Working, $1,234 in seven days");
  });

  it("a note says when it was written and by which job, while that one is listed", () => {
    const thread = "mxjob00000001" as NonNullable<AgentJob["thread"]>;
    const jobs = [job("done"), job("stopped", { thread, title: "Look at the boards" })];
    const note = { at: NOW - 86_400_000, thread };
    expect(noteWords(note, jobOf(note, jobs), NOW)).toMatch(
      /^Noted yesterday 8:00.AM · Look at the boards$/,
    );
    expect(jobOf({ thread: null }, jobs)).toBeUndefined();
    expect(noteWords(note, undefined, NOW)).toMatch(/^Noted yesterday 8:00.AM$/);
  });

  it("makes an agent the server takes, with an id of its own and only its own folder to work in", () => {
    const made = newAgent("Büro & Post", "Reads the post.", ["buro-post"], NOW);
    expect(Agent.parse(made)).toEqual(made);
    expect(made.id).toBe("buro-post-2");
    expect(made.can).toMatchObject({ reads: [], writes: [], hosts: [] });
    expect(made.can.tools).not.toContain("web_search");
  });
});
