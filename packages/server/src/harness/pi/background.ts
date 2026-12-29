/**
 * The plugin of jobs. A job lives on while pi's session is made anew for the same chat, as it is when the chat said something
 * that pi has not heard (`PiChat.answer`): the plugin hands over only those begun so, which is no choice of the agent's.
 * It would not hand over one that is an agent's, another program that the app knows nothing of: here a job is a command.
 */
import type { ExtensionFactory, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { without, withTools } from "./plugins";

/** What the agent is not asked for, and what it is instead. */
const GIVEN = { isAgent: false, surviveReload: true };

const background: ExtensionFactory = async (pi) => {
  const { default: plugin } = (await import(
    "pi-background-tasks/dist/extensions/background-tasks.js"
  )) as { readonly default: ExtensionFactory };
  return plugin(
    withTools(pi, (tool) => pi.registerTool(tool.name === "bg_run" ? aCommand(tool) : tool)),
  );
};
export default background;

const aCommand = (tool: ToolDefinition): ToolDefinition => ({
  ...without(tool, Object.keys(GIVEN), GIVEN),
  promptGuidelines: tool.promptGuidelines?.filter((line) => !line.includes("isAgent")),
});
