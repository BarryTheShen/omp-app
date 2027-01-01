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
  readonly render: (context: PanelContext) => ReactNode;
}

/**
 * The panels in their order: usage, the subagents, the goal and the checklist, the background jobs, Workbench's threads,
 * then the side questions.
 */
export const PANELS: readonly Panel[] = [
  {
    id: "usage",
    title: "Usage",
    icon: Gauge,
    render: ({ client, chat }) => <UsagePanel client={client} chat={chat} />,
  },
  {
    id: "agents",
    title: "Subagents",
    icon: Bot,
    render: ({ chat }) => <AgentsPanel chat={chat} />,
  },
  {
    id: "progress",
    title: "Progress",
    icon: ListChecks,
    render: ({ chat, openGoal }) => <ProgressPanel chat={chat} openGoal={openGoal} />,
  },
  {
    id: "jobs",
    title: "Jobs",
    icon: Layers,
    render: ({ client, chat }) => <JobsPanel client={client} chat={chat} />,
  },
  {
    id: "workbench",
    title: "Workbench",
    icon: Hammer,
    render: ({ client, chat, openChat }) => (
      <WorkbenchPanel
        client={client}
        chat={chat}
        {...(openChat === undefined ? {} : { openChat })}
      />
    ),
  },
  {
    id: "btw",
    title: "Questions",
    icon: MessageCircleQuestion,
    render: ({ chat }) => <BtwPanel chat={chat} />,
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
