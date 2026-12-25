import { AgentWake, type UsableModel } from "@omp-app/contracts";
import { describe, expect, it } from "vitest";
import {
  kindsToAdd,
  limitOf,
  modelsToChoose,
  siteOf,
  wakeCommand,
  wakeOf,
  wakeTyped,
  withFolder,
  withTools,
  withWake,
} from "./forms";
import { newAgent, TOOL_GROUPS } from "./words";

const agent = newAgent("Scout", "Look around", [], 0);
const empty = wakeTyped();
const program: AgentWake = { id: "w1", on: false, text: "Look", kind: "program", name: "backup" };

describe("the form of a wake", () => {
  it("takes a set time in the reader's zone, and one that is changed keeps its own, its id and its switch", () => {
    const typed = { ...empty, days: [1, 0], at: "18:30", text: " Water the plants " };
    const made = wakeOf("time", typed, []);
    expect(AgentWake.parse(made)).toMatchObject({
      kind: "time",
      on: true,
      days: [1, 0],
      at: "18:30",
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      text: "Water the plants",
    });
    const was = AgentWake.parse({
      ...(made as AgentWake),
      id: "w9",
      on: false,
      zone: "Asia/Tokyo",
    });
    expect(wakeOf("time", wakeTyped(was), [was], was)).toEqual(was);
    expect(wakeOf("time", { ...typed, days: [] }, [])).toBe("Pick at least one day.");
    expect(wakeOf("time", empty, [])).toBe("Write what it does then.");
  });

  it("takes a pasted address and names with @, and asks whose issues count", () => {
    const typed = { ...empty, repo: "https://github.com/ann/plants", by: "@ann, ben  cleo" };
    expect(wakeOf("issue", typed, [])).toMatchObject({
      repo: "ann/plants",
      by: ["ann", "ben", "cleo"],
      label: null,
    });
    expect(wakeOf("issue", { ...typed, by: " , " }, [])).toMatch(/whose issues count/);
    expect(wakeOf("issue", { ...typed, repo: "plants" }, [])).toMatch(/owner\/name/);
  });

  it("names a program once, as the command says it", () => {
    const typed = { ...empty, name: "Night Backup" };
    expect(wakeOf("program", typed, [program])).toMatchObject({ name: "night-backup" });
    expect(wakeCommand(agent.id, "Night Backup")).toBe(
      'omp-app agent wake scout --from night-backup "what happened"',
    );
    expect(wakeCommand(agent.id, " ")).toContain("<name>");
    expect(wakeOf("program", { ...empty, name: "Backup" }, [program])).toBe(
      "backup wakes it already.",
    );
    // Itself does not stand in its way.
    expect(wakeOf("program", wakeTyped(program), [program], program)).toEqual(program);
    expect(wakeOf("program", empty, [])).toBe("Give the program a name.");
  });

  it("offers another chat once only, and puts a changed wake where it stood", () => {
    const chat = wakeOf("chat", empty, []) as AgentWake;
    expect(kindsToAdd([program]).map(({ kind }) => kind)).toContain("chat");
    expect(kindsToAdd([program, chat]).map(({ kind }) => kind)).not.toContain("chat");
    const other = { ...program, id: "w2", name: "other" };
    const changed = { ...program, text: "Look twice" };
    expect(withWake([program, other], changed)).toEqual([changed, other]);
    expect(withWake([program], other)).toEqual([program, other]);
  });
});

describe("what an agent may use", () => {
  it("has a folder in one of its lists only, or in none", () => {
    const read = withFolder(agent.can, "/work", "reads");
    expect(read.reads).toEqual(["/work"]);
    const change = withFolder(read, "/work", "writes");
    expect([change.reads, change.writes]).toEqual([[], ["/work"]]);
    expect(withFolder(change, "/work", null)).toEqual(agent.can);
  });

  it("gains and loses the tools of a group together", () => {
    const web = TOOL_GROUPS.find(({ label }) => label === "Search the web");
    if (web === undefined) throw new Error("no such group");
    const more = withTools(agent.can, web, true);
    expect(more.tools).toEqual([...agent.can.tools, "web_search"]);
    expect(withTools(more, web, false)).toEqual(agent.can);
  });

  it("takes a site by its name or a pasted address, and refuses what is none", () => {
    expect(siteOf(" https://Example.com/a/b?c ")).toBe("example.com");
    expect(siteOf("*.example.com")).toBe("*.example.com");
    expect(siteOf("*")).toBe("*");
    expect(siteOf("localhost:3000")).toBe("localhost:3000");
    expect(siteOf("two words")).toBeNull();
    expect(siteOf("")).toBeNull();
  });
});

describe("how much an agent may do", () => {
  const set = (limit: Parameters<typeof limitOf>[0], typed: string) => {
    const how = limitOf(limit, typed);
    return typeof how === "string" ? how : how(agent)[limit];
  };
  it("takes a number within its bounds, and no number only for the dollars", () => {
    expect(set("jobsADay", "12")).toBe(12);
    expect(set("jobsADay", "")).toBe("Write a number from 1 to 200.");
    expect(set("jobsADay", "many")).toBe("Write a number from 1 to 200.");
    expect(set("dollarsAWeek", "2.5")).toBe(2.5);
    expect(set("dollarsAWeek", " ")).toBeNull();
    expect(set("dollarsAWeek", "0")).toBe("Write a number from 0.01 to 100000.");
  });

  it("keeps an agent's own model among the choices when the list has it no more", () => {
    const models = [{ provider: "acme", modelId: "one", name: "One" }] as UsableModel[];
    expect(modelsToChoose(models, "acme/old").map(({ label }) => label)).toEqual([
      "As a new chat takes it",
      "acme/old",
      "One · acme",
    ]);
    expect(modelsToChoose(models, "acme/one")).toHaveLength(2);
  });
});
