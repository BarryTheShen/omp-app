import { useEffect, useSyncExternalStore } from "react";
import { deviceKeeper } from "../chat/drafts";
import { AgentBoxes, type AgentBoxState } from "./agentBox";

export const agentBoxes = new AgentBoxes(deviceKeeper);

export function useAgentBox(agent: string): AgentBoxState {
  useEffect(() => agentBoxes.open(agent), [agent]);
  return useSyncExternalStore(agentBoxes.subscribe, () => agentBoxes.of(agent));
}
