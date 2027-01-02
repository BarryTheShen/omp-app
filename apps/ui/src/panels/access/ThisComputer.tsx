import type { AppClient } from "@omp-app/client";
import type { AccessActivity, AccessWork, FolderPath, ThreadId } from "@omp-app/contracts";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { AllowAccess } from "./AllowAccess";
import { JobCard, type Others, RequestCard, RequestSummary } from "./cards";
import { DirectGrants } from "./DirectGrants";
import {
  ChatRequests,
  ChatsAllowed,
  FolderRequests,
  FoldersShared,
  hostOf,
  PhonesAllowed,
  Review,
  Sessions,
  Switch,
  WAITING_FOR_PASSWORD,
  WRAPS,
} from "./grants";
import { MachineHead } from "./MachineHead";
import { jobArgs } from "./points";
import { type Done, SETTING_UP, type ThisComputerNow } from "./useThisComputer";
import type { WhatRan } from "./WhatRan";

/**
 * Agent access on the computer this desktop window runs on (#20), from a window on any server. One click sets it up (an
 * administrator's password, asked by the system) and links it to this window's server, with a one-time code this page
 * asks the server for; a computer linked to another server is shown here too, and moves here with the administrator's
 * password. Then a chat's request for a job is allowed with one password, whose dialog the computer's guard writes, and
 * each job that runs can be extended and ended. A computer whose version knows no jobs yet is allowed step by step.
 */
