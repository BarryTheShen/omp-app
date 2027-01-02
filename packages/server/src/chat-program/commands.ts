/**
 * What a person can type after a `/` in a chat of a harness that is not omp, whose own commands are not there: `/compact`,
 * where the harness can sum a chat up, and one for each of the person's skills, by omp's name for it (`/skill:<name>`),
 * which goes to the model (`for-model.ts`). Any other message that begins so is one like any other.
 */
import type { ChatHostCommand, ChatHostMethod } from "@omp-app/contracts/chat-host";
import type { ChatMethods } from "./frame";
import type { Skill } from "./instructions";
import { isMcpCommand, NO_MCP_COMMAND } from "./mcp";
import { TURNS_METHODS } from "./turns";

/** What every chat's program answers, whatever its harness. */
export const PROGRAM_METHODS = [
  ...TURNS_METHODS,
  "get_available_commands",
  "leave_notice",
  "sum_up_for_another",
] as const satisfies readonly ChatHostMethod[];

const COMPACT = /^\s*\/compact(?:\s+(.*?))?\s*$/s;

/** `methods`, with the commands: they are listed, and one that is typed is done. `failed` hears why one was not. */
export function withCommands(
  methods: ChatMethods & Required<Pick<ChatMethods, "prompt">>,
  skills: readonly Skill[],
  failed: (reason: string) => void,
): ChatMethods {
  const { prompt, compact } = methods;
  const commands: readonly ChatHostCommand[] = [
    ...(compact === undefined
      ? []
      : [
          {
            name: "compact",
            description: "Summarize the chat to free space in the context",
            input: { hint: "[what to keep]" },
            source: "builtin" as const,
          },
        ]),
    ...skills.map(({ name, description }) => ({
      name: `skill:${name}`,
      description,
      source: "skill" as const,
    })),
  ];
  return {
    ...methods,
    get_available_commands: async () => ({ commands }),
    prompt: async (said, call) => {
      // A model that is sent it would make something up.
      if (isMcpCommand(said.text)) throw new Error(NO_MCP_COMMAND);
      const typed = COMPACT.exec(said.text);
      if (typed === null || compact === undefined) return prompt(said, call);
      const [, customInstructions] = typed;
      // It takes a while, which the chat shows, and what is said meanwhile waits for it there.
      compact(customInstructions ? { customInstructions } : {}, call).catch((error: Error) => {
        // One that was stopped is no failure to tell of: the notice stood at the chat's end from then on.
        if (error.name !== "AbortError") failed(`Could not summarize the chat. ${error.message}`);
      });
      return { resultFollows: false };
    },
  };
}
