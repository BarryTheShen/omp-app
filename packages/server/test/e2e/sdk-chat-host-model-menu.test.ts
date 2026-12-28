/**
 * The chat host's `get_model_menu`, end to end on real omp with the fake model provider: the models the chat's model
 * menu lists, each provider's newest first, and omp's own history of the models used most recently. Runs from source
 * and compiled (`sdk-chat-host-harness.ts`).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { chatHostChats, PROGRAMS, realTest } from "./sdk-chat-host-harness";

const chats = chatHostChats();
afterEach(() => chats.stopAll(), 60_000);

describe("the chat host's model menu", () => {
  for (const program of PROGRAMS) {
    const programTest = program.command === undefined ? test.skip : realTest;
    const command = program.command ?? [];

    programTest(
      `${program.name}: lists each provider's newest models first, and the models switched to, newest first`,
      async () => {
        const chat = await chats.start(command);
        await chat.client.hello;
        const first = await chat.client.request("get_model_menu", {});
        const ids = first.models.map((model) => `${model.provider}/${model.modelId}`);
        // A newer version of a model comes before an older one; models without a version come after those with one.
        const at = (id: string) => ids.indexOf(`fake/${id}`);
        expect(at("claude-fable-5")).toBeGreaterThanOrEqual(0);
        expect(at("claude-fable-5")).toBeLessThan(at("claude-3-5-sonnet-20240620"));
        expect(at("claude-3-5-sonnet-20240620")).toBeLessThan(at("claude-3-haiku-20240307"));
        expect(at("claude-3-haiku-20240307")).toBeLessThan(at("fake-model"));
        expect(first.models.find((model) => model.modelId === "claude-fable-5")?.name).toBe(
          "Claude Fable 5",
        );

        // Each switch goes to the front of omp's history, and the menu lists it so.
        await chat.client.request("set_model", {
          provider: "fake",
          modelId: "claude-3-haiku-20240307",
        });
        // omp stamps each switch in whole seconds in its own database (`agent-storage.ts`, `strftime('%s','now')`),
        // a clock this test cannot set: two switches in one second tie, so the second waits for the next second.
        await Bun.sleep(1_100);
        await chat.client.request("set_model", { provider: "fake", modelId: "claude-fable-5" });
        const after = await chat.client.request("get_model_menu", {});
        expect(after.recent.slice(0, 2)).toEqual([
          "fake/claude-fable-5",
          "fake/claude-3-haiku-20240307",
        ]);
        // Recent names only models the menu lists.
        for (const key of after.recent) expect(ids).toContain(key);
      },
      60_000,
    );

    programTest(
      `${program.name}: opened while a provider is slow to list its models, it holds up neither Stop nor the rest`,
      async () => {
        const { promise: asked, resolve: ask } = Promise.withResolvers<void>();
        const { promise: listed, resolve: list } = Promise.withResolvers<void>();
        const provider = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          idleTimeout: 0,
          fetch: async () => {
            ask();
            await listed;
            return Response.json({ data: [{ id: "late-model" }] });
          },
        });
        try {
          const folders = await chats.prepare();
          await appendFile(
            join(folders.agentDir, "models.yml"),
            [
              "  slow:",
              `    baseUrl: http://127.0.0.1:${provider.port}/v1`,
              "    auth: none",
              "    api: openai-completions",
              "    discovery: { type: openai-models-list, timeoutMs: 10000 }",
              "",
            ].join("\n"),
          );
          const chat = await chats.start(command, { folders });
          await chat.client.hello;
          await asked;
          let shown = false;
          const menu = chat.client.request("get_model_menu", {}).finally(() => {
            shown = true;
          });
          await chat.client.request("abort", {});
          expect(shown).toBe(false);
          list();
          expect((await menu).models).toContainEqual(
            expect.objectContaining({ provider: "slow", modelId: "late-model" }),
          );
        } finally {
          list();
          void provider.stop(true);
        }
      },
      60_000,
    );
  }
});
