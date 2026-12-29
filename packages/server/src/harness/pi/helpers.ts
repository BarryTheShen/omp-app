/**
 * What a pi chat's agent has for its helpers: it starts them, writes to them and stops them, by omp's names for these where
 * omp has one. None of these waits: a helper works on beside the chat, and what it found comes to the chat by itself
 * (`helper-chats.ts`). A helper has none of them, and so starts none of its own.
 */
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { HELPER } from "./helper";
import type { HelperChats, Task } from "./helper-chats";

const words = (description: string) => ({ type: "string", minLength: 1, description });
const fields = (properties: object, required: readonly string[]) =>
  ({
    type: "object",
    additionalProperties: false,
    properties,
    required,
  }) as unknown as ToolDefinition["parameters"];

const TASKS = fields(
  {
    tasks: {
      type: "array",
      minItems: 1,
      items: fields(
        {
          task: words(
            "What it is to do. It knows nothing of this chat: say the goal, the paths, and what you want back. The user sees it by the first line",
          ),
          name: words("What it is called, in a word or two; left out: made from the task"),
          model: words("provider/model, where the user names one; left out: this chat's"),
          cwd: words("The folder it works in; left out: this chat's"),
        },
        ["task"],
      ),
    },
    context: words("What all of them have to know; each reads it after its own task"),
  },
  ["tasks"],
);

const ID = words("The helper's id, as task gave it");

const said = (text: string, details: object = {}) => ({
  content: [{ type: "text" as const, text }],
  details,
});

export function registerHelperTools(pi: ExtensionAPI, helpers: HelperChats): void {
  pi.registerTool({
    name: "task",
    label: "Task",
    description:
      "Start helpers that work beside you, each on one task, in a chat of its own that the user can watch. A helper has your tools for files, commands, the web, the browser (in tabs of its own) and the user's MCP servers, and is told what the user wrote for their chats, skills too. The call answers at once with their ids. What each found comes to you by itself, as a message with a <task-result>: do not wait, sleep or look for it. Go on with other work, or end your turn when you have none.",
    parameters: TASKS,
    execute: async (call, params) => {
      const { tasks, context } = params as {
        readonly tasks: readonly Task[];
        readonly context?: string;
      };
      const started = await helpers.start(call, tasks, context);
      const ids = started.map(({ id }) => id);
      return said(
        `Started ${ids.join(", ")}. What each found comes to you by itself: go on with other work, or end your turn when you have none.`,
        {
          results: [],
          // The card stays as it is: how each goes on is told elsewhere.
          progress: started.map(({ id, title }) => ({
            id,
            agent: HELPER,
            agentSource: "bundled",
            status: "started",
            description: title,
          })),
          async: { state: "running", jobId: ids.join(", "), type: "task" },
        },
      );
    },
  });
  pi.registerTool({
    name: "helper_tell",
    label: "Tell a helper",
    description:
      "Write to a helper. One that works reads it at its next step; one that has ended goes on with it, with all it knew, and what it comes to is told to you as before.",
    parameters: fields({ id: ID, message: words("What you say to it") }, ["id", "message"]),
    execute: async (_call, params) => {
      const { id, message } = params as { readonly id: string; readonly message: string };
      const works = await helpers.tell(id, message);
      return said(works ? `${id} reads it at its next step.` : `${id} works again.`);
    },
  });
  pi.registerTool({
    name: "helper_stop",
    label: "Stop a helper",
    description: "Stop a helper that works. helper_tell has it go on.",
    parameters: fields({ id: ID }, ["id"]),
    execute: async (_call, params) => {
      const { id } = params as { readonly id: string };
      if (await helpers.stop(id, true)) return said(`${id} is stopped.`);
      await helpers.known(id);
      throw new Error(`${id} does not work any more.`);
    },
  });
}
