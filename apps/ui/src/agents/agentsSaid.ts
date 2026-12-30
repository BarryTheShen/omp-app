/** How many subagents the chat has, and how many run: "2 subagents running", "1 of 3 subagents running", "3 subagents". */
export function agentsSaid(running: number, total: number): string {
  const said = `${total} ${total === 1 ? "subagent" : "subagents"}`;
  if (running === 0) return said;
  return running === total ? `${said} running` : `${running} of ${said} running`;
}

/** What stands for the list of a chat that shows no subagents. `unread`: null until its first read of them is through. */
export const noAgentsSaid = (unread: number | null): string =>
  unread === null
    ? "Reading the subagents…"
    : "No subagents in this chat yet. omp starts them with its task tool.";
