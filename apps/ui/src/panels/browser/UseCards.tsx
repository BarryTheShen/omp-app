/** The chats in the person's own browser, each on a card: what it does there, live, and what the person can do about it. */
import type { AppClient } from "@omp-app/client";
import type { BrowserTab, BrowserUse, BrowserUseDoes, ThreadId } from "@omp-app/contracts";
import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ChatTarget } from "../../chat/controller";
import { useWatched } from "../../dashboard/useSeen";
import { useWaitProbe } from "../../perf/waits";
import {
  awakeWords,
  type ChatsInOwnBrowser,
  cardOf,
  DOES,
  nameOf,
  siteOf,
  type UseCard,
  useChatPicture,
} from "./uses";

/** As the cards of Agent access (`panels/access/cards.tsx`). */
const CARD = "flex flex-col gap-2 rounded-md border border-l2 border-l-4 px-3 pt-2.5 pb-3";
const SIDE: Record<UseCard["tone"], string> = {
  waits: "border-l-warn",
  works: "border-l-ok",
  rests: "",
};
const LOOK: Record<BrowserUseDoes, "default" | "outline" | "secondary" | "destructive"> = {
  allow: "default",
  always: "secondary",
  deny: "outline",
  take: "outline",
  give: "default",
  stop: "destructive",
  end: "outline",
  close: "outline",
};

export function UseCards({
  client,
  chats,
  current,
  openChat,
  onShow,
  onFail,
}: {
  readonly client: AppClient;
  readonly chats: ChatsInOwnBrowser;
  /** The chat beside the panel: its card does not open it. */
  readonly current: ThreadId | null;
  readonly openChat: ((target: ChatTarget) => void) | undefined;
  /** Brings a tab to the front in the browser. */
  readonly onShow: (tab: string) => void;
  readonly onFail: (failure: unknown) => void;
}): ReactNode {
  if (chats.uses.length === 0) return null;
  return (
    <>
      <ul aria-label="Chats in your browser" className="flex flex-col gap-2">
        {chats.uses.map((use) => (
          <Card
            key={use.chat}
            client={client}
            use={use}
            where={chats.where}
            onOpen={
              openChat === undefined || use.chat === current
                ? undefined
                : () => openChat({ kind: "existing", threadId: use.chat, sessionFile: null })
            }
            onDoes={(does) => void chats.press(use.chat, does).catch(onFail)}
            onShow={onShow}
          />
        ))}
      </ul>
      {chats.awake !== null && <p className="text-xs text-t3">{awakeWords(chats.awake)}</p>}
    </>
  );
}

function Card({
  client,
  use,
  where,
  onOpen,
  onDoes,
  onShow,
}: {
  readonly client: AppClient;
  readonly use: BrowserUse;
  readonly where: string | null;
  readonly onOpen: (() => void) | undefined;
  readonly onDoes: (does: BrowserUseDoes) => void;
  readonly onShow: (tab: string) => void;
}): ReactNode {
  const { tone, title, lines, live, tabs, does } = cardOf(use, where);
  const page = use.tabs.find(({ id }) => id === use.at);
  return (
    <li aria-label={use.title} className={`${CARD} ${SIDE[tone]}`}>
      <div>
        <h4 className="text-[0.8125rem] font-medium text-t1 [overflow-wrap:anywhere]">
          {onOpen === undefined ? (
            title
          ) : (
            <button
              type="button"
              title="Open the chat"
              className="text-left underline-offset-2 hover:underline"
              onClick={onOpen}
            >
              {title}
            </button>
          )}
        </h4>
        {lines.map((line) => (
          <p key={line} className="mt-0.5 text-xs text-t2 [overflow-wrap:anywhere]">
            {line}
          </p>
        ))}
      </div>
      {live && (
        <div>
          <Picture client={client} chat={use.chat} />
          <p className="mt-1.5 truncate text-[0.8125rem] text-t1">{page && nameOf(page)}</p>
          {use.state === "works" && <p className="min-h-4 truncate text-xs text-t3">{use.doing}</p>}
        </div>
      )}
      {tabs !== null &&
        (tabs.folded ? (
          <FoldedTabs title={tabs.title} tabs={use.tabs} onShow={onShow} />
        ) : (
          <div>
            <h5 className="text-xs text-t3">{tabs.title}</h5>
            <Tabs tabs={use.tabs} onShow={onShow} />
          </div>
        ))}
      <div className="flex flex-wrap justify-end gap-2">
        {does.map((each, index) => (
          <Button
            key={each}
            size="sm"
            variant={LOOK[each]}
            className={`max-sm:h-11 ${index === 0 && does.length > 1 ? "mr-auto" : ""}`}
            onClick={() => onDoes(each)}
          >
            {DOES[each]}
          </Button>
        ))}
      </div>
    </li>
  );
}

/** The tab a chat is in, small; its room is there before the picture. */
function Picture({
  client,
  chat,
}: {
  readonly client: AppClient;
  readonly chat: ThreadId;
}): ReactNode {
  const place = useRef<HTMLDivElement>(null);
  const watched = useWatched(place);
  const picture = useChatPicture(client, chat, watched);
  useWaitProbe(client, "browser: a chat's page", watched && picture === null, "browser");
  return (
    <div ref={place} className="aspect-video overflow-hidden rounded border border-l2 bg-l1">
      {picture !== null && (
        <img
          alt="Current page"
          draggable={false}
          src={`data:image/jpeg;base64,${picture.data}`}
          className="h-full w-full object-cover object-top"
        />
      )}
    </div>
  );
}

/** A list of tabs behind a line that counts them. */
export function FoldedTabs({
  title,
  tabs,
  onShow,
}: {
  readonly title: string;
  readonly tabs: readonly BrowserTab[];
  readonly onShow: (tab: string) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const Fold = open ? ChevronDown : ChevronRight;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-left text-xs text-t2 hover:text-t1 max-sm:min-h-11"
        onClick={() => setOpen(!open)}
      >
        {title}
        <Fold className="size-3.5 shrink-0" aria-hidden />
      </button>
      {open && <Tabs tabs={tabs} onShow={onShow} />}
    </div>
  );
}

function Tabs({
  tabs,
  onShow,
}: {
  readonly tabs: readonly BrowserTab[];
  readonly onShow: (tab: string) => void;
}): ReactNode {
  return (
    <ul className="-mx-1.5 flex flex-col">
      {tabs.map((tab) => (
        <li key={tab.id} className="min-w-0">
          <button
            type="button"
            title="Show in your browser"
            className="block w-full min-w-0 rounded px-1.5 py-1 text-left hover:bg-l1 max-sm:min-h-11"
            onClick={() => onShow(tab.id)}
          >
            <span className="block truncate text-xs text-t1">{nameOf(tab)}</span>
            <span className="block truncate text-xs text-t3">{siteOf(tab)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
