import type { Locator } from "@playwright/test";
import { expect, realTest } from "./real-omp";

/** What was set in a figure far up a chat is there again on the way back to it (`visuals/usedCards.ts`). */

const BEGAN = Date.now() - 3_600_000;
const message = (role: "user" | "assistant", text: string, at: number) => ({
  type: "message",
  message: {
    role,
    content: [{ type: "text", text }],
    timestamp: BEGAN + at * 1_000,
    ...(role === "assistant" ? { stopReason: "stop" } : {}),
  },
});

const CARD = [
  "As [the docs][1] say:",
  `\`\`\`ui
const [days, setDays] = useState(3);
const [to, setTo] = useState("");

<Card title="A trip">
  <Slider label="Days" value={days} min={1} max={9} onChange={setDays} />
  <Input label="Where to?" value={to} onChange={setTo} />
  <Text>{days + " days in " + (to || "nowhere")}</Text>
</Card>
\`\`\``,
  "More in [them][1].",
  "[1]: https://example.com/docs",
].join("\n\n");
const answer = (n: number): string =>
  Array.from({ length: 12 }, (_, line) => `Answer ${n}, line ${line + 1} of twelve`).join("\n\n");

realTest.use({
  seedEntries: {
    entries: [
      message("user", "Plan a trip", 0),
      message("assistant", CARD, 1),
      ...Array.from({ length: 40 }, (_, n) => [
        message("user", `Question ${n + 1}`, 2 * n + 2),
        message("assistant", answer(n + 1), 2 * n + 3),
      ]).flat(),
    ],
  },
});

realTest(
  "a card keeps what was set in it while the chat is read elsewhere, and a link by reference works beside it",
  async ({ realApp }) => {
    const page = await realApp.open({ path: "/" });
    await page
      .getByRole("navigation", { name: "Chats" })
      .getByRole("button", { name: "Plan a trip" })
      .click();
    const transcript = page.getByRole("region", { name: "Transcript" });
    const last = transcript.getByText("Answer 40, line 12 of twelve");
    await expect(last).toBeInViewport({ timeout: 60_000 });
    const wheel = async (by: number, until: Locator): Promise<void> => {
      await transcript.hover();
      await expect(async () => {
        await page.mouse.wheel(0, by);
        await expect(until).toBeInViewport({ timeout: 300 });
      }).toPass({ timeout: 60_000 });
    };
    const card = transcript.locator(".vu-card").filter({ hasText: "A trip" });
    const days = card.locator('input[type="range"]');
    const to = card.getByRole("textbox", { name: "Where to?" });

    await wheel(-3_000, card);
    await days.fill("7");
    await to.fill("the lake");
    await expect(card).toContainText("7 days in the lake");
    for (const name of ["the docs", "them"])
      await expect(transcript.getByRole("link", { name, exact: true })).toHaveAttribute(
        "href",
        "https://example.com/docs",
      );

    await wheel(3_000, last);
    await expect(card).toHaveCount(0);
    await wheel(-3_000, card);
    await expect(card).toContainText("7 days in the lake");
    await expect(to).toHaveValue("the lake");
    // Its program goes on from there.
    await days.fill("8");
    await expect(card).toContainText("8 days in the lake");
    expect(realApp.problems).toEqual([]);
  },
);
