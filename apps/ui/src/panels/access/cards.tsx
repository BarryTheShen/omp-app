/** The cards of the Agent access panel: a chat's request for a job on a computer, and a job that runs. */
import type { AccessActivity, AccessAsk } from "@omp-app/contracts";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { clock } from "../../clock";
import { longLength } from "../../lengths";
import { REORDERING } from "./grants";
import { Options } from "./MachineHead";
import { Choice, PointRows } from "./PointRows";
import { alreadyShared, folderName, JOB_LENGTHS, type Job, type Points, pointsOf } from "./points";
import { minutesLeft, timeLeft } from "./time";

const CARD = "rounded-md border border-l2 border-l-4 px-3 pt-2.5 pb-3";
const plain = (text: string): string => text.replace(REORDERING, "");
const quoted = (chat: string): string => `“${plain(chat)}”`;

function Title({ chat, children }: { readonly chat: string; readonly children?: ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <h4 className="min-w-0 flex-1 text-[0.8125rem] font-medium text-t1 [overflow-wrap:anywhere]">
        {quoted(chat)}
      </h4>
      {children}
    </div>
  );
}

/** What else the chat can use, and who else can use what is allowed here: it all belongs to one account. */
export function Shared({
  points,
  others,
}: {
  readonly points: Points;
  readonly others: Others;
}): ReactNode {
  const already = alreadyShared(points, others);
  const more = [
    ...(already === null || already.folders === 0
      ? []
      : [`${already.folders} ${already.folders === 1 ? "folder" : "folders"}`]),
    ...(already?.sudoUntil == null ? [] : [`sudo until ${clock(already.sudoUntil)}`]),
  ];
  const gives = points.sudo || points.folders.some(({ on }) => on);
  return (
    <>
      {more.length > 0 && (
        <p className="mt-1 text-xs text-t3">
          This chat can also use what is already shared with agents: {more.join(", ")}.
        </p>
      )}
      {others.chats.length > 0 && (
        <p className="mt-1 text-xs text-t3 [overflow-wrap:anywhere]">
          Other chats with access{gives ? ", which can use the same folders and sudo" : ""}:{" "}
          {others.chats.map(quoted).join(", ")}.
        </p>
      )}
      {points.folders.some(({ on, write }) => on && write) && (
        <p className="mt-1 text-xs text-t3">
          Changed files can include ones that run later, such as a project's scripts or Git hooks.
        </p>
      )}
    </>
  );
}

/** What is allowed on the computer beside one chat's job. */
export interface Others {
  readonly chats: readonly string[];
  readonly folders: readonly string[];
  readonly sudoUntil: string | null;
  readonly home: string | undefined;
}

/**
 * A chat's request on the computer itself: each point can be left out or made smaller, and Allow… asks the password once
 * for all that is selected.
 */
export function RequestCard({
  ask,
  others,
  disabled,
  held,
  onAllow,
  onDeny,
}: {
  readonly ask: AccessAsk;
  readonly others: Others;
  readonly disabled: boolean;
  /** The changes of the last access are to be reviewed first. */
  readonly held: boolean;
  readonly onAllow: (points: Points) => void;
  readonly onDeny: () => void;
}): ReactNode {
  const [points, setPoints] = useState(() => pointsOf(ask));
  return (
    <li aria-label={`Request from ${plain(ask.chat)}`} className={`${CARD} border-l-warn`}>
      <Title chat={ask.chat} />
      <p className="mb-2 text-xs text-t2 [overflow-wrap:anywhere]">{plain(ask.why)}</p>
      <PointRows points={points} disabled={disabled} onChange={setPoints} />
      <Shared points={points} others={others} />
      <div className="mt-3 flex justify-between gap-2">
        <Button
          size="sm"
          variant="outline"
          className="max-sm:h-11"
          disabled={disabled}
          onClick={onDeny}
        >
          Deny
        </Button>
        <Button
          size="sm"
          className="max-sm:h-11"
          disabled={disabled || held}
          onClick={() => onAllow(points)}
        >
          Allow…
        </Button>
      </div>
    </li>
  );
}

/** A chat's request, where it cannot be allowed: on another device, or on a computer with an earlier version. */
export function RequestSummary({
  ask,
  hint,
  onDeny,
}: {
  readonly ask: AccessAsk;
  readonly hint: string;
  readonly onDeny: () => void;
}): ReactNode {
  return (
    <li aria-label={`Request from ${plain(ask.chat)}`} className={`${CARD} border-l-warn`}>
      <Title chat={ask.chat} />
      <p className="text-xs text-t2 [overflow-wrap:anywhere]">{plain(ask.why)}</p>
      <ul aria-label="Requested" className="mt-1 list-disc pl-5 text-xs text-t2">
        <li>Run commands for {longLength(ask.minutes * 60_000)}</li>
        {ask.folders.map(({ path, write }) => (
          <li key={path} className="[overflow-wrap:anywhere]">
            {write ? "Read and change" : "Read"} <code>{plain(path)}</code>
          </li>
        ))}
        {ask.sudoMinutes !== null && (
          <li>Administrator rights (sudo) for {longLength(ask.sudoMinutes * 60_000)}</li>
        )}
      </ul>
      <p className="mt-2 text-xs text-t3">{hint}</p>
      <Button size="sm" variant="outline" className="mt-2 max-sm:h-11" onClick={onDeny}>
        Deny
      </Button>
    </li>
  );
}

