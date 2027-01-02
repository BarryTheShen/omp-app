/**
 * What this computer's agent tells of agent access, and the parts of the panel that show it: requests, the review after
 * an access, sessions, and what is allowed until it is removed.
 */
import type { AccessState } from "@omp-app/contracts";
import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { moment } from "../../clock";
import { longLength } from "../../lengths";
import type { Job } from "./points";

/** An agent's request for one of the person's folders, waiting for them (PLAN §7d). */
export interface FolderAsk {
  readonly id: string;
  readonly path: string;
  readonly write: boolean;
  readonly why: string;
  /** The server whose chat asked (a host), and the chat, when this computer's agent knows them. */
  readonly server?: string | null;
  readonly chat?: string;
}

/** A folder shared with agents: reachable while access is on. */
export interface SharedFolder {
  readonly path: string;
  readonly write: boolean;
  readonly server?: string | null;
  /** The chat whose request it was; null when the person shared it; absent on older folders. */
  readonly chat?: string | null;
}

/** A chat asking to reach this computer, or one allowed to (PLAN §7f). */
export interface ChatEntry {
  readonly threadId: string;
  readonly chat: string;
  readonly server: string;
}

/**
 * What this computer's agent says of itself (`access_status`): the switch, the review its guard holds, and agents'
 * folder requests and shared folders (an agent of before has none).
 */
/** An iPhone or iPad that can allow requests on this computer. */
export interface PhoneEntry {
  readonly id: string;
  readonly name: string;
  readonly addedAt: string;
}

export interface Status {
  readonly state: AccessState;
  readonly review: { readonly pending: boolean; readonly changed: readonly string[] };
  readonly folders?: {
    readonly asks: readonly FolderAsk[];
    readonly shared: readonly SharedFolder[];
  };
  readonly chats?: {
    readonly requests: readonly ChatEntry[];
    readonly granted: readonly ChatEntry[];
  };
  /** The jobs that run; null or absent while this computer's version knows none: a chat is then allowed step by step. */
  readonly jobs?:
    | readonly (Job & { readonly chat: string; readonly phone?: string | null })[]
    | null;
  /** The iPhones and iPads that can allow a request; null or absent while this computer's version takes none. */
  readonly phones?: readonly PhoneEntry[] | null;
  /** The person's home folder: what `~/` stands for. */
  readonly home?: string;
}

/** A command of the window for this computer, what is said while it runs, and what follows when it was done. */
export type Act = (
  command: string,
  saying: string,
  args?: Record<string, unknown>,
  then?: () => void,
) => void;

export const WAITING_FOR_PASSWORD = "Waiting for your password…";

/** A server's address as a host, for a line of text. */
export const hostOf = (server: string): string => {
  try {
    return new URL(server).host;
  } catch {
    return server;
  }
};

/** One agent session as this computer saw it: the commands it ran, and the text its terminal showed. */
export interface Session {
  readonly stream: number;
  /** The chat the session is for, when the server named it. */
  readonly chat?: string;
  readonly commands: readonly { readonly text: string; readonly exit: string | null }[];
  readonly text: string;
}

/**
 * A terminal's escape sequences (colours, cursor moves, titles) and its other control characters, line breaks and tabs
 * left alone: built from the characters' codes, as they are the terminal's own.
 */
