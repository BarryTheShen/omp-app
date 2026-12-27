import type { AssistantMessage } from "@omp-app/contracts/chat";

/** omp's mark on a reply it stopped itself (pi-tui `SILENT_ABORT_MARKER`), as when a plan's review opens. */
const SILENT_ABORT_MARKER = "__omp.silent_abort__";
/** The same in the reply's error id: pi-ai's `AIError.Flag.SilentAbort` bit, which the wire's type leaves out. */
const SILENT_ABORT_FLAG = 0x0200_0000;

/** omp-app: a reply omp stopped itself is no failure to show (omp's `isSilentAbort`, pi-tui `chat/messages.ts`). */
export function silentAbort(message: AssistantMessage): boolean {
	const errorId = (message as AssistantMessage & { readonly errorId?: number }).errorId ?? 0;
	return message.errorMessage === SILENT_ABORT_MARKER || (errorId & SILENT_ABORT_FLAG) !== 0;
}

/** What omp says of every reply a person stopped, and of a request cut off by it: no more than that it was stopped. */
const ONLY_STOPPED = new Set(["Interrupted by user", "Request was aborted", "Request was aborted."]);

/** omp-app: why a reply was stopped, where omp says more than that it was. */
export function stopReason({ errorMessage }: AssistantMessage): string | undefined {
	return errorMessage === undefined || ONLY_STOPPED.has(errorMessage) ? undefined : errorMessage;
}
