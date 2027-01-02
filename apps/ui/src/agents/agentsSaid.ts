/** How many subagents the chat has, and how many run: "2 subagents running", "1 of 3 subagents running", "3 subagents". */
export function agentsSaid(running: number, total: number): string {
  const said = `${total} ${total === 1 ? "subagent" : "subagents"}`;
  if (running === 0) return said;
  return running === total ? `${said} running` : `${running} of ${said} running`;
}

/** What stands for the list of a chat that shows no subagents. `known`: it has none, and is not only still to be read. */
export const noAgentsSaid = (known: boolean): string =>
  known
    ? "No subagents in this chat yet. The chat starts them itself, each for a piece of its work."
    : "Loading the subagents…";
