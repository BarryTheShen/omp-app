/**
 * A transcript row in a plain shape, for the fixtures the desktop app's rows are held to (`rows.ts`, `events.ts`):
 * what the list draws and under what key, without the objects behind it. `src/rows.rs`'s `shape` writes the same.
 */
import type { TranscriptRow } from "../../../../ui/src/chat/rows";

export function shapeRow(row: TranscriptRow): Record<string, unknown> {
  switch (row.kind) {
    case "entry": {
      const message =
        row.entry.type === "message" ? (row.entry.message as { role: string; content?: unknown }) : null;
      return {
        kind: "entry",
        key: row.key,
        id: row.entry.id,
        type: row.entry.type,
        ...(message?.role === "assistant"
          ? { blocks: (message.content as { type: string }[]).map((block) => block.type) }
          : {}),
      };
    }
    case "failure":
      return { kind: "failure", key: row.key, error: row.error, latest: row.latest };
    case "stream":
      return {
        kind: "stream",
        key: row.key,
        pending: row.pending,
        blocks: row.message.content.map((block) => block.type),
      };
    case "tools":
      return { kind: "tools", key: row.key, first: row.first, tools: row.tools.map((tool) => tool.toolCallId) };
    case "working":
      return { kind: "working", key: row.key };
    case "shell":
      return { kind: "shell", key: row.key, ...row.run, exitCode: row.run.exitCode ?? null };
    case "notice":
      return { kind: "notice", key: row.key, id: row.notice.id };
    case "toolgroup":
      return {
        kind: "toolgroup",
        key: row.key,
        busy: row.busy === true,
        items: row.items.map((item) =>
          item.kind === "call"
            ? { kind: "call", id: item.id, name: item.name, intent: item.intent ?? null, pending: item.pending }
            : item.kind === "thinking"
              ? { kind: "thinking", key: item.key, redacted: item.redacted }
              : { kind: "lead", key: item.key, text: item.text },
        ),
      };
  }
}