/** A run in a job's card: when it began, or that it runs now, its command, and how long it took. */
function Run({ record }: Pick<AccessActivity, "record">): ReactNode {
  const took =
    record.endedAt === null
      ? null
      : Math.max(0, (Date.parse(record.endedAt) - Date.parse(record.startedAt)) / 1000);
  return (
    <li className="flex items-baseline gap-2 border-t border-l1 py-1.5 text-xs">
      <span className="shrink-0 text-t3">{took === null ? "Now" : clock(record.startedAt)}</span>
      <code className="min-w-0 flex-1 truncate text-t2" title={plain(record.command)}>
        {plain(record.command)}
      </code>
      {took !== null && (
        <span className="shrink-0 text-t3">
          {record.exitCode !== null && record.exitCode !== 0
            ? `exit code ${record.exitCode}`
            : `${took < 10 ? took.toFixed(1) : Math.round(took)} s`}
        </span>
      )}
    </li>
  );
}

/** How many of a job's last runs its card shows. */
const SHOWN = 3;

/** A chat's job: what it may do, how long still, what runs, and its end. */
export function JobCard({
  job,
  chat,
  runs,
  disabled,
  onEnd,
  onExtend,
  menu,
}: {
  /** `phone`: the iPhone or iPad it was allowed on. */
  readonly job: Job & { readonly phone?: string | null };
  readonly chat: string;
  /** The runs on its computer, newest first. */
  readonly runs: readonly AccessActivity[];
  readonly disabled: boolean;
  readonly onEnd: () => void;
  /** Only on the computer itself; `minutes` from now. */
  readonly onExtend?: ((minutes: number, done: () => void) => void) | undefined;
  readonly menu: readonly { readonly label: string; readonly onPick: () => void }[];
}): ReactNode {
  const [more, setMore] = useState<number | null>(null);
  const left = minutesLeft(job.until);
  const mine = runs.filter(({ threadId }) => threadId === job.threadId);
  // What runs comes first, however long ago it began.
  const shown = [
    ...mine.filter(({ record }) => record.endedAt === null),
    ...mine.filter(({ record }) => record.endedAt !== null),
  ].slice(0, SHOWN);
  const longest = Math.max(...JOB_LENGTHS);
  const lengths = [30, 60, 120].filter((each) => left + each <= longest);
  return (
    <li aria-label={`Access of ${plain(chat)}`} className={`${CARD} border-l-ok`}>
      <Title chat={chat}>
        <Options of={plain(chat)} menu={menu} disabled={disabled} />
      </Title>
      <p className="mb-2 text-xs text-t2 [overflow-wrap:anywhere]">
        Commands, {timeLeft(job.until)}
        {job.folders.map((folder) => (
          <span key={folder.path}>
            {" · "}
            <code>{plain(folderName(folder))}</code>
            {folder.write ? "" : " (read only)"}
          </span>
        ))}
        {job.sudoUntil !== null && ` · sudo, ${timeLeft(job.sudoUntil)}`}
        {job.phone != null && ` · allowed on ${plain(job.phone)}`}
      </p>
      {shown.length > 0 && (
        <ul aria-label={`Commands of ${plain(chat)}`}>
          {shown.map((each) => (
            <Run key={`${each.record.machineId}-${each.record.seq}`} record={each.record} />
          ))}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap justify-between gap-2">
        {onExtend !== undefined && lengths.length > 0 && more === null && (
          <Button
            size="sm"
            variant="outline"
            className="max-sm:h-11"
            disabled={disabled}
            onClick={() => setMore(lengths.includes(60) ? 60 : (lengths[0] ?? 30))}
          >
            Extend…
          </Button>
        )}
        {onExtend !== undefined && more !== null && (
          <fieldset aria-label="Extend access" className="flex min-w-0 items-center gap-2">
            <Choice
              label="Additional time"
              value={more}
              choices={lengths.map((each) => ({
                value: each,
                label: `${longLength(each * 60_000)} more`,
              }))}
              disabled={disabled}
              onPick={setMore}
            />
            <Button
              size="sm"
              className="max-sm:h-11"
              disabled={disabled}
              onClick={() => onExtend(left + more, () => setMore(null))}
            >
              Allow…
            </Button>
            <Button size="sm" variant="ghost" className="max-sm:h-11" onClick={() => setMore(null)}>
              Cancel
            </Button>
          </fieldset>
        )}
        <Button
          size="sm"
          variant="destructive"
          className="ml-auto max-sm:h-11"
          disabled={disabled}
          onClick={onEnd}
        >
          End access
        </Button>
      </div>
    </li>
  );
}
