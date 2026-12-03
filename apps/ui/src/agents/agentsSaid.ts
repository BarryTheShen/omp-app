/** How many subagents the chat has, and how many run: "2 agents running", "1 of 3 agents running", "3 agents". */
export function agentsSaid(running: number, total: number): string {
  const agents = total === 1 ? "agent" : "agents";
  if (running === 0) return `${total} ${agents}`;
  return running === total ? `${total} ${agents} running` : `${running} of ${total} agents running`;
}
