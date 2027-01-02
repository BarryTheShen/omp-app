import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { startFakeOAuthMcp } from "./fake-oauth-mcp";
import { chatList, chatRow, messageBox, transcript } from "./middle";
import { otherTest } from "./other-program";
import { png } from "./png";
import { codeToType, enableNativeSkills, expect, type RealApp, startNewChat } from "./real-omp";

/**
 * Chats on pi in the web app, walked through as a person does, on the made-up model. A message `call_tool <name> <args>`
 * has the model call that tool; it then says "tool said: …".
 */
const MINUTE = 60_000;
const STEADY = "Steady line 0";
/** What the made-up model names a chat. */
const TITLE = "Fake chat title marker";
/** pi's `grep` and `find` start these two; a computer that runs the tests need not have them. */
const PROGRAMS = join(import.meta.dirname, "..", "test-results", "pi-programs");

const call = (tool: string, args: object) => `call_tool ${tool} ${JSON.stringify(args)}`;
const refused = (status: number, error: object, headers: object = {}) =>
  `refuse_with ${JSON.stringify({ status, headers, body: { error } })}`;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const panel = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Side panel" }).getByRole("button", { name });
const beside = (page: Page) => page.getByRole("complementary", { name: "Side panel" });
const cards = (page: Page) => transcript(page).locator(".tv-card");

async function live(page: Page): Promise<void> {
  await expect(messageBox(page)).toHaveAttribute("data-live", "true", { timeout: 2 * MINUTE });
}

async function send(page: Page, text: string, key = "Enter"): Promise<void> {
  await messageBox(page).fill(text);
  await messageBox(page).press(key);
}

/** The chat shows this; none of its runs goes on. */
async function said(page: Page, text: string | RegExp): Promise<void> {
  await expect(transcript(page)).toContainText(text, { timeout: MINUTE });
  await expect(button(page, "Stop")).toHaveCount(0, { timeout: MINUTE });
}

/** The model calls a tool, and says what the tool said. */
async function useTool(page: Page, name: string, args: object): Promise<void> {
  const asked = call(name, args);
  await send(page, asked);
  const answer = async () => (await transcript(page).innerText()).split(asked).at(-1);
  await expect.poll(answer, { timeout: MINUTE }).toContain("tool said: ");
  await expect(button(page, "Stop")).toHaveCount(0, { timeout: MINUTE });
}