const [ESC, BEL] = [String.fromCharCode(27), String.fromCharCode(7)];
const ESCAPES = new RegExp(
  `${ESC}\\[[0-?]*[ -/]*[@-~]|${ESC}\\][^${BEL}${ESC}]*(${BEL}|${ESC}\\\\)|${ESC}[@-_]`,
  "g",
);
const CONTROLS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(11)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`,
  "g",
);

/** Characters that reorder the text around them (bidirectional overrides and isolates): shown, they could hide a part. */
export const REORDERING = /[\u202A-\u202E\u2066-\u2069]/g;

/** A terminal's text as plain text: escape sequences, reordering and other control characters out, line breaks kept. */
export const plainTerminalText = (text: string): string =>
  text.replace(ESCAPES, "").replace(/\r\n?/g, "\n").replace(CONTROLS, "").replace(REORDERING, "");

/** A labelled row of one-click lengths: the label above, the lengths on one line beneath it. */
function Lengths({
  label,
  lengths,
  disabled,
  onPick,
}: {
  readonly label: string;
  readonly lengths: readonly number[];
  readonly disabled: boolean;
  readonly onPick: (minutes: number) => void;
}): ReactNode {
  return (
    <fieldset aria-label={label} className="mt-3 min-w-0">
      <p className="text-xs text-t2">{label}</p>
      <div className="mt-1 flex gap-2">
        {lengths.map((minutes) => (
          <Button
            key={minutes}
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => onPick(minutes)}
            className="max-sm:h-11"
          >
            {longLength(minutes * 60_000)}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

/** A button whose label may be longer than the side panel is wide: it wraps instead of being cut off. */
export const WRAPS = "h-auto min-h-7 whitespace-normal py-1 text-left max-sm:min-h-11";

/** Chats that asked to reach this computer on their own: of a server whose version knows no jobs. */
export function ChatRequests({
  requests,
  act,
  waiting,
}: {
  readonly requests: readonly ChatEntry[];
  readonly act: Act;
  readonly waiting: boolean;
}): ReactNode {
  return (
    <div className="mt-2">
      <h4 className="text-xs font-medium text-t2">Chat requests</h4>
      <ul aria-label="Chat requests" className="mt-1 flex flex-col gap-2">
        {requests.map((request) => (
          <li
            key={request.threadId}
            aria-label={`Request from ${request.chat}`}
            className="rounded-md border border-l2 px-3 py-2 text-xs"
          >
            <p className="text-t2 [overflow-wrap:anywhere]">
              The chat <span className="text-t1">{request.chat.replace(REORDERING, "")}</span> on{" "}
              {hostOf(request.server)} requests access to this computer.
            </p>
            <p className="mt-1 text-t3">
              Once allowed, it can run commands here whenever agent access is on, until you remove
              it.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                className={WRAPS}
                disabled={waiting}
                onClick={() =>
                  act("access_allow_chat", WAITING_FOR_PASSWORD, { threadId: request.threadId })
                }
              >
                Allow
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="max-sm:h-11"
                disabled={waiting}
                onClick={() => act("access_deny_chat", "Denying…", { threadId: request.threadId })}
              >
                Deny
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Folders agents asked for from a session. */
export function FolderRequests({
  asks,
  act,
  waiting,
}: {
  readonly asks: readonly FolderAsk[];
  readonly act: Act;
  readonly waiting: boolean;
}): ReactNode {
  return (
    <div className="mt-2">
      <h4 className="text-xs font-medium text-t2">Folder requests</h4>
      <ul aria-label="Folder requests" className="mt-1 flex flex-col gap-2">
        {asks.map((ask) => (
          <li
            key={ask.id}
            aria-label={`Request for ${ask.path}`}
            className="rounded-md border border-l2 px-3 py-2 text-xs"
          >
            <p className="text-t2 [overflow-wrap:anywhere]">
              {ask.chat === undefined ? (
                "An agent"
              ) : (
                <>
                  The chat{" "}
                  <span className="font-medium text-t1">“{ask.chat.replace(REORDERING, "")}”</span>
                  {typeof ask.server === "string" && ask.server !== "" && ` on ${ask.server}`}
                </>
              )}{" "}
              asks to {ask.write ? "read and change" : "read"} the files in{" "}
              <code className="text-t1">{ask.path.replace(REORDERING, "")}</code>.
            </p>
            {ask.why !== "" && (
              <p className="mt-1 text-t3 [overflow-wrap:anywhere]">
                Reason given: {ask.why.replace(REORDERING, "")}
              </p>
            )}
            {ask.write && (
              <p className="mt-1 text-t3">
                Changed files can include ones that run later, such as a project's scripts or Git
                hooks.
              </p>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                className={WRAPS}
                disabled={waiting}
                onClick={() =>
                  act("access_allow_folder", WAITING_FOR_PASSWORD, { id: ask.id, write: false })
                }
              >
                {ask.write ? "Allow reading only" : "Allow"}
              </Button>
              {ask.write && (
                <Button
                  size="sm"
                  variant="outline"
                  className={WRAPS}
                  disabled={waiting}
                  onClick={() =>
                    act("access_allow_folder", WAITING_FOR_PASSWORD, {
                      id: ask.id,
                      write: true,
                    })
                  }
                >
                  Allow reading and changes
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="max-sm:h-11"
                disabled={waiting}
                onClick={() => act("access_deny_folder", "Denying…", { id: ask.id })}
              >
                Deny
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * What the last access changed: it holds the next one until the person looked. They tick that they did, and the password
 * for what they allow next confirms it. A computer whose version knows no jobs asks a password for the review itself.
 */
export function Review({
  changed,
  tick,
  act,
  waiting,
}: {
  readonly changed: readonly string[];
  /** Null: the review has a password of its own. */
  readonly tick: { readonly on: boolean; readonly set: (on: boolean) => void } | null;
  readonly act: Act;
  readonly waiting: boolean;
}): ReactNode {
  const id = useId();
  return (
    <div className="mt-2 text-xs">
      <p className="text-t2">
        Review the changes made during the last session before turning access on again:
      </p>
      <ul aria-label="Changes to review" className="mt-1 list-disc pl-5 text-t3">
        {changed.map((path) => (
          <li key={path} className="[overflow-wrap:anywhere]">
            {path.replace(REORDERING, "")}
          </li>
        ))}
      </ul>
      {tick === null ? (
        <Button
          size="sm"
          className="mt-2 max-sm:h-11"
          disabled={waiting}
          onClick={() => act("access_acknowledge", WAITING_FOR_PASSWORD)}
        >
          Mark as reviewed
        </Button>
      ) : (
        <label
          htmlFor={id}
          className="mt-2 flex min-h-6 w-fit items-center gap-2 text-[0.8125rem] text-t1 max-sm:min-h-11"
        >
          <Checkbox
            id={id}
            checked={tick.on}
            disabled={waiting}
            onCheckedChange={(on) => tick.set(on)}
          />
          I have reviewed this computer
        </label>
      )}
    </div>
  );
}

/** What each session ran, and what its terminal showed. */
export function Sessions({ sessions }: { readonly sessions: readonly Session[] }): ReactNode {
  return (
    <div className="mt-3">
      <h4 className="text-xs font-medium text-t2">Agent sessions on this computer</h4>
      <ol aria-label="Agent sessions on this computer" className="mt-1 flex flex-col gap-2">
        {sessions.map((session) => (
          <li key={session.stream} className="rounded-md border border-l2 px-3 py-2">
            <p className="text-xs font-medium text-t2 [overflow-wrap:anywhere]">
              {session.chat === undefined
                ? `Session ${session.stream}`
                : `“${session.chat.replace(REORDERING, "")}”, session ${session.stream}`}
            </p>
            <ol className="mt-1 list-decimal pl-5 text-xs text-t3">
              {session.commands.map((command, index) => (
                // Commands only append: the place is the identity.
                // biome-ignore lint/suspicious/noArrayIndexKey: an append-only list
                <li key={index} className="[overflow-wrap:anywhere]">
                  <code>{command.text}</code>
                  {command.exit !== null && ` → exit code ${command.exit}`}
                </li>
              ))}
            </ol>
            {session.text !== "" && (
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-l1 p-2 text-[0.6875rem] text-t2 [overflow-wrap:anywhere]">
                {session.text}
              </pre>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Chats allowed until they are removed. */
export function ChatsAllowed({
  chats,
  act,
  waiting,
}: {
  readonly chats: readonly ChatEntry[];
  readonly act: Act;
  readonly waiting: boolean;
}): ReactNode {
  return (
    <div className="mt-3">
      <h4 className="text-xs font-medium text-t2">Chats with access</h4>
      <p className="mt-0.5 text-xs text-t3">
        Only these chats can run commands here while agent access is on.
      </p>
      <ul aria-label="Chats with access" className="mt-1 flex flex-col gap-1">
        {chats.map((grant) => (
          <li key={grant.threadId} className="flex items-center gap-2 text-xs">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="block text-t1">{grant.chat.replace(REORDERING, "")}</span>
              <span className="block text-t3">{hostOf(grant.server)}</span>
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="max-sm:h-11"
              aria-label={`Take access away from ${grant.chat}`}
              disabled={waiting}
              onClick={() =>
                act("access_remove_chat", "Removing the chat's access…", {
                  threadId: grant.threadId,
                })
              }
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Folders shared until they are removed. */
export function FoldersShared({
  folders,
  act,
  waiting,
}: {
  readonly folders: readonly SharedFolder[];
  readonly act: Act;
  readonly waiting: boolean;
}): ReactNode {
  return (
    <div className="mt-3">
      <h4 className="text-xs font-medium text-t2">Shared folders</h4>
      <p className="mt-0.5 text-xs text-t3">
        Agents can use these folders while agent access is on.
      </p>
      <ul aria-label="Shared folders" className="mt-1 flex flex-col gap-1">
        {folders.map((folder) => (
          <li key={folder.path} className="flex items-center gap-2 text-xs">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <code className="block text-t1">{folder.path.replace(REORDERING, "")}</code>
              <span className="block text-t3">
                {folder.write ? "Read and change" : "Read only"}
                {folder.chat === null
                  ? ", shared by you"
                  : typeof folder.chat === "string"
                    ? `, asked for by “${folder.chat.replace(REORDERING, "")}”${typeof folder.server === "string" && folder.server !== "" ? ` on ${folder.server}` : ""}`
                    : ""}
              </span>
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="max-sm:h-11"
              aria-label={`Stop sharing ${folder.path}`}
              disabled={waiting}
              onClick={() =>
                act("access_remove_folder", "Removing the folder…", { path: folder.path })
              }
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The iPhones and iPads that can allow a request here with Face ID, and a code for one more. The code is shown in a
 * window of the desktop app's own: this page comes from the server, which must never have it.
 */
export function PhonesAllowed({
  phones,
  act,
  waiting,
}: {
  readonly phones: readonly PhoneEntry[];
  readonly act: Act;
  readonly waiting: boolean;
}): ReactNode {
  return (
    <section aria-label="Allow requests on an iPhone or iPad">
      <h4 className="text-xs font-medium text-t2">Allow requests on an iPhone or iPad</h4>
      <p className="mt-0.5 text-xs text-t3">
        Once added, it can allow a request with Face ID while this computer is unlocked. It can
        never allow sudo.
      </p>
      {phones.length > 0 && (
        <ul aria-label="iPhones and iPads" className="mt-1 flex flex-col gap-1">
          {phones.map(({ id, name, addedAt }) => (
            <li key={id} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="block text-t1">{name.replace(REORDERING, "")}</span>
                <span className="block text-t3">Added {moment(addedAt)}</span>
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="max-sm:h-11"
                aria-label={`Remove ${name}`}
                disabled={waiting}
                onClick={() => act("access_remove_phone", `Removing ${name}…`, { phone: id })}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button
        size="sm"
        variant="outline"
        className="mt-2 max-sm:h-11"
        disabled={waiting}
        onClick={() => act("access_phone_code", WAITING_FOR_PASSWORD)}
      >
        Add iPhone or iPad…
      </Button>
    </section>
  );
}

const ON_FOR = [30, 60, 120, 240, 480] as const;
const EXTEND_BY = [15, 30, 60] as const;
const SUDO_FOR = [5, 15, 30] as const;

/** Access without a job, for the chats allowed until they are removed: each step with its own password. */
export function Switch({
  state,
  held,
  reviewed,
  act,
  waiting,
}: {
  readonly state: AccessState;
  /** The last access is to be reviewed first. */
  readonly held: boolean;
  /** The person did, which this password confirms. */
  readonly reviewed: boolean;
  readonly act: Act;
  readonly waiting: boolean;
}): ReactNode {
  return (
    <>
      {!state.on && (
        <Lengths
          label="Turn on for"
          lengths={ON_FOR}
          disabled={waiting || held}
          onPick={(minutes) =>
            act("access_on", WAITING_FOR_PASSWORD, { minutes, ...(reviewed && { reviewed }) })
          }
        />
      )}
      {state.on && (
        <>
          <Lengths
            label="Extend by"
            lengths={EXTEND_BY}
            disabled={waiting}
            onPick={(minutes) => act("access_extend", WAITING_FOR_PASSWORD, { minutes })}
          />
          {state.sudoUntil === null && (
            <Lengths
              label="Allow sudo for"
              lengths={SUDO_FOR}
              disabled={waiting}
              onPick={(minutes) => act("access_sudo", WAITING_FOR_PASSWORD, { minutes })}
            />
          )}
        </>
      )}
    </>
  );
}
