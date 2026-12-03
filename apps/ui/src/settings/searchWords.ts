import type { ChatSearchState, ChatSearchTest } from "@omp-app/contracts";

/** How far the index is, in words: "312 of 348 chats indexed; indexing now", or what stopped it. */
export function indexWords(status: ChatSearchState["status"]): string {
  if (status.problem !== null) return `Indexing stopped: ${status.problem}`;
  if (status.chats === 0)
    return status.indexing ? "Looking for chats to index…" : "No chat indexed yet.";
  const count = `${status.indexed} of ${status.chats} ${status.chats === 1 ? "chat" : "chats"} indexed`;
  return status.indexing ? `${count}; indexing now.` : `${count}.`;
}

/** What a test of the service came to, in words. */
export function testWords(test: ChatSearchTest): string {
  return test.ok
    ? `It answered in ${test.ms} ms with vectors of ${test.dimensions} numbers.`
    : `It did not answer: ${test.message}`;
}
