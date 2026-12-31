import {
  type FolderPath,
  splitAppNotice,
  splitAttached,
  splitHostContext,
  withNamesAlone,
} from "@omp-app/contracts";
import { cn } from "cn";
import { FileText, Pencil } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { useLate } from "../late";
import { useMessageFiles } from "../links/LinkEngine";
import { Opening } from "./FileChips";
import type { ChatQueue, GoingMessage } from "./store";

function Sending(): ReactNode {
  return useLate() ? <span className="shrink-0 pr-2 text-t3">Sending…</span> : null;
}

/**
 * Messages waiting in omp's queues, one pill each: a steer goes in after the running step, a follow-up after the turn.
 * One still on its way there (`going`) shows from Send on, and says so once that takes longer than on a good line.
 * A message's pictures show beside its words, small, named as in the transcript ("Image 1"), and its files by their
 * names: a press on one opens it in the app's viewer. Edit takes one back into the message box, pictures included, one on
 * its way as soon as omp has it (`useTakeBack`). A notice (`splitAppNotice`: something other than you sent it, a
 * thread's answers among them) shows as one and has no Edit: it is not yours to take into the box. One that the reply has
 * taken has none either, and stands here until the chat shows it (`ChatQueue.taken`).
 *
 * About six stand there at once and the others scroll, the newest in sight: a long queue pushed the message box out of a
 * low window.
 */
export function QueuedMessages({
  queue,
  going,
  folder,
  onTakeBack,
}: {
  readonly queue: ChatQueue;
  readonly going: readonly GoingMessage[];
  /** Asks for the folder their files are in: the chat's own. */
  readonly folder: () => Promise<FolderPath>;
  readonly onTakeBack: (message: string, queue: "steering" | "followUp") => void;
}): ReactNode {
  const { open, opening } = useMessageFiles(folder);
  const list = useRef<HTMLUListElement>(null);
  const waited = useRef(0);
  const waits = queue.taken.length + queue.steering.length + queue.followUp.length + going.length;
  useLayoutEffect(() => {
    if (list.current !== null && waits > waited.current)
      list.current.scrollTop = list.current.scrollHeight;
    waited.current = waits;
  }, [waits]);
  // One on its way stands where omp puts it: a steer ahead of the follow-ups, not under them until omp has it.
  const onTheWay = (name: GoingMessage["queue"]) =>
    going
      .filter((message) => message.queue === name)
      .map(({ text, queue, images, taken }) => ({
        message: text,
        queue,
        images,
        state: taken === true ? ("waits" as const) : ("going" as const),
      }));
  const items = [
    ...queue.taken.map(({ text, images }) => ({
      message: text,
      queue: "steering" as const,
      images,
      state: "taken" as const,
    })),
    ...queue.steering.map((message, index) => ({
      message,
      queue: "steering" as const,
      images: queue.images.steering[index] ?? [],
      state: "waits" as const,
    })),
    ...onTheWay("steering"),
    ...queue.followUp.map((message, index) => ({
      message,
      queue: "followUp" as const,
      images: queue.images.followUp[index] ?? [],
      state: "waits" as const,
    })),
    ...onTheWay("followUp"),
  ];
  if (items.length === 0) return null;
  return (
    <ul
      ref={list}
      className="mb-2 flex max-h-[min(14.5rem,30dvh)] flex-col gap-1 overflow-y-auto"
      aria-label="Queued messages"
    >
      {items.map((item, index) => {
        const notice = splitAppNotice(item.message);
        const { text, files } =
          notice === null
            ? splitAttached(splitHostContext(item.message).text)
            : { text: withNamesAlone(notice.text), files: [] };
        return (
          <li
            // Two queued messages can have the same text; their order tells them apart.
            // biome-ignore lint/suspicious/noArrayIndexKey: the queue's order is the identity omp gives them
            key={`${item.queue}-${index}`}
            data-going={item.state === "going" || undefined}
            title={
              item.state === "taken" ? "The reply has it: it goes in with the next step" : undefined
            }
            // On a phone's width each row and the space under it are as high as the keys in it (44 px), which would
            // reach over the next row's.
            className="flex h-8 shrink-0 items-center gap-2 rounded-lg border border-l2 bg-raise pr-1 pl-3 text-xs max-sm:h-10"
          >
            <span className="shrink-0 text-t3">
              {notice !== null ? "Notice" : item.queue === "steering" ? "Steer" : "Follow-up"}
            </span>
            {(text !== "" || files.length === 0) && (
              <span className="min-w-0 flex-1 truncate text-t1">{text}</span>
            )}
            {files.length > 0 && (
              <span
                className={cn(
                  "flex min-w-0 gap-2 overflow-x-auto",
                  text === "" ? "flex-1" : "max-w-1/2 shrink-0",
                )}
              >
                {files.map(({ name }) => (
                  <button
                    key={name}
                    type="button"
                    aria-label={`Open ${name}`}
                    title={name}
                    className="flex h-8 min-w-16 max-w-40 shrink cursor-pointer items-center gap-1 rounded-sm text-t2 outline-none hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-sm:h-11"
                    onClick={() => open?.(name)}
                  >
                    <FileText aria-hidden className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {opening === name ? <Opening>{name}</Opening> : name}
                    </span>
                  </button>
                ))}
              </span>
            )}
            {item.images.length > 0 && (
              <span className="flex shrink-0 gap-1">
                {item.images.map((image, at) => (
                  <img
                    // biome-ignore lint/suspicious/noArrayIndexKey: a message's pictures keep their order
                    key={at}
                    src={`data:${image.mimeType};base64,${image.data}`}
                    // biome-ignore lint/a11y/noRedundantAlt: the picture's name, as the text names it ([Image #1, WxH])
                    alt={`Image ${at + 1}`}
                    className="size-6 rounded-sm border border-l2 object-cover"
                  />
                ))}
              </span>
            )}
            {item.state === "going" && <Sending />}
            {notice === null && item.state !== "taken" && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Edit queued message"
                onClick={() => onTakeBack(item.message, item.queue)}
              >
                <Pencil />
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
