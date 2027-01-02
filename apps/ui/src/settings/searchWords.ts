import { asSentence, type ChatSearchState, type ChatSearchTest } from "@omp-app/contracts";

/** How far the index is, in words: "312 of 348 chats indexed; indexing now", or what stopped it. */
export function indexWords(status: ChatSearchState["status"]): string {
  if (status.problem !== null) return `Indexing stopped. ${asSentence(status.problem)}`;
  if (status.chats === 0)
    return status.indexing ? "Searching for chats to index…" : "No chats indexed yet.";
  const count = `${status.indexed} of ${status.chats} ${status.chats === 1 ? "chat" : "chats"} indexed`;
  return status.indexing ? `${count}. Indexing now.` : `${count}.`;
}

/** What a test of the service came to, in words. */
export function testWords(test: ChatSearchTest): string {
  return test.ok
    ? `The service answered in ${test.ms} ms with vectors of ${test.dimensions} numbers.`
    : `The service did not answer. ${asSentence(test.message)}`;
}
