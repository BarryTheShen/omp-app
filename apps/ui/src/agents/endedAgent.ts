import type { SubagentTranscript } from "@omp-app/contracts";
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";

/**
 * A transcript beside the chat's file that records an end, as a row of omp's roster: the outcome omp recorded in the
 * parent's task result wins, else the transcript's own end. One that records none may still run, and omp's roster has
 * it while it does.
 */
export function endedAgent(transcript: SubagentTranscript): SubagentSnapshot[] {
  const status = transcript.recordedStatus ?? transcript.status;
  if (status === "unknown" || transcript.endedAt === null) return [];
  const endedAt = Date.parse(transcript.endedAt);
  if (!Number.isFinite(endedAt)) return [];
  return [
    {
      id: transcript.agentId,
      index: 0,
      agent: transcript.agent ?? "",
      // A transcript does not record where its agent type came from; nothing shows it.
      agentSource: "bundled",
      status: status === "stopped" ? "aborted" : status,
      sessionFile: transcript.sessionFile,
      lastUpdate: endedAt,
    },
  ];
}
