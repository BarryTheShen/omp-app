/**
 * What a pi chat's agent has for its helpers: it starts them, writes to them and stops them, by omp's names for these where
 * omp has one. None of these waits: a helper works on beside the chat, and what it found comes to the chat by itself
 * (`helper-chats.ts`). A helper has none of them, and so starts none of its own.
 */
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { HelperKind } from "../../chat-program/helper-kinds";
import type { HelperChats, Task } from "./helper-chats";

const words = (description: string) => ({ type: "string", minLength: 1, description });
const fields = (properties: object, required: readonly string[]) =>
  ({
    type: "object",
    additionalProperties: false,
    properties,
    required,
  }) as unknown as ToolDefinition["parameters"];

/** `kinds`: whether there are any to choose from. */
const tasks = (kinds: boolean) =>
  fields(
    {
      tasks: {
        type: "array",
        minItems: 1,
        items: fields(
          {
            ...(kinds && {
              agent: words("Its kind, by name; left out: a subagent as described above"),
            }),
            task: words(
              "What it is to do. It knows nothing of this chat: say the goal, the paths, and what you want back. The user sees it by the first line",
            ),
            name: words("What it is called, in a word or two; left out: made from the task"),
            model: words(
              `provider/model, where the user names one; left out: ${kinds ? "its kind's, or " : ""}this chat's`,
            ),
            cwd: words("The folder it works in; left out: this chat's"),
          },
          ["task"],
        ),
      },
      context: words("What all of them have to know; each reads it after its own task"),
    },
    ["tasks"],
  );

const START =
  "Start subagents that work beside you, each on one task, in a chat of its own that the user can watch. A subagent has your tools for files, commands, the web, the browser (in tabs of its own) and the user's MCP servers, and is told what the user wrote for their chats, skills too. The call answers at once with their ids. What each found comes to you by itself, as a message with a <task-result>: do not wait, sleep or look for it. Go on with other work, or end your turn when you have none.";

/** What the agent chooses a kind by. */
const listed = (kinds: readonly HelperKind[]): string =>
  kinds.length === 0
    ? ""
    : `\n\nThe user wrote kinds of subagents, each with instructions, a model and tools of its own. Name the one that fits as the task's \`agent\`:\n${kinds
        .map(({ name, description }) => `- ${name}: ${description}`)
        .join("\n")}`;

const ID = words("The subagent's id, as task gave it");

const said = (text: string, details: object = {}) => ({
  content: [{ type: "text" as const, text }],
  details,
});

export function registerHelperTools(
  pi: ExtensionAPI,
  helpers: HelperChats,
  kinds: readonly HelperKind[],
): void {
  pi.registerTool({
    name: "task",
    label: "Task",
    description: `${START}${listed(kinds)}`,
    parameters: tasks(kinds.length > 0),
    execute: async (call, params) => {
      const { tasks, context } = params as {
        readonly tasks: readonly Task[];
        readonly context?: string;
      };
      const started = await helpers.start(call, tasks, context);
      const ids = started.map(({ id }) => id);
      const without = started.flatMap(({ id, agent, without }) =>
        without === undefined
          ? []
          : `\n${id} asks this chat's model: the user is signed in to none that ${agent} is to have (${without.join(", ")}).`,
      );
      return said(
        `Started ${ids.join(", ")}. What each found comes to you by itself: go on with other work, or end your turn when you have none.${without.join("")}`,
        {
          results: [],
          // The card stays as it is: how each goes on is told elsewhere.
          progress: started.map(({ id, title, agent, agentSource }) => ({
            id,
            agent,
            agentSource,
            status: "started",
            description: title,
          })),
          async: { state: "running", jobId: ids.join(", "), type: "task" },
        },
      );
    },
  });
  pi.registerTool({
    name: "subagent_tell",
    label: "Tell a subagent",
    description:
      "Write to a subagent. One that works reads it at its next step; one that has ended goes on with it, with all it knew, and what it comes to is told to you as before.",
    parameters: fields({ id: ID, message: words("What you say to it") }, ["id", "message"]),
    execute: async (_call, params) => {
      const { id, message } = params as { readonly id: string; readonly message: string };
      const works = await helpers.tell(id, message);
      return said(works ? `${id} reads it at its next step.` : `${id} works again.`);
    },
  });
  pi.registerTool({
    name: "subagent_stop",
    label: "Stop a subagent",
    description: "Stop a subagent that works. subagent_tell has it go on.",
    parameters: fields({ id: ID }, ["id"]),
    execute: async (_call, params) => {
      const { id } = params as { readonly id: string };
      if (await helpers.stop(id, true)) return said(`${id} is stopped.`);
      await helpers.known(id);
      throw new Error(`${id} does not work any more.`);
    },
  });
}
