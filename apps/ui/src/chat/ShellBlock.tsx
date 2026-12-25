import { cn } from "cn";
import { ExternalLink, Plus, RotateCw, X } from "lucide-react";
import { type ReactNode, use, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { LiteContext } from "../lite/LiteContext";
import { linkedServices } from "../shares/chatServices";
import type { ShellRunView } from "./rows";
import type { ChatNotice } from "./store";

// Terminal colour and cursor codes; the box shows the text without them.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching the escape character is the point
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;

/** A `!` or `$` run as Tern's run box: the command, what it printed, and how it ended; a running command has Stop. */
export function ShellBlock({
  run,
  onStop,
  onWhole,
}: {
  readonly run: ShellRunView;
  readonly onStop: () => Promise<void>;
  /** The whole output of a saved run whose output came cut (`run.cutEntry`). */
  readonly onWhole?: (entryId: string) => Promise<string>;
}): ReactNode {
  // The chat's windows bring a long output cut to its head and tail; Show all reads the whole of it.
  const [whole, setWhole] = useState<string | null>(null);
  const [reading, setReading] = useState<"idle" | "reading" | "failed">("idle");
  const cutEntry = whole === null ? run.cutEntry : undefined;
  const output = (whole ?? run.output).replace(ANSI, "").trimEnd();
  const ending = run.running
    ? "running…"
    : run.cancelled
      ? "cancelled"
      : run.exitCode === undefined
        ? "ended"
        : `exit ${run.exitCode}`;
  const failed = !run.running && !run.cancelled && run.exitCode !== undefined && run.exitCode !== 0;
  return (
    <figure
      aria-label={`${run.method === "bash" ? "Shell" : "Python"} run: ${run.input}`}
      className="w-full overflow-hidden rounded-lg border border-l2 bg-(--code-bg) font-mono text-xs"
    >
      <figcaption className="flex items-center gap-2 border-b border-l2 px-3 py-1.5">
        <span className="text-t3">{run.method === "bash" ? "$" : ">>>"}</span>
        <span className="min-w-0 flex-1 truncate text-t1">{run.input}</span>
        {run.excludeFromContext && <span className="shrink-0 text-t3">not in context</span>}
      </figcaption>
      {output !== "" && (
        <pre className="max-h-72 overflow-auto px-3 py-2 whitespace-pre-wrap break-words text-t2">
          {output}
        </pre>
      )}
      <div
        className={`flex items-center gap-2 px-3 py-1 ${failed ? "text-bad-ink" : "text-t3"} ${
          output === "" ? "" : "border-t border-l2"
        }`}
      >
        <span>{ending}</span>
        {run.truncated && <span>· output cut short</span>}
        {cutEntry !== undefined && onWhole !== undefined && (
          <Button
            variant="ghost"
            size="xs"
            className="h-5 px-1.5 font-sans text-t2"
            disabled={reading === "reading"}
            onClick={() => {
              setReading("reading");
              onWhole(cutEntry).then(
                (text) => {
                  setWhole(text);
                  setReading("idle");
                },
                () => setReading("failed"),
              );
            }}
          >
            {reading === "reading"
              ? "Reading…"
              : reading === "failed"
                ? "Could not read it: try again"
                : "Show all output"}
          </Button>
        )}
        {/* omp can stop a running `!` command; a `$` run has no stop in omp's host. */}
        {run.running && run.method === "bash" && (
          <Button
            variant="ghost"
            size="xs"
            aria-label="Stop the command"
            className="ml-auto h-5 px-1.5 font-sans text-t2"
            onClick={() => void onStop()}
          >
            Stop
          </Button>
        )}
      </div>
    </figure>
  );
}

const NOTICE_TEXT: Record<Exclude<ChatNotice["level"], "status">, string> = {
  output: "font-mono text-xs text-t2",
  info: "font-sans text-[0.8125rem] text-t1",
  warning: "font-sans text-[0.8125rem] text-warn-ink",
  error: "font-sans text-[0.8125rem] text-bad-ink",
};

/**
 * What a built-in command printed, or omp's notification, kept until it is dismissed; omp's status lines stay dim. The
 * services this chat started that are shared (#2788) are one row, with a one-time link into each on this device. A chat
 * that could not open has Try again, or New chat when opening it again would fail the same way. In the lite view a
 * warning or an error is one line, as a status line is, so a side panel's chat keeps its room (#2844).
 */
export function NoticeRow({
  notice,
  onDismiss,
  onShareOpened,
  onReopen,
  onNewChat,
}: {
  readonly notice: ChatNotice;
  readonly onDismiss: (id: number) => void;
  readonly onShareOpened?: (shareId: string) => void;
  readonly onReopen?: () => void;
  readonly onNewChat?: () => void;
}): ReactNode {
  const lite = use(LiteContext) !== null;
  if (notice.level === "status") return <OneLine text={notice.text} tone="status" />;
  const services = linkedServices(notice.services ?? []);
  const action =
    notice.action === "reopen" && onReopen !== undefined ? (
      <Button size="xs" variant="secondary" className="shrink-0" onClick={onReopen}>
        <RotateCw /> Try again
      </Button>
    ) : notice.action === "new-chat" && onNewChat !== undefined ? (
      <Button size="xs" variant="secondary" className="shrink-0" onClick={onNewChat}>
        <Plus /> New chat
      </Button>
    ) : null;
  if (lite && services.length === 0 && (notice.level === "warning" || notice.level === "error"))
    return (
      <div
        role={notice.level === "error" ? "alert" : "status"}
        className="flex w-full min-w-0 items-center gap-1"
      >
        <OneLine text={notice.text} tone={notice.level} />
        {action}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Dismiss"
          className="text-t3"
          onClick={() => onDismiss(notice.id)}
        >
          <X />
        </Button>
      </div>
    );
  return (
    <div
      role={notice.level === "error" ? "alert" : "status"}
      className="flex w-full items-start gap-2 rounded-lg border border-l2 bg-raise px-3 py-2"
    >
      <pre
        className={`min-w-0 flex-1 whitespace-pre-wrap break-words ${NOTICE_TEXT[notice.level]}`}
      >
        {notice.text}
      </pre>
      {services.length > 0 && (
        <span className="flex shrink-0 flex-wrap justify-end gap-1 self-center">
          {services.map(({ id, port, url }) => (
            <ServiceLink
              key={id}
              url={url}
              label={services.length === 1 ? "Open" : String(port)}
              name={services.length === 1 ? "Open" : `Open port ${port}`}
              onOpened={() => onShareOpened?.(id)}
            />
          ))}
        </span>
      )}
      {action !== null && <span className="self-center">{action}</span>}
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Dismiss"
        className="text-t3"
        onClick={() => onDismiss(notice.id)}
      >
        <X />
      </Button>
    </div>
  );
}

/** A shared service's one-time link, as a button; there is none while it is made. */
function ServiceLink({
  url,
  label,
  name,
  onOpened,
}: {
  readonly url: string | null;
  readonly label: string;
  /** What it does, for a reader who hears it. */
  readonly name: string;
  readonly onOpened: () => void;
}): ReactNode {
  return url === null ? (
    <Button size="xs" variant="secondary" disabled aria-label={name}>
      <ExternalLink /> {label}
    </Button>
  ) : (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={name}
      onClick={onOpened}
      className={buttonVariants({ size: "xs", variant: "secondary" })}
    >
      <ExternalLink /> {label}
    </a>
  );
}

/** A one-line row's colour: a status line dim, as omp's terminal shows it; a warning and an error in their inks. */
const ONE_LINE_TONE = {
  status: "text-t3 hover:text-t2",
  warning: "text-warn-ink",
  error: "text-bad-ink",
} as const;

/**
 * One of omp's status lines too long for a toast, as omp's terminal shows it: a dim line in the chat, here cut to one
 * line (the tools omp mounted at its start fill many); and, in the lite view, a warning or an error. A click shows all
 * of it.
 */
function OneLine({
  text,
  tone,
}: {
  readonly text: string;
  readonly tone: keyof typeof ONE_LINE_TONE;
}): ReactNode {
  const [whole, setWhole] = useState(false);
  return (
    <button
      type="button"
      aria-expanded={whole}
      className={cn(
        "w-full min-w-0 rounded-md px-1 text-left font-sans text-[0.8125rem] outline-none focus-visible:ring-2 focus-visible:ring-ring",
        ONE_LINE_TONE[tone],
        whole ? "whitespace-pre-wrap break-words" : "truncate",
      )}
      onClick={() => setWhole((shown) => !shown)}
    >
      {text}
    </button>
  );
}
