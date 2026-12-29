/** An MCP server with one tool, which says the word it is given and what its environment tells of pi. */
const answers: Record<string, (params: { arguments?: { word?: string } }) => unknown> = {
  initialize: () => ({
    protocolVersion: "2025-06-18",
    capabilities: { tools: {} },
    serverInfo: { name: "words", version: "1" },
  }),
  "tools/list": () => ({
    tools: [
      {
        name: "say",
        description: "Says a word",
        inputSchema: {
          type: "object",
          properties: { word: { type: "string" } },
          required: ["word"],
        },
      },
    ],
  }),
  "tools/call": ({ arguments: given }) => {
    const told = Object.keys(process.env).filter(
      (name) => name.startsWith("PI_") && name !== "PI_TRY",
    );
    return { content: [{ type: "text", text: `said ${given?.word}; told of pi: ${told.length}` }] };
  },
};

for await (const line of console) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  const answer = answers[method];
  const rest =
    answer === undefined ? { error: { code: -32601, message: "no" } } : { result: answer(params) };
  console.log(JSON.stringify({ jsonrpc: "2.0", id, ...rest }));
}

export {};
