import type { AppClient } from "@omp-app/client";
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import {
  Bot,
  FolderTree,
  Gauge,
  Globe,
  Hammer,
  Layers,
  ListChecks,
  type LucideIcon,
  MessageCircleQuestion,
  MonitorCog,
  Network,
} from "lucide-react";
import type { ReactNode } from "react";
import type { ChatController, ChatTarget } from "../chat/controller";
import type { ChatFeature, Lacks } from "../chat/harness";
import { AccessPanel } from "./access/AccessPanel";
import { AgentsPanel } from "./agents/AgentsPanel";
import { BrowserPanel } from "./browser/BrowserPanel";
import { BtwPanel } from "./btw/BtwPanel";
import { FilesPanel } from "./files/FilesPanel";
import { JobsPanel } from "./jobs/JobsPanel";
import { PortsPanel } from "./ports/PortsPanel";
import { ProgressPanel } from "./progress/ProgressPanel";
import { UsagePanel } from "./usage/UsagePanel";
import { WorkbenchPanel } from "./workbench/WorkbenchPanel";

/**
 * What a panel draws from: the app's client, the chat list's folder, the chat in the middle or under what lies over it
 * (null when there is none), and the app's dialogs a panel may open.
 */
export interface PanelContext {
  readonly client: AppClient;
  readonly folder: FolderPath;
  readonly chat: ChatController | null;
  /** Opens the goal dialog for a chat (the palette's "Set a goal for this chat…"). */
  readonly openGoal: (chat: ChatController) => void;
  /** Opens a chat in front; none where the panel has no chats to open. */
  readonly openChat?: (target: ChatTarget) => void;
  /** Opens a file of the folder over the chat's room; none on a phone. */
  readonly openFileWide?: (path: WorkspaceRelativePath) => void;
}

/**
 * A panel of the side column: its tab and what it draws. A new panel is one file under `panels/` and one line below,
 * with a tour of its own.
 */
export interface Panel {
  readonly id: string;
  readonly title: string;
  readonly icon: LucideIcon;
  /** What it shows of a chat: a chat with none of these has no such panel. Left out: it is every chat's. */
  readonly needs?: readonly ChatFeature[];
  readonly render: (context: PanelContext) => ReactNode;
}

/** How many panels stand in a phone's bar; the rest are under More. */
export const BAR_PANELS = 4;

/** The panels in their order, those used most first: the phone app's too (`apps/native/src/panelTabs.ts`). */
export const PANELS: readonly Panel[] = [
  {
    id: "workbench",
    title: "Workbench",
    icon: Hammer,
    needs: ["appTools"],
    render: ({ client, chat, openChat }) => (
      <WorkbenchPanel
        client={client}
        chat={chat}
        {...(openChat === undefined ? {} : { openChat })}
      />
    ),
  },
  {
    id: "progress",
    title: "Progress",
    icon: ListChecks,
    needs: ["goal", "plan", "todos"],
    render: ({ chat, openGoal }) => <ProgressPanel chat={chat} openGoal={openGoal} />,
  },
  {
    id: "files",
    title: "Files",
    icon: FolderTree,
    render: ({ client, folder, chat, openFileWide }) => (
      <FilesPanel
        client={client}
        folder={folder}
        chat={chat}
        {...(openFileWide === undefined ? {} : { openFileWide })}
      />
    ),
  },
  {
    id: "jobs",
    title: "Jobs",
    icon: Layers,
    needs: ["jobs"],
    render: ({ chat }) => <JobsPanel chat={chat} />,
  },
  {
    id: "agents",
    title: "Subagents",
    icon: Bot,
    needs: ["subagents"],
    render: ({ chat }) => <AgentsPanel chat={chat} />,
  },
  {
    id: "usage",
    title: "Usage",
    icon: Gauge,
    render: ({ client, chat }) => <UsagePanel client={client} chat={chat} />,
  },
  {
    id: "btw",
    title: "Side questions",
    icon: MessageCircleQuestion,
    needs: ["asides"],
    render: ({ chat }) => <BtwPanel chat={chat} />,
  },
  {
    id: "ports",
    title: "Ports",
    icon: Network,
    render: ({ client }) => <PortsPanel client={client} />,
  },
  {
    id: "browser",
    title: "Browser",
    icon: Globe,
    render: ({ client, chat, openChat }) => (
      <BrowserPanel client={client} current={chat?.threadId ?? null} openChat={openChat} />
    ),
  },
  {
    id: "access",
    title: "Agent access",
    icon: MonitorCog,
    render: ({ client, folder, chat, openChat }) => (
      <AccessPanel
        client={client}
        folder={folder}
        current={chat?.threadId ?? null}
        openChat={openChat}
      />
    ),
  },
];

/** The panels of a chat that lacks `lacks`. */
export const panelsOf = (lacks: Lacks): readonly Panel[] =>
  PANELS.filter(({ needs }) => needs === undefined || needs.some((each) => !lacks.has(each)));

/** The panel shown for `id`: that one, or the first where the chat has none, or no panel has the id (an older version's). */
export function panelOf(id: string, lacks: Lacks): Panel | undefined {
  const panels = panelsOf(lacks);
  return panels.find((panel) => panel.id === id) ?? panels[0];
}
