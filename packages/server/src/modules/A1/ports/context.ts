import type { SessionFilePath, ThreadId, UsagePauseHold } from "@omp-app/contracts";
import type { HelpersEvent, McpListing } from "@omp-app/contracts/chat-host";
import type { Logger } from "../../../logging";
import type { ProviderAccountStoreService } from "../accounts";
import type { AppLookStoreService } from "../app-look";
import type { AttachmentStoreService } from "../attachments";
import type { BackgroundJobStopStoreService } from "../background-jobs";
import type { CheckpointStoreService } from "../checkpoints";
import type { ConfigStoreService } from "../config";
import type { DraftStoreService } from "../drafts";
import type { ExtensionCatalogService } from "../extensions";
import type { searchWorkspaceFiles } from "../file-search";
import type { OmpCommandGatewayService } from "../gateway";
import type { readWorkspaceState } from "../git";
import type { GithubRefsService } from "../github-refs";
import type { readHostMetadata } from "../host";
import type { MemoryStoreService } from "../memory";
import type { ModelPreferenceStoreService } from "../model-preferences";
import type { NewChatStoreService } from "../new-chats";
import type { PasteFileStoreService } from "../paste-files";
import type { SessionPinStoreService } from "../pins";
import type { PlanDocumentStoreService } from "../plans";
import type { RuleStoreService } from "../rules";
import type { SecretStoreService } from "../secrets";
import type { SessionImportStoreService } from "../session-import";
import type { SessionFileStore } from "../sessions";
import type { SpeechRecordings, SpeechSettingsStore } from "../speech-to-text";
import type { UrlCatalogService } from "../url-catalog";
import type { LimitsByHarness, UsageLimitStoreService, UsageReadings } from "../usage-limits";
import type { WorkspaceFilesService } from "../workspace-files";
import type { A1EventPublisher, A1StreamActivity } from "./helper";
/** Stores and host seams composed by the main server; A1 handlers never create parallel stores. */
export interface A1PortContext {
  readonly sessionFileStore: SessionFileStore;
  readonly configStore: ConfigStoreService;
  readonly checkpointStore: CheckpointStoreService;
  readonly draftStore: DraftStoreService;
  readonly ompCommandGateway: OmpCommandGatewayService;
  readonly backgroundJobStopStore: BackgroundJobStopStoreService;
  readonly sessionPinStore: SessionPinStoreService;
  /** The model menu's stars and hidden models, in the app's data folder. */
  readonly modelPreferenceStore: ModelPreferenceStoreService;
  /** The app's look for every device (V258), in the app's data folder. */
  readonly appLookStore: AppLookStoreService;
  /** What the person's new chats begin as, in the app's data folder. */
  readonly newChatStore: NewChatStoreService;
  /** Voice input's settings and its recordings with their transcription queue (V259), in the app's data folder. */
  readonly speechSettings: SpeechSettingsStore;
  readonly speechRecordings: SpeechRecordings;
  /** omp's secrets for Hide Secrets, its `<agent folder>/secrets.yml`. */
  readonly secretStore: SecretStoreService;
  readonly providerAccountStore: ProviderAccountStoreService;
  readonly usageLimitStore: UsageLimitStoreService;
  /** Those of the other harnesses' accounts beside them. */
  readonly limitsByHarness: Pick<LimitsByHarness, "others" | "subscribeOthers" | "of">;
  /** Each usage window's readings over the last day and its pace (#2836). */
  readonly usageReadings: UsageReadings;
  /** omp's agent folder: its `mcp.json` holds the user's MCP servers (#16). */
  readonly agentDir: string;
  /**
   * The MCP servers as a chat has them whose harness runs none itself, so that it has no `/mcp`; undefined for one of
   * omp's. The chat has none of them where nothing runs in it.
   */
  readonly mcpServersOf?: (threadId: ThreadId) => Promise<McpListing> | undefined;
  /** Told as a page has changed omp's MCP config files. */
  readonly mcpChanged?: () => void;
  readonly extensionCatalog: ExtensionCatalogService;
  readonly attachmentStore: AttachmentStoreService;
  readonly memoryStore: MemoryStoreService;
  readonly sessionImportStore: SessionImportStoreService;
  readonly ruleStore: RuleStoreService;
  readonly githubRefs: GithubRefsService;
  readonly urlCatalog: UrlCatalogService;
  readonly planDocumentStore: PlanDocumentStoreService;
  readonly pasteFileStore: PasteFileStoreService;
  /** The Files panel's writes, trash and watches (#2782). */
  readonly workspaceFiles: WorkspaceFilesService;
  readonly readWorkspaceState?: typeof readWorkspaceState;
  readonly searchWorkspaceFiles?: typeof searchWorkspaceFiles;
  readonly readHostMetadata?: typeof readHostMetadata;
  readonly watchStreamActivity: A1StreamActivity;
  readonly publish: A1EventPublisher;
  /** Reports when a chat starts or settles a turn, with its folder and whose it is (`Harness.id`) before it has a file. */
  readonly processBusy?: {
    onBusyChange(listener: (threadId: ThreadId, busy: boolean) => void): () => void;
    folderOf: (threadId: ThreadId) => string | undefined;
    /** Undefined: omp's. */
    harnessOf: (threadId: ThreadId) => string | undefined;
  };
  /** The paused chats (omp's `/pause`) of this server's omps by folder, and each change of one, with the chat's folder. */
  readonly processPause?: {
    onPauseChange(
      listener: (threadId: ThreadId, folder: string, pausedAt: number | null) => void,
    ): () => void;
    pausedIn(folder: string): readonly { readonly id: ThreadId; readonly pausedAt: number }[];
  };
  /** Each time a chat's omp names it (#2798): the chat list reads that chat's file again for its title. */
  readonly processTitles?: {
    onTitleChange(listener: (threadId: ThreadId) => void): () => void;
  };
  /** The chats the app continues after a usage limit (#2781) by folder, and each change, with the chat's folder if known. */
  readonly processContinue?: {
    onContinueChange(
      listener: (
        threadId: ThreadId,
        folder: string | undefined,
        continuesAt: number | null,
      ) => void,
    ): () => void;
    continuingIn(
      folder: string,
    ): readonly { readonly id: ThreadId; readonly continuesAt: number }[];
  };
  /** The chats marked to pause at their usage limit (#2781 part 3) by folder, and each change, with the chat's folder. */
  readonly processUsagePause?: {
    onUsagePauseChange(
      listener: (
        threadId: ThreadId,
        folder: string,
        percent: number | null,
        hold: UsagePauseHold | null,
      ) => void,
    ): () => void;
    usagePausesIn(folder: string): readonly {
      readonly id: ThreadId;
      readonly percent: number;
      readonly hold: UsagePauseHold | null;
    }[];
  };
  /** What the server knows of the helpers of a chat that ended in the last day (`ChatHelpersBook`), by their ids. */
  readonly helperEnds?: (sessionFile: string) => ReadonlyMap<string, HelpersEvent["ended"][number]>;
  /** The session file of a chat that is open now. A new chat's file is named before omp writes it to disk. */
  readonly openSessionFile: (threadId: ThreadId) => SessionFilePath | undefined;
  /** The app's debug log; absent in tests and embeddings. */
  readonly logger?: Logger;
}
