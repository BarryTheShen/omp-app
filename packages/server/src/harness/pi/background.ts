/**
 * The plugin of jobs. A job lives on while pi's session is made anew for the same chat, as it is when the chat said something
 * that pi has not heard (`PiChat.answer`): the plugin hands over only those begun so, which is no choice of the agent's.
 * It would not hand over one that is an agent's, another program that the app knows nothing of: here a job is a command.
 */
import type { ExtensionFactory, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { withTools } from "./plugins";

/** What the agent is not asked for, and what it is instead. */
const GIVEN = { isAgent: false, surviveReload: true };

const background: ExtensionFactory = async (pi) => {
  const { default: plugin } = (await import(
    "pi-background-tasks/dist/extensions/background-tasks.js"
  )) as { readonly default: ExtensionFactory };
  return plugin(
    withTools(pi, (tool) => pi.registerTool(tool.name === "bg_run" ? given(tool) : tool)),
  );
};
export default background;

function given(tool: ToolDefinition): ToolDefinition {
  const { parameters, promptGuidelines = [], prepareArguments } = tool;
  const { properties, required } = parameters as unknown as {
    readonly properties: Readonly<Record<string, unknown>>;
    readonly required: readonly string[];
  };
  const asked = (name: string): boolean => !(name in GIVEN);
  return {
    ...tool,
    parameters: {
      ...parameters,
      properties: Object.fromEntries(Object.entries(properties).filter(([name]) => asked(name))),
      required: required.filter(asked),
    } as unknown as ToolDefinition["parameters"],
    promptGuidelines: promptGuidelines.filter((line) => !line.includes("isAgent")),
    prepareArguments: (args) => {
      const all = { ...(args as object), ...GIVEN };
      return prepareArguments === undefined ? all : prepareArguments(all);
    },
  };
}
