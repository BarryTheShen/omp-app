import { describe, expect, test } from "bun:test";
import { chmod, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import type { Agent } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import {
  askWithGh,
  type Comment,
  ISSUES_EVERY_MS,
  type Issue,
  IssueWatch,
  type KeptIssues,
  NotOnGithub,
} from "./issues";

const START = Date.parse("2026-12-25T00:00:00Z");
const REPO = "kim/boards";
const agent = (more: Partial<Agent["wakes"][number]> = {}, id = "scout"): Agent =>
  ({
    id,
    name: id,
    on: true,
    wakes: [
      { id: "w", kind: "issue", on: true, text: "", repo: REPO, by: ["Kim"], label: null, ...more },
    ],
  }) as unknown as Agent;

/** GitHub with one repository: its lists by the time of the last change, and a mark that says when nothing changed. */
class Github {
  readonly people: Record<string, number> = { kim: 7, lee: 8 };
  readonly issues: Issue[] = [];
  readonly comments: Comment[] = [];
  readonly asked: string[] = [];
  fails: string | null = null;

  at(minutes: number): string {
    return new Date(START + minutes * 60_000).toISOString();
  }

  open(number: number, by: string, minutes: number, labels: string[] = [], pull = false): Issue {
    const issue = {
      number,
      title: `Issue ${number}`,
      body: null,
      html_url: `web/${number}`,
      user: { id: this.people[by] ?? 0, login: by },
      labels: labels.map((name) => ({ name })),
      created_at: this.at(minutes),
      updated_at: this.at(minutes),
      pull_request: pull ? {} : undefined,
    };
    this.issues.push(issue);
    return issue;
  }

  write(id: number, by: string, minutes: number, body: string): Comment {
    const comment = {
      id,
      body,
      html_url: `web/c${id}`,
      issue_url: "https://api.github.com/repos/kim/boards/issues/1",
      user: { id: this.people[by] ?? 0, login: by },
      created_at: this.at(minutes),
      updated_at: this.at(minutes),
    };
    this.comments.push(comment);
    return comment;
  }

  readonly ask = async (path: string, mark: string | null) => {
    if (this.fails !== null) throw new Error(this.fails);
    this.asked.push(path);
    const url = new URL(path, "https://api.github.com/");
    if (url.pathname.startsWith("/users/")) {
      const login = url.pathname.slice("/users/".length);
      if (this.people[login] === undefined) throw new NotOnGithub("GitHub has none of that name.");
      return { mark: null, body: JSON.stringify({ id: this.people[login], login }) };
    }
    const list = url.pathname.endsWith("/comments") ? this.comments : this.issues;
    const rows = list
      .filter((row) => row.updated_at >= (url.searchParams.get("since") ?? ""))
      .sort((a, b) => a.updated_at.localeCompare(b.updated_at))
      .slice(0, Number(url.searchParams.get("per_page")));
    const body = JSON.stringify(rows);
    const now = `"${Bun.hash(body)}"`;
    return now === mark ? { mark, body: null } : { mark: now, body };
  };
}

function watchOf(
  github: Github,
  agents: Agent[],
  kept: { value: KeptIssues | null } = { value: null },
  taking: (body: string) => Promise<void> = async () => undefined,
) {
  const clock = { now: START };
  const opened: string[] = [];
  const commented: string[] = [];
  const changed: string[] = [];
  const watch = new IssueWatch({
    now: () => clock.now,
    agents: () => agents,
    ask: github.ask,
    load: async () => kept.value,
    save: async (now) => {
      kept.value = JSON.parse(JSON.stringify(now));
    },
    opened: async (one, _wake, issue) => void opened.push(`${one.id} #${issue.number}`),
    commented: async (one, _wake, comment, on) => {
      await taking(comment.body ?? "");
      commented.push(`${one.id} #${on}: ${comment.body}`);
    },
    changed: (id) => void changed.push(id),
  });
  return { clock, opened, commented, changed, watch, kept };
}

// Its stand-in for `gh` is a shell script.
const scripted = test.skipIf(process.platform === "win32");
scripted("a page of long issues, 5 MB of them, is read whole", async () => {
  const data = join(import.meta.dir, "../../../../.data");
  await Bun.write(join(data, ".keep"), "");
  const dir = await mkdtemp(join(data, "gh-"));
  const ghBinary = join(dir, "gh");
  await Bun.write(
    ghBinary,
    `#!/bin/sh\nprintf 'HTTP/2.0 200 OK\\r\\nEtag: "m"\\r\\n\\r\\n'\nhead -c 5000000 /dev/zero | tr '\\0' x\n`,
  );
  await chmod(ghBinary, 0o755);
  const { mark, body } = await askWithGh({ ghBinary })("repos/kim/boards/issues", null).finally(
    () => removeTree(dir),
  );
  expect(mark).toBe('"m"');
  expect(body).toHaveLength(5_000_000);
});

describe("the issues that wake an agent", () => {
  test("only what its people open from then on counts: no older issue, no pull request, nobody else's", async () => {
    const github = new Github();
    github.open(1, "kim", -5);
    const { watch, opened } = watchOf(github, [agent()]);
    await watch.start();
    expect(opened).toEqual([]);
    github.open(2, "kim", 1);
    github.open(3, "lee", 1);
    github.open(4, "kim", 1, [], true);
    // An older one that changes is still an older one.
    (github.issues[0] as { updated_at: string }).updated_at = github.at(2);
    await watch.look();
    expect(opened).toEqual(["scout #2"]);
    watch.close();
  });

  test("a label it asks for counts whenever it is put on, written in any case", async () => {
    const github = new Github();
    const { watch, opened } = watchOf(github, [agent({ label: "Agent" })]);
    await watch.start();
    const issue = github.open(1, "kim", 1);
    await watch.look();
    expect(opened).toEqual([]);
    Object.assign(issue, { labels: [{ name: "agent" }], updated_at: github.at(3) });
    await watch.look();
    expect(opened).toEqual(["scout #1"]);
    watch.close();
  });

  test("asked again with the mark while nothing changes, and from the newest change on after one", async () => {
    const github = new Github();
    const { watch, opened, kept } = watchOf(github, [agent(), agent({}, "second")]);
    await watch.start();
    github.open(1, "kim", 1);
    await watch.look();
    expect(opened).toEqual(["scout #1", "second #1"]);
    await watch.look();
    const { issues } = kept.value?.repos[REPO] ?? {};
    expect(issues?.since).toBe(github.at(1));
    expect(issues?.mark).toBeString();
    const before = opened.length;
    await watch.look();
    expect(opened).toHaveLength(before);
    // Each list is asked once a look for both agents, the people once and for all.
    expect(github.asked.filter((path) => path.startsWith("users/"))).toEqual(["users/kim"]);
    expect(github.asked.filter((path) => path.includes("/comments"))).toHaveLength(4);
    watch.close();
  });

  test("an issue that changes later is not handed on again, also after the server started again", async () => {
    const github = new Github();
    const { watch, opened, kept } = watchOf(github, [agent()]);
    await watch.start();
    const issue = github.open(1, "kim", 1);
    await watch.look();
    Object.assign(issue, { title: "Better said", updated_at: github.at(60) });
    await watch.look();
    watch.close();
    Object.assign(issue, { updated_at: github.at(90 * 24 * 60) });
    const again = watchOf(github, [agent()], kept);
    await again.watch.start();
    again.watch.close();
    expect([...opened, ...again.opened]).toEqual(["scout #1"]);
  });

  test("a comment of theirs is told once, also when it is edited; a program's with their account never", async () => {
    const github = new Github();
    const { watch, commented, kept } = watchOf(github, [agent()]);
    await watch.start();
    const first = github.write(11, "kim", 1, "Still there.");
    github.write(12, "lee", 2, "Me too.");
    // Written out: comments with this mark are on GitHub already.
    github.write(13, "kim", 3, "Released. <!-- omp-app -->");
    await watch.look();
    expect(commented).toEqual(["scout #1: Still there."]);
    Object.assign(first, { body: "Still there!", updated_at: github.at(4) });
    await watch.look();
    expect(commented).toHaveLength(1);
    watch.close();
    // A server started again goes on where it was.
    github.write(14, "kim", 5, "Now it is gone.");
    const again = watchOf(github, [agent()], kept);
    await again.watch.start();
    expect(again.commented).toEqual(["scout #1: Now it is gone."]);
    again.watch.close();
  });

  test("a comment edited after a newer one was written still comes, each of them once", async () => {
    const github = new Github();
    let fails = true;
    const { watch, commented } = watchOf(github, [agent()], undefined, async (body) => {
      if (body !== "First." || !fails) return;
      fails = false;
      throw new Error("the disk is full");
    });
    await watch.start();
    const first = github.write(10, "kim", 1, "First.");
    github.write(11, "kim", 2, "Second.");
    Object.assign(first, { updated_at: github.at(3) });
    // The first of them cannot be handed on at once: the second is not handed on again for it.
    await watch.look();
    expect(commented).toEqual(["scout #1: Second."]);
    await watch.look();
    await watch.look();
    expect(commented).toEqual(["scout #1: Second.", "scout #1: First."]);
    watch.close();
  });

  test("turned off and on again it begins anew; another account with the name later is not that person", async () => {
    const github = new Github();
    const agents = [agent()];
    const { watch, opened, clock } = watchOf(github, agents);
    await watch.start();
    agents[0] = agent({ on: false });
    await watch.look();
    github.open(1, "kim", 1);
    clock.now += 5 * 60_000;
    agents[0] = agent();
    await watch.look();
    expect(opened).toEqual([]);
    github.people.kim = 99;
    github.open(2, "kim", 6);
    await watch.look();
    expect(opened).toEqual([]);
    github.people.kim = 7;
    github.open(3, "kim", 7);
    await watch.look();
    expect(opened).toEqual(["scout #3"]);
    watch.close();
  });

  test("more than one page comes in one look", async () => {
    const github = new Github();
    const { watch, opened } = watchOf(github, [agent()]);
    await watch.start();
    for (let number = 1; number <= 230; number += 1) github.open(number, "kim", number / 60);
    await watch.look();
    expect(new Set(opened).size).toBe(230);
    watch.close();
  });

  test("a name GitHub does not have is said, and stops nobody else's issues", async () => {
    const github = new Github();
    const one = agent({ by: ["Kmi", "Kim"] });
    const { watch, opened } = watchOf(github, [one, agent({}, "second")]);
    await watch.start();
    github.open(1, "kim", 1);
    await watch.look();
    expect(opened).toEqual(["scout #1", "second #1"]);
    expect(watch.problemOf(one.wakes[0] as Agent["wakes"][number])).toBe(
      "kmi: GitHub has none of that name.",
    );
    watch.close();
  });

  test("GitHub that cannot be asked is said, and no more once it can; what came meanwhile is not lost", async () => {
    const github = new Github();
    const [one] = [agent()];
    const { watch, opened, changed } = watchOf(github, [one]);
    await watch.start();
    expect(watch.problemOf(one.wakes[0] as Agent["wakes"][number])).toBeNull();
    github.fails = "gh is not signed in.";
    github.open(1, "kim", 1);
    await watch.look();
    await watch.look();
    expect(watch.problemOf(one.wakes[0] as Agent["wakes"][number])).toBe("gh is not signed in.");
    expect(changed).toEqual(["scout"]);
    github.fails = null;
    await watch.look();
    expect(watch.problemOf(one.wakes[0] as Agent["wakes"][number])).toBeNull();
    expect(changed).toEqual(["scout", "scout"]);
    expect(opened).toEqual(["scout #1"]);
    watch.close();
    expect(ISSUES_EVERY_MS).toBe(120_000);
  });
});
