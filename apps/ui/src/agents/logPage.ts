import type { AppClient } from "@omp-app/client";
import { SessionFilePath, SessionFileStore, type SubagentReadResult } from "@omp-app/contracts";
import type { LogPage } from "./agentLogReader";

/**
 * How much of a log's file one read takes when it opens, and again each time older lines are wanted: its newest part
 * first. A phone tester's log runs to megabytes; read whole, it came as one 4 MB message that froze the desktop window
 * for a second as it opened, and the iPhone app downloaded 1.7 MB for one agent (2026-12-22).
 */
export const PAGE_BYTES = 256 * 1024;
/** The same as light (`lightEntry`): of a megabyte of the file, some 50 KB come. */
const LIGHT_PAGE_BYTES = 1024 * 1024;

/** One page of a subagent's transcript: what was written from `fromByte` on, or the part before `before`. */
export function readPage(
  client: AppClient,
  file: string,
  read: LogPage,
): Promise<SubagentReadResult> {
  const light = client.hasCapability("host.window-light");
  return client.port(SessionFileStore).readSubagent({
    sessionFile: SessionFilePath.parse(file),
    ...("fromByte" in read ? read : { ...read, maxBytes: light ? LIGHT_PAGE_BYTES : PAGE_BYTES }),
    ...(light ? { light: true } : {}),
  });
}
