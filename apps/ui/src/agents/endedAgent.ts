import type { SubagentTranscript } from "@omp-app/contracts";
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";

/** A subagent as omp's roster has it, or as its transcript tells it. */
export interface KnownAgent extends SubagentSnapshot {
  /** When it started, epoch ms, where its transcript said so. */
  readonly startedAt?: number;
}

/**
 * A transcript beside the chat's file that records an end, as a row of omp's roster: the outcome omp recorded in the
 * parent's task result wins, else the transcript's own end. One that records none may still run, and omp's roster has
 * it while it does.
 */
export function endedAgent(transcript: SubagentTranscript): KnownAgent[] {
  const status = transcript.recordedStatus ?? transcript.status;
  if (status === "unknown" || transcript.endedAt === null) return [];
  const endedAt = Date.parse(transcript.endedAt);
  if (!Number.isFinite(endedAt)) return [];
  const { startedAt, description } = transcript;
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
      ...(startedAt === undefined ? {} : { startedAt: Date.parse(startedAt) }),
      ...(description === undefined ? {} : { description }),
    },
  ];
}