/** The chat's cards, all of them open, as a person reads them. */
async function openCards(page: Page): Promise<string[]> {
  const shut = transcript(page).locator('.tv-head[aria-expanded="false"]');
  while ((await shut.count()) > 0) await shut.first().click();
  await expect(cards(page).filter({ hasText: "Reading…" })).toHaveCount(0, { timeout: MINUTE });
  return (await cards(page).allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
}

/** A page signed in for good, as a server that starts anew asks for no other sign-in. */
async function signedIn(realApp: RealApp): Promise<Page> {
  const owner = await realApp.open({ path: "/" });
  const code = (await codeToType(owner)).replace("-", "");
  const page = await realApp.open({ path: "/", hash: `#pair=${code}` });
  await expect(chatList(page)).toBeVisible({ timeout: MINUTE });
  await owner.close();
  return page;
}

async function show(page: Page, realApp: RealApp, chat: string): Promise<void> {
  await page.goto(`${realApp.origin}/?opened=${chat}#chat=${chat}`);
  await live(page);
}

/** The person signs in on another page, which sends them on with a code; that address is pasted here. */
async function pasteAddress(page: Page): Promise<void> {
  const elsewhere = page.getByRole("button", { name: "Use this device's browser" });
  const link = page.getByRole("link", { name: /Open the sign-in page/ });
  await expect(elsewhere.or(link).first()).toBeVisible({ timeout: MINUTE });
  if (await elsewhere.count()) await elsewhere.click();
  const asked = new URL((await link.getAttribute("href")) ?? "");
  const ended = new URL(asked.searchParams.get("redirect_uri") ?? "");
  ended.searchParams.set("code", "fake-code");
  ended.searchParams.set("state", asked.searchParams.get("state") ?? "");
  const box = page.getByRole("dialog").getByRole("textbox").last();
  await box.fill(ended.toString());
  await box.press("Enter");
}

otherTest.use({
  pi: true,
  seedWorkspace: {
    files: {
      "notes.txt": "milk\neggs\n",
      "sub/x.txt": "x",
      ".omp/skills/baking/SKILL.md":
        "---\nname: baking\ndescription: Bread and cakes\n---\nWarm the oven first.\n",
    },
    gitRepo: false,
  },
  serverEnv: {
    PATH: `${PROGRAMS}:${process.env.PATH}`,
    // A container has no sandbox to give Chrome.
    OMP_APP_BROWSER_PORT: "0",
    OMP_APP_BROWSER_NO_SANDBOX: "1",
  },
});
otherTest.setTimeout(6 * MINUTE);
otherTest.beforeAll(() => {
  mkdirSync(PROGRAMS, { recursive: true });
  const match = { path: { text: "notes.txt" }, lines: { text: "eggs\n" }, line_number: 2 };
  const rg = JSON.stringify({ type: "match", data: match });
  for (const [name, says] of Object.entries({ rg, fd: "x.txt" })) {
    writeFileSync(join(PROGRAMS, name), `#!/bin/sh\nprintf '%s\\n' '${says}'\n`);
    chmodSync(join(PROGRAMS, name), 0o755);
  }
});

otherTest(
  "a reply comes word by word and is stopped, also from a second window; what is said meanwhile, a pause and a restart",
  async ({ realApp, newChatOf }) => {
    realApp.allowProblem(/ERR_CONNECTION|WebSocket/);
    const page = await signedIn(realApp);
    const chat = await newChatOf("pi");
    await show(page, realApp, chat);

    await send(page, "stream_steady");
    await expect(transcript(page)).toContainText(STEADY, { timeout: MINUTE });
    await expect(button(page, "Stop")).toBeVisible();
    const other = await realApp.open({ path: "/" });
    await show(other, realApp, chat);
    await expect(transcript(other)).toContainText(STEADY, { timeout: MINUTE });
    await button(other, "Stop").click();
    for (const each of [page, other]) await said(each, "Stopped");
    await other.close();

    await send(page, "slow_tool 4");
    await expect(transcript(page)).toContainText("sleep 4", { timeout: MINUTE });
    await send(page, "waits for its turn", "Control+Enter");
    await send(page, "said meanwhile");
    const queued = page.getByRole("list", { name: "Queued messages" });
    await expect(queued).toContainText("said meanwhile", { timeout: MINUTE });
    await expect(queued).toContainText("waits for its turn");
    await said(page, /said meanwhile[\s\S]*pong[\s\S]*waits for its turn[\s\S]*pong/);
    await expect(queued).toHaveCount(0);

    await send(page, "slow_tool 2");
    await expect(transcript(page)).toContainText("sleep 2", { timeout: MINUTE });
    await button(page, "Pause").click();
    await expect(page.getByText("Agents pause at their next step")).toBeVisible({
      timeout: MINUTE,
    });
    await expect(transcript(page)).not.toContainText("tool said:");
    await button(page, "Resume").first().click();
    await said(page, "tool said: slow-tool-done");

    // A tool that is stopped says so in its card, and nothing else does.
    await send(page, call("bash", { command: "echo begun; sleep 60" }));
    await expect(cards(page).last()).toContainText(/begun\s*$/, { timeout: MINUTE });
    await button(page, "Stop").click();
    await expect(button(page, "Stop")).toHaveCount(0, { timeout: MINUTE });
    expect((await openCards(page)).at(-1)).toMatch(/begun Command aborted/);
    await expect(page.getByText("failed at")).toHaveCount(0);

    // The second one: no stopped command comes after it.
    const newest = /Steady line 0(?![\s\S]*Command aborted)/;
    await send(page, "stream_steady");
    await expect(transcript(page)).toContainText(newest, { timeout: MINUTE });
    await realApp.restartServer();
    await live(page);
    // What was written of the reply stays, and the chat goes on.
    await expect(transcript(page)).toContainText(newest, { timeout: MINUTE });
    await send(page, "and on");
    await said(page, /and on[\s\S]*pong/);
    await page.reload();
    await live(page);
    await expect(transcript(page)).toContainText(newest, { timeout: MINUTE });
  },
);

otherTest(
  "each tool has the card a person knows, and the same one once the page is loaded again",
  async ({ realApp, newChatOf }) => {
    writeFileSync(
      join(realApp.folder, "red.png"),
      png(64, 64, () => [200, 40, 40]),
    );
    const page = await realApp.open({ path: "/" });
    await show(page, realApp, await newChatOf("pi"));
    // A transcript holds only what is near what shows: here, all of it.
    await page.setViewportSize({ width: 1280, height: 6000 });
    const found = { responseId: "none", queryIndex: 0 };
    const tools: readonly (readonly [string, object, RegExp])[] = [
      ["read", { path: "notes.txt" }, /^read notes\.txt milk eggs/],
      ["write", { path: "new.ts", content: "const a = 1;\n" }, /^write new\.ts .*const a = 1;/],
      [
        "edit",
        { path: "notes.txt", edits: [{ oldText: "milk", newText: "oats" }] },
        /^edit notes\.txt \+1 −1 notes\.txt:1 -1 milk \+1 oats/,
      ],
      ["bash", { command: "echo no; exit 3" }, /^bash echo no; exit 3 .*exit 3 no .*wall/],
      ["grep", { pattern: "eggs", path: "." }, /^grep \/eggs\/ in \. .*notes\.txt/],
      ["find", { pattern: "*.txt", path: "sub" }, /^glob sub\/\*\.txt .*x\.txt/],
      ["ls", { path: "sub" }, /^read sub x\.txt/],
      ["web_search", { queries: ["trees", "birds"] }, /^web_search trees · birds 2 sources/],
      ["get_search_content", found, /^read what was found on the web/],
      ["thread_open", { title: "Look", kind: "task", text: "To do" }, /Opened thread/],
      ["shared_todos", { action: "add", title: "Buy milk" }, /Added "Buy milk" to the list/],
      ["subagent_stop", { id: "Nobody" }, /^subagent_stop Nobody .*No subagent is called "Nobody"/],
    ];
    for (const [name, args] of tools) await useTool(page, name, args);
    // The model sees a picture, and has no words of the tool's to repeat.
    await send(page, call("read", { path: "red.png" }));
    await said(page, /pong\s*$/);
    const drawn = await openCards(page);
    for (const [at, [, , card]] of tools.entries()) expect(drawn[at]).toMatch(card);
    expect(drawn.at(-1)).toMatch(/^read red\.png/);
    await expect(cards(page).last().locator("img")).toBeVisible();
    await page.reload();
    await live(page);
    await expect(cards(page)).toHaveCount(tools.length + 1, { timeout: MINUTE });
    expect(await openCards(page)).toEqual(drawn);

    // Its output shows while it runs.
    await send(page, call("bash", { command: "echo out; sleep 3; echo more" }));
    await expect(cards(page).last()).toContainText(/out\s*$/, { timeout: MINUTE });
    await expect(cards(page).last()).toContainText("more", { timeout: MINUTE });
  },
);

otherTest(
  "its agent works in the app's browser: each step in a card, the tab in the Browser panel until the chat's program ends",
  async ({ realApp }) => {
    const shop = createServer((request, response) => {
      response.setHeader("content-type", "text/html");
      if (request.url === "/grows") {
        // Whoever opens it is at work until it stands still.
        response.end(`<!doctype html><title>For the helper</title><script>
          const grows = setInterval(() => document.body.append(document.createElement("p")), 50);
          setTimeout(() => clearInterval(grows), 8_000);</script>`);
        return;
      }
      response.end(`<!doctype html><title>Tea</title><label>Which <input id="which"></label>
        <button onclick="document.title = 'Ordered ' + document.getElementById('which').value">Order</button>`);
    });
    await new Promise<void>((done) => shop.listen(0, "127.0.0.1", done));
    try {
      // Begun as a person does: only this page has the chat open.
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await button(page, "Runs on: omp").click();
      await page.getByRole("menuitemradio", { name: "pi", exact: true }).click();
      await expect(button(page, "Runs on: pi")).toBeVisible({ timeout: MINUTE });
      await live(page);
      await page.setViewportSize({ width: 1280, height: 3000 });
      const url = `http://127.0.0.1:${(shop.address() as AddressInfo).port}/`;
      await useTool(page, "browser_open", { url });
      const steps = [
        { do: "type", on: "#which", text: "green" },
        { do: "click", on: "text=Order" },
      ];
      await useTool(page, "browser_do", { steps });
      await send(page, call("browser_look", { as: "picture" }));
      await said(page, /pong\s*$/);
      const [opened, done] = await openCards(page);
      expect(opened).toMatch(
        /^browser_open http:\S+ .*Tab t1 in the app's browser: "Tea" .*textbox "Which" \[e\d+\]/,
      );
      expect(done).toMatch(
        /^browser_do type “green” into #which · click “Order” .*"Ordered green"/,
      );
      await expect(cards(page).last().locator("img")).toBeVisible();
      await panel(page, "Browser").click();
      const tab = beside(page).getByRole("tab", { name: "Ordered green" });
      await expect(tab).toBeVisible({ timeout: MINUTE });

      // A helper has a tab of its own beside the chat's for as long as it works.
      const task = call("browser_open", { url: `${url}grows` });
      await send(page, call("task", { tasks: [{ name: "Reader", task }] }));
      const helpers = beside(page).getByRole("tab", { name: "For the helper" });
      await expect(helpers).toBeVisible({ timeout: MINUTE });
      await expect(tab).toBeVisible();
      await said(page, /Background job completed\s*\[task\]\s*Reader[^[]*pong\s*$/);
      await expect(helpers).toHaveCount(0, { timeout: MINUTE });
      await expect(tab).toBeVisible();
      const report = transcript(page).locator(".tr-job-head");
      await report.click();
      await expect(transcript(page)).toContainText(`Tab t1 in the app's browser: "For the helper"`);

      // A chat that is shown is not stopped.
      await startNewChat(page);
      const row = chatList(page).getByRole("listitem").filter({ hasText: TITLE });
      await row.hover();
      await row.getByRole("button", { name: "More" }).click();
      await page.getByRole("menuitem", { name: "Stop chat" }).click();
      if ((await beside(page).count()) === 0) await panel(page, "Browser").click();
      await expect(
        beside(page).getByRole("region", { name: "Browser", exact: true }),
      ).toBeVisible();
      await expect(tab).toHaveCount(0, { timeout: MINUTE });
    } finally {
      shop.closeAllConnections();
      shop.close();
    }
  },
);

otherTest(
  "its to-do list, a background job and a helper are in the panels, stopped, written to and woken from there",
  async ({ realApp, newChatOf }) => {
    realApp.allowProblem(/ERR_CONNECTION|WebSocket/);
    const kinds = join(realApp.folder, ".omp/agents");
    mkdirSync(kinds, { recursive: true });
    const looker =
      "---\nname: looker\ndescription: Looks at things\ntools: [bash]\n---\nLook well.\n";
    writeFileSync(join(kinds, "looker.md"), looker);
    const page = await signedIn(realApp);
    await show(page, realApp, await newChatOf("pi"));
    const tasks = [{ subject: "Dig the hole" }, { subject: "Plant the tree" }];
    await send(page, call("todo", { action: "create", tasks }));
    await said(page, "tool said: Created #1");
    await send(page, call("todo", { action: "update", id: 1, status: "completed" }));
    await said(page, "tool said: Updated #1");
    const listed = async (): Promise<void> => {
      if ((await beside(page).count()) === 0) await panel(page, "Progress").click();
      await expect(beside(page)).toContainText(
        /1\/2 done[\s\S]*Dig the hole[\s\S]*Plant the tree/,
        {
          timeout: MINUTE,
        },
      );
    };
    await listed();
    await expect(chatRow(page, TITLE)).toBeVisible({ timeout: MINUTE });
    for (const each of ["one", "two"]) {
      await send(page, `${each} ${"word ".repeat(9000)}`);
      await expect(transcript(page).getByText("pong", { exact: true })).toHaveCount(
        each === "one" ? 1 : 2,
        { timeout: MINUTE },
      );
      await expect(button(page, "Stop")).toHaveCount(0, { timeout: MINUTE });
    }
    await send(page, "/compact the words");
    await said(page, "context compacted");
    await listed();
    await realApp.restartServer();
    await live(page);
    await listed();

    await send(page, call("bg_run", { name: "Long job", command: "echo begun; sleep 50" }));
    await said(page, "tool said: Started background task");
    await panel(page, "Jobs").click();
    await beside(page)
      .getByRole("button", { name: /^Long job/ })
      .click();
    await expect(beside(page)).toContainText(/Output\s*begun/, { timeout: MINUTE });
    await button(page, "Stop job").click();
    await expect(beside(page)).toContainText("Canceled", { timeout: MINUTE });
    // Its end is a line of the chat, as any background job's.
    await said(page, /Background job cancelled\s*\[bash\]\s*Long job[\s\S]*pong\s*$/);

    const helper = (task: string, of: object = {}) => call("task", { tasks: [{ task, ...of }] });
    const helpers = chatList(page).getByRole("list", { name: /^Subagents of/ });
    const log = page.getByRole("region", { name: /'s transcript$/ });
    await send(page, helper("slow_tool 9 and look", { agent: "looker" }));
    // The chat's turn is over while its helper works.
    await said(page, "tool said: Started SlowTool9And.");
    await chatList(page)
      .getByRole("button", { name: /^\d+ subagents?(,|$)/ })
      .click({ timeout: MINUTE });
    await helpers.getByRole("button", { name: /^slow_tool 9/ }).click({ timeout: MINUTE });
    await expect(log).toContainText("sleep 9", { timeout: MINUTE });
    const box = page.getByRole("textbox", { name: /^Message slow_tool 9/ });
    await box.fill("and wrap up");
    await box.press("Enter");
    await expect(log).toContainText(/and wrap up[\s\S]*pong/, { timeout: MINUTE });
    await page.goBack();
    // What it found is a line of the chat, which goes on with it by itself.
    const found = transcript(page).getByText(/Background job completed\s*\[task\]\s*SlowTool9And/);
    await expect(found).toHaveCount(1, { timeout: MINUTE });
    await said(page, /SlowTool9And[^[]*pong\s*$/);
    expect((await openCards(page)).at(-1)).toMatch(
      /^task looker.* looker slow_tool 9 and look SlowTool9And ↗ started slow_tool 9/,
    );
    // It is done, and goes on with a message.
    await helpers.getByRole("button", { name: /^slow_tool 9/ }).click({ timeout: MINUTE });
    await box.fill("and once more");
    await box.press("Enter");
    await expect(log).toContainText(/and once more[\s\S]*pong/, { timeout: MINUTE });
    await page.goBack();
    await expect(found).toHaveCount(2, { timeout: MINUTE });
    await panel(page, "Subagents").click();
    await expect(beside(page)).toContainText(/slow_tool 9 and look\s*looker\s*·\s*Finished/);

    await send(page, helper("slow_tool 40 and look"));
    // As a job of the chat's it opens too.
    await panel(page, "Jobs").click();
    await beside(page)
      .getByRole("button", { name: /^SlowTool40And: task, running/ })
      .click({ timeout: MINUTE });
    await expect(log).toContainText("sleep 40", { timeout: MINUTE });
    await button(page, "Stop").click();
    await expect(log).toContainText("Stopped", { timeout: MINUTE });
    await page.goBack();
    const stopped = /Background job stopped\s*\[task\]\s*SlowTool40And[^[]*pong\s*$/;
    await said(page, stopped);
    await page.reload();
    await live(page);
    await said(page, stopped);
    expect((await openCards(page)).at(-1)).toMatch(/^task .*SlowTool40And ↗ started slow_tool 40/);
  },
);

otherTest(
  "pictures, files and long texts are sent along; commands, a skill, going back, the model, the chat's name and its numbers",
  async ({ realApp, newChatOf }) => {
    const page = await realApp.open({ path: "/" });
    await show(page, realApp, await newChatOf("pi"));
    const picker = page.getByLabel("Files to attach");
    const attached = page.getByRole("list", { name: "Attachments" }).getByRole("listitem");
    // Larger than a model takes.
    const large = png(3000, 2600, (x, y) => [(x * 7) & 255, (y * 5) & 255, 40]);
    await picker.setInputFiles([
      { name: "red.png", mimeType: "image/png", buffer: large },
      { name: "a list.txt", mimeType: "text/plain", buffer: Buffer.from("bread and butter") },
    ]);
    await expect(attached).toHaveCount(2, { timeout: MINUTE });
    await send(page, "count_images");
    await said(page, "images: 1");
    await expect(transcript(page)).toContainText("a list.txt");
    await expect(transcript(page).locator("img").first()).toBeVisible();

    await send(page, "!echo from the shell; exit 2");
    await said(page, /from the shell[\s\S]*exit 2/);

    await messageBox(page).pressSequentially("/");
    const commands = page.getByRole("listbox", { name: "Commands" });
    await expect(commands).toContainText(/\/compact[\s\S]*\/skill:baking[\s\S]*Bread and cakes/, {
      timeout: MINUTE,
    });
    await send(page, "/skill:baking a loaf");
    await said(page, /\/skill:baking a loaf[\s\S]*pong/);
    await useTool(page, "read", { path: "skill://baking" });
    await said(page, /tool said: [\s\S]*Warm the oven first/);

    await send(page, `${"many words ".repeat(400)}first of all`);
    await said(page, /first of all[\s\S]*pong/);
    await transcript(page).getByText("first of all").hover();
    await button(page, "Edit this message").last().click();
    await expect(messageBox(page)).toHaveValue(/first of all$/, { timeout: MINUTE });
    await expect(transcript(page)).not.toContainText("first of all");
    await send(page, "second thoughts");
    await said(page, /second thoughts[\s\S]*pong/);

    await button(page, /^Model: /).click();
    await page
      .getByRole("option", { name: /^other/ })
      .first()
      .click();
    await button(page, /^Thinking: /).click();
    await page
      .getByRole("option", { name: "high" })
      .or(page.getByRole("menuitemradio", { name: "high" }))
      .first()
      .click();
    await expect(button(page, "Thinking: high")).toBeVisible({ timeout: MINUTE });
    await page.keyboard.press("Escape");
    await send(page, "with more thought");
    await said(page, /with more thought[\s\S]*pong/);

    await panel(page, "Usage").click();
    await button(page, "Tokens and messages").click({ timeout: MINUTE });
    await expect(page.getByRole("group", { name: "Entire chat", exact: true })).toContainText(
      /Replies\s*[4-9]/,
      { timeout: MINUTE },
    );
    await page.reload();
    await live(page);
    await expect(button(page, "Thinking: high")).toBeVisible({ timeout: MINUTE });
    await said(page, /second thoughts[\s\S]*with more thought[\s\S]*pong/);
    await expect(transcript(page)).not.toContainText("first of all");
  },
);

otherTest(
  "a chat that is summed up says so as the summary is there, not only with the next message",
  async ({ realApp, newChatOf }) => {
    const page = await realApp.open({ path: "/" });
    await show(page, realApp, await newChatOf("pi"));
    // A summary of these takes some seconds: the page has read the chat for the last time after the reply by then.
    for (const each of ["one", "two", "three"]) {
      await send(page, `slow_summary ${"word ".repeat(9000)}${each}`);
      await said(page, new RegExp(`word ${each}[\\s\\S]*pong`));
    }
    await send(page, "/compact the words");
    await expect(transcript(page)).toContainText("context compacted", { timeout: 20_000 });
  },
);

otherTest(
  "a side question is answered beside the chat and not in it, with a follow-up, and is there again after a reload",
  async ({ realApp, newChatOf }) => {
    const page = await realApp.open({ path: "/" });
    await show(page, realApp, await newChatOf("pi"));
    await send(page, "hello");
    await said(page, "pong");
    await send(page, "/btw What is this about?");
    const topic = beside(page).getByRole("region", { name: "Side question" });
    const answers = topic.getByRole("article");
    await expect(answers).toContainText(/What is this about\?[\s\S]*pong/, { timeout: MINUTE });
    const field = beside(page).getByRole("textbox", { name: "Follow-up question" });
    await field.fill("Say more.");
    await field.press("Enter");
    await expect(answers.last()).toContainText(/Say more\.[\s\S]*pong/, { timeout: MINUTE });
    await expect(transcript(page)).not.toContainText("What is this about?");
    await panel(page, "Side questions").click();
    await expect(topic).toHaveCount(0);
    await page.reload();
    await live(page);
    await panel(page, "Side questions").click();
    await expect(answers).toHaveCount(2, { timeout: MINUTE });
  },
);

otherTest(
  "a saved secret is used and never shown; an MCP server asks for its sign-in, then its tool answers",
  async ({ realApp, newChatOf }) => {
    const server = await startFakeOAuthMcp();
    try {
      // The made-up model's settings leave out what lies in the agent folder, the servers with it.
      await enableNativeSkills(realApp.agentDir);
      const mcpServers = { garden: { type: "http", url: server.url } };
      writeFileSync(realApp.mcpConfigPath, JSON.stringify({ mcpServers }));
      const page = await realApp.open({ path: "/" });
      await show(page, realApp, await newChatOf("pi"));
      await send(page, "system_has Changing the direction of a project");
      await said(page, "system has it");

      const secret = "sk-test-0123456789abcdef";
      await button(page, "Add secret").click();
      const dialog = page.getByRole("dialog", { name: "Add secret" });
      await dialog.getByLabel("Name", { exact: true }).fill("API_KEY");
      await dialog.getByLabel("Value", { exact: true }).fill(secret);
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(dialog).toHaveCount(0);
      const held = await messageBox(page).inputValue();
      await send(page, call("bash", { command: `echo 'it is ${held}'; printf '${held}' | wc -c` }));
      await said(page, /tool said: it is .*APIKEY\s*24/);
      expect((await openCards(page)).at(-1)).toContain("24");
      await expect(page.locator("body")).not.toContainText(secret);

      const asks = page.getByText("The MCP server garden wants you to sign in");
      await expect(asks).toBeVisible({ timeout: MINUTE });
      await button(page, "Sign in").first().click();
      await pasteAddress(page);
      await expect(asks).toHaveCount(0, { timeout: MINUTE });
      await send(page, call("tool_search", { query: "echo" }));
      await said(page, "tool said: Loaded 1 tool");
      expect((await openCards(page)).at(-1)).toMatch(/^tool_search echo query echo Loaded 1 tool/);
      await send(page, call("mcp__garden_echo", {}));
      await said(page, "tool said: made-up answer");
      await page.reload();
      await live(page);
      await expect(cards(page)).toHaveCount(3, { timeout: MINUTE });
      expect((await openCards(page)).at(-1)).toBe("mcp__garden_echo made-up answer");
      await expect(page.locator("body")).not.toContainText(secret);
    } finally {
      await server.close();
    }
  },
);

otherTest(
  "a refused request says why in words, and what can be done",
  async ({ realApp, newChatOf }) => {
    const page = await realApp.open({ path: "/" });
    await show(page, realApp, await newChatOf("pi"));
    const alert = transcript(page).getByRole("alert").last();
    await send(page, refused(400, { message: "It was wrong", type: "invalid_request_error" }));
    await expect(alert).toContainText("400 It was wrong (invalid_request_error)", {
      timeout: MINUTE,
    });
    await button(page, "Retry").click();
    await expect(alert).toContainText("The request failed 2 times", { timeout: MINUTE });

    await send(page, "retry_failure_probe");
    await expect(page.getByText("Retrying, attempt 1 of 3")).toBeVisible({ timeout: MINUTE });
    await expect(alert).toContainText("503 fake provider retry failure (server_error)", {
      timeout: MINUTE,
    });

    await send(page, refused(404, { message: "No such model", code: "model_not_found" }));
    await expect(alert).toContainText("Select another model to continue.", { timeout: MINUTE });
    await expect(alert.getByRole("button", { name: "Switch model" })).toBeVisible();

    const long = "This model's maximum context length is 1000 tokens. However, you sent 5000.";
    await send(page, refused(400, { message: long, code: "context_length_exceeded" }));
    await expect(alert).toContainText("This chat is too long for Made up", { timeout: MINUTE });

    const limit = { message: "You have hit your usage limit.", type: "usage_limit_reached" };
    await send(page, refused(429, limit, { "retry-after": "7200" }));
    await expect(alert).toContainText("The limit of your Made up account is used up.", {
      timeout: MINUTE,
    });
    await expect(alert).toContainText(
      /Continues automatically at .*Continue now.*Do not continue/s,
      {
        timeout: MINUTE,
      },
    );
    await expect(alert).not.toContainText("retry-after");
    await page.reload();
    await live(page);
    await expect(alert).toContainText("Continues automatically at", { timeout: MINUTE });
  },
);

otherTest.describe("with a sign-in that ran out", () => {
  otherTest.use({ pi: { signIn: true } });

  otherTest(
    "says that the account is signed out, and goes on once the person signed in from there",
    async ({ realApp, newChatOf }) => {
      const kept = join(realApp.agentDir, "../home/.pi/agent");
      mkdirSync(kept, { recursive: true });
      const spent = { type: "oauth", access: "old", refresh: "spent", expires: 1 };
      writeFileSync(join(kept, "auth.json"), JSON.stringify({ fake: spent }));
      const page = await realApp.open({ path: "/" });
      await show(page, realApp, await newChatOf("pi"));
      await send(page, "hello");
      await said(page, "Made up account is signed out");
      await transcript(page).getByRole("button", { name: "Sign in", exact: true }).click();
      const box = page.getByRole("dialog").getByRole("textbox").last();
      await box.fill("a-code", { timeout: MINUTE });
      await box.press("Enter");
      await said(page, "pong");
      await expect(transcript(page).getByRole("button", { name: "Sign in" })).toHaveCount(0);
    },
  );
});