export function ThisComputer({
  client,
  folder,
  current,
  now,
  work,
  runs,
  deny,
  openChat,
  history,
}: {
  readonly client: AppClient;
  /** The folder whose recent chats can be given access. */
  readonly folder: FolderPath;
  /** The chat open beside the panel, offered first; null when none is. */
  readonly current: ThreadId | null;
  readonly now: ThisComputerNow;
  readonly work: AccessWork;
  /** What ran lately on the computers with a job, newest first. */
  readonly runs: readonly AccessActivity[];
  readonly deny: (id: string) => void;
  readonly openChat: ((threadId: string) => void) | undefined;
  /** What ran on this computer, behind its button; null while it is in no list. */
  readonly history: WhatRan | null;
}): ReactNode {
  const { here, machine, elsewhere, forgotten, controls, status, sessions, busy, done, failed } =
    now;
  const { act } = now;
  const [removing, setRemoving] = useState(false);
  const [allowing, setAllowing] = useState(false);
  const state = status?.state ?? null;
  const reviewing = status?.review.pending === true;
  const changed = status?.review.changed ?? [];
  const shared = status?.folders?.shared ?? [];
  const granted = status?.chats?.granted ?? [];
  // What the computer itself heard of: a chat of a server from before jobs, and a folder asked for from a session.
  const chatRequests = status?.chats?.requests ?? [];
  const folderAsks = status?.folders?.asks ?? [];
  const jobs = status?.jobs ?? null;
  /** The changes the person ticked as reviewed: others need another look. */
  const [looked, setLooked] = useState<string | null>(null);
  const changes = changed.join("\n");
  const reviewed = reviewing && jobs !== null && looked === changes;
  const held = reviewing && !reviewed;
  // A request is answered on the server it was made on: a window on another one does not know of it.
  const asks =
    machine === null ? [] : work.asks.filter(({ machineId }) => machineId === machine.id);
  const waiting = busy !== null;
  const others = (threadId: string | null): Others => {
    const beside = (jobs ?? []).filter((job) => job.threadId !== threadId);
    const own = (jobs ?? []).find((job) => job.threadId === threadId);
    const sudoUntil = state?.on === true ? state.sudoUntil : null;
    return {
      chats: [
        ...new Map(
          [...granted, ...beside]
            .filter((each) => each.threadId !== threadId)
            .map((each) => [each.threadId, each.chat]),
        ).values(),
      ],
      folders: [
        ...shared.map(({ path }) => path),
        ...beside.flatMap((job) => job.folders.map(({ path }) => path)),
      ],
      // One sudo for all: told apart from the chat's own by when it ends.
      sudoUntil: own?.sudoUntil === sudoUntil ? null : sudoUntil,
      home: status?.home,
    };
  };
  const lasting = (
    <>
      <DirectGrants
        client={client}
        folder={folder}
        current={current}
        allowed={new Set(granted.map(({ threadId }) => threadId))}
        disabled={waiting}
        onGiveChat={({ threadId, name }) =>
          act("access_add_chat", WAITING_FOR_PASSWORD, { threadId, chat: name })
        }
        onShareFolder={(path, write) =>
          act("access_share_folder", WAITING_FOR_PASSWORD, { path, write })
        }
      />
      {granted.length > 0 && <ChatsAllowed chats={granted} act={act} waiting={waiting} />}
      {shared.length > 0 && <FoldersShared folders={shared} act={act} waiting={waiting} />}
    </>
  );
  const steps = state !== null && (
    <Switch state={state} held={held} reviewed={reviewed} act={act} waiting={waiting} />
  );
  const name = machine?.alias ?? here.linked?.alias ?? null;

  return (
    <section aria-label="This computer" className="border-b border-l1 px-4 pt-3 pb-3">
      {controls && name !== null ? (
        <MachineHead
          name={name}
          note="this computer"
          state={state}
          reviewPending={reviewing}
          disabled={waiting}
          onTurnOff={() => act("access_off", "Turning off…")}
          menu={
            state?.on === true
              ? []
              : [{ label: "Remove agent access…", onPick: () => setRemoving(true) }]
          }
        />
      ) : (
        <h3 className="text-xs font-medium text-t3">This computer</h3>
      )}
      {elsewhere !== null ? (
        <p className="mt-1 text-xs text-t3 [overflow-wrap:anywhere]">
          This computer is linked to {hostOf(elsewhere)}. Requests from that server's chats are
          shown in a window on that server.
        </p>
      ) : forgotten ? (
        <p className="mt-1 text-[0.8125rem] text-t2">
          <span className="font-medium text-t1">{here.linked?.alias}</span> was removed from this
          server, so its agents can no longer reach this computer. Link it again to restore access.
        </p>
      ) : (
        !controls && (
          <p className="mt-1 text-[0.8125rem] text-t2">
            Allow this server's agents to work on this computer when you approve it. Setup requires
            an administrator password once.
          </p>
        )
      )}
      {reviewing && (
        <Review
          changed={changed}
          tick={
            jobs === null ? null : { on: reviewed, set: (on) => setLooked(on ? changes : null) }
          }
          act={act}
          waiting={waiting}
        />
      )}
      {asks.length > 0 && (
        <ul aria-label="Requests for this computer" className="mt-2 flex flex-col gap-2">
          {asks.map((ask) =>
            jobs === null ? (
              <RequestSummary
                key={ask.id}
                ask={ask}
                hint="Install the new version of the desktop app to allow a whole request at once. Until then, allow each part separately below."
                onDeny={() => deny(ask.id)}
              />
            ) : (
              <RequestCard
                // A request that took another's place begins with its own points.
                key={ask.id}
                ask={ask}
                others={others(ask.threadId)}
                disabled={waiting}
                held={held}
                onAllow={(points) =>
                  act("access_job", WAITING_FOR_PASSWORD, {
                    threadId: ask.threadId,
                    chat: ask.chat,
                    ...jobArgs(points),
                    ...(reviewed && { reviewed }),
                  })
                }
                onDeny={() => deny(ask.id)}
              />
            ),
          )}
        </ul>
      )}
      {chatRequests.length > 0 && (
        <ChatRequests requests={chatRequests} act={act} waiting={waiting} />
      )}
      {folderAsks.length > 0 && <FolderRequests asks={folderAsks} act={act} waiting={waiting} />}
      {jobs !== null && jobs.length > 0 && (
        <ul aria-label="Chats at work on this computer" className="mt-2 flex flex-col gap-2">
          {jobs.map((job) => (
            <JobCard
              key={job.threadId}
              job={job}
              chat={job.chat}
              runs={
                machine === null ? [] : runs.filter((run) => run.record.machineId === machine.id)
              }
              disabled={waiting}
              onEnd={() => act("access_end_job", "Ending the access…", { threadId: job.threadId })}
              // While this chat asks for more, more is given in its request's card: that answers it.
              onExtend={
                asks.some(({ threadId }) => threadId === job.threadId)
                  ? undefined
                  : (minutes, then) =>
                      act(
                        "access_job",
                        WAITING_FOR_PASSWORD,
                        {
                          threadId: job.threadId,
                          chat: job.chat,
                          minutes,
                          folders: [],
                          sudoMinutes: null,
                        },
                        then,
                      )
              }
              menu={[
                ...(openChat === undefined || machine === null
                  ? []
                  : [{ label: "Open chat", onPick: () => openChat(job.threadId) }]),
                ...(granted.some(({ threadId }) => threadId === job.threadId)
                  ? []
                  : [
                      {
                        label: "Always allow this chat…",
                        onPick: () =>
                          act("access_add_chat", WAITING_FOR_PASSWORD, {
                            threadId: job.threadId,
                            chat: job.chat,
                          }),
                      },
                    ]),
              ]}
            />
          ))}
        </ul>
      )}
      {status !== null && jobs === null && (
        <>
          {steps}
          <p className="mt-2 text-xs text-t3">Each action requires your password.</p>
          {lasting}
        </>
      )}
      {!controls || elsewhere !== null ? (
        <div className="mt-2">
          <Button
            size="sm"
            variant={elsewhere !== null ? "outline" : "default"}
            disabled={waiting}
            onClick={() => now.setUp(elsewhere !== null)}
            className={WRAPS}
          >
            {busy === SETTING_UP
              ? busy
              : elsewhere !== null
                ? "Move agent access to this server"
                : forgotten
                  ? "Link this computer again"
                  : "Set up agent access"}
          </Button>
        </div>
      ) : null}
      {busy !== null && busy !== SETTING_UP && (
        <p role="status" className="mt-2 text-xs text-t2">
          {busy}
        </p>
      )}
      {failed !== null && (
        <p role="status" className="mt-2 text-xs text-bad-ink [overflow-wrap:anywhere]">
          {failed}
        </p>
      )}
      {(jobs !== null || history !== null) && (
        <div className="mt-3 flex items-center justify-between gap-2">
          {jobs !== null && (
            <Button
              size="sm"
              variant="outline"
              aria-expanded={allowing}
              className="max-sm:h-11"
              onClick={() => setAllowing(!allowing)}
            >
              Allow access…
            </Button>
          )}
          {history?.button}
        </div>
      )}
      {jobs !== null && !allowing && (granted.length > 0 || shared.length > 0) && (
        <p className="mt-2 text-xs text-t3">
          Allowed until you remove it:{" "}
          {[
            ...(granted.length === 0
              ? []
              : [`${granted.length} ${granted.length === 1 ? "chat" : "chats"}`]),
            ...(shared.length === 0
              ? []
              : [`${shared.length} ${shared.length === 1 ? "folder" : "folders"}`]),
          ].join(", ")}
          .
        </p>
      )}
      {jobs !== null && allowing && (
        <AllowAccess
          client={client}
          folder={folder}
          current={current}
          others={others}
          disabled={waiting || held}
          // A phone reaches this computer through the server both are linked to, which this window then shows.
          phones={
            elsewhere === null && status?.phones != null ? (
              <PhonesAllowed phones={status.phones} act={act} waiting={waiting} />
            ) : null
          }
          onAllow={(chat, points) =>
            act(
              "access_job",
              WAITING_FOR_PASSWORD,
              {
                threadId: chat.threadId,
                chat: chat.name,
                ...jobArgs(points),
                ...(reviewed && { reviewed }),
              },
              () => setAllowing(false),
            )
          }
        >
          {lasting}
          {steps}
        </AllowAccess>
      )}
      {history?.list}
      {sessions.length > 0 && (history === null || history.list !== null) && (
        <Sessions sessions={sessions} />
      )}
      {here.setUp && (removing || !controls) && state?.on !== true && (
        <Removal
          open={removing}
          disabled={waiting}
          onOpen={setRemoving}
          onRemove={() => {
            setRemoving(false);
            now.remove();
          }}
        />
      )}
      {done !== null && <Outcome done={done} />}
    </section>
  );
}

