import { findVisualFences, repairVisualFences, VISUAL_KINDS, type VisualFence } from "./fences";

/** A reply cut at its figures: Markdown runs and figures, in order. */
export type Segment = { kind: "text"; text: string } | { kind: "figure"; fence: VisualFence };

/**
 * `text` cut at its visual fences (repaired first: `repairVisualFences`), so each figure is drawn by a component of
 * its own and the Markdown around it stays plain HTML. A text without figures is one run, as it is. While a reply
 * streams (`streaming`), a last line that is the start of a figure's fence (` ```mer `) is held back, so the fence never
 * shows as code for a moment before its language is known.
 */
export function splitFigures(text: string, streaming: boolean): Segment[] {
  let source = text;
  if (streaming) source = holdBackFenceStart(source);
  if (!source.includes("```") && !source.includes("~~~")) return [{ kind: "text", text: source }];
  const fences = findVisualFences(source);
  if (fences.length === 0) return [{ kind: "text", text: source }];
  const repaired = repairVisualFences(source);
  const segments: Segment[] = [];
  let at = 0;
  // The repair closes a fence still being written; whether it was closed is the original's (same fences, same order).
  for (const [index, fence] of findVisualFences(repaired).entries()) {
    const before = repaired.slice(at, fence.start);
    if (before.trim() !== "") segments.push({ kind: "text", text: before });
    segments.push({
      kind: "figure",
      fence: { ...fence, closed: fences[index]?.closed ?? fence.closed },
    });
    at = fence.end;
  }
  const after = repaired.slice(at);
  if (after.trim() !== "") segments.push({ kind: "text", text: after });
  return segments;
}

function holdBackFenceStart(text: string): string {
  const lineStart = text.lastIndexOf("\n") + 1;
  const line = text.slice(lineStart).trimStart();
  // One or two of its signs may be a fence's first: shown, they would say for a moment that words follow what is above.
  if (/^(?:`{1,2}|~{1,2})$/.test(line)) return text.slice(0, lineStart);
  if (!line.startsWith("```") && !line.startsWith("~~~")) return text;
  let run = 0;
  while (line[run] === line[0]) run++;
  const word = line.slice(run).trim().toLowerCase();
  if (word === "" || VISUAL_KINDS.some((kind) => kind.startsWith(word) || word.startsWith(kind))) {
    return text.slice(0, lineStart);
  }
  return text;
}
