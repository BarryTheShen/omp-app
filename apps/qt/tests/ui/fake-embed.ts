/**
 * A stand-in embedding service for the throwaway server's search by meaning (`A0.chatSearch`): OpenAI's
 * `POST <address>/embeddings` answered with word counts hashed into 512 numbers, so a query shares meaning with a passage
 * as far as they share words of three letters or more. The query's instruction (`…\nQuery: <words>`) is left out.
 * Listens on 127.0.0.1:4460 inside the test server's container; no key.
 *
 *   bun fake-embed.ts   # then Settings → Search by meaning: http://127.0.0.1:4460/v1, model "stand-in"
 */
const DIM = 512;

function vector(text: string): number[] {
  const at = text.lastIndexOf("\nQuery: ");
  const words = (at === -1 ? text : text.slice(at + 8)).toLowerCase().split(/[^\p{L}\p{N}]+/u);
  const counts = new Array<number>(DIM).fill(0);
  for (const word of words) {
    if (word.length < 3) continue;
    let hash = 2166136261;
    for (const char of word) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0;
    counts[hash % DIM] = (counts[hash % DIM] ?? 0) + 1;
  }
  const length = Math.hypot(...counts) || 1;
  return counts.map((count) => count / length);
}

Bun.serve({
  hostname: "127.0.0.1",
  port: 4460,
  async fetch(request) {
    if (request.method !== "POST" || !new URL(request.url).pathname.endsWith("/embeddings"))
      return new Response("not found", { status: 404 });
    const body = (await request.json()) as { model?: string; input?: unknown };
    const input = Array.isArray(body.input) ? body.input : [body.input];
    return Response.json({
      model: body.model,
      data: input.map((text, index) => ({ index, embedding: vector(String(text)) })),
    });
  },
});
console.log("READY 4460");