/** Takes agent access off this computer, once it is confirmed. */
function Removal({
  open,
  disabled,
  onOpen,
  onRemove,
}: {
  readonly open: boolean;
  readonly disabled: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly onRemove: () => void;
}): ReactNode {
  if (!open)
    return (
      <Button
        size="sm"
        variant="ghost"
        disabled={disabled}
        onClick={() => onOpen(true)}
        className={`mt-3 ${WRAPS}`}
      >
        Remove agent access…
      </Button>
    );
  return (
    <fieldset
      aria-label="Remove agent access from this computer?"
      className="mt-3 min-w-0 rounded-md border border-l2 px-3 py-2"
    >
      <p className="text-xs text-t2">
        Remove agent access from this computer? The server it is linked to will no longer list it,
        and the account and settings created during setup will be deleted. An administrator password
        is required.
      </p>
      <div className="mt-2 flex gap-2">
        <Button size="sm" variant="outline" className="max-sm:h-11" onClick={() => onOpen(false)}>
          Cancel
        </Button>
        <Button
          size="sm"
          variant="destructive"
          className="max-sm:h-11"
          disabled={disabled}
          onClick={onRemove}
        >
          Remove
        </Button>
      </div>
    </fieldset>
  );
}

/** What setup or remove did. */
function Outcome({ done }: { readonly done: Done }): ReactNode {
  return (
    <div role="status" className="mt-2 text-xs [overflow-wrap:anywhere]">
      <p className={done.ok ? "text-t2" : "text-bad-ink"}>
        {done.ok
          ? done.problems.length > 0
            ? `${done.title} Resolve the following before turning access on:`
            : `${done.title} Changes made to this computer:`
          : "The operation did not complete:"}
      </p>
      {done.problems.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-bad-ink">
          {done.problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      {done.changes.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-t3">
          {done.changes.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
