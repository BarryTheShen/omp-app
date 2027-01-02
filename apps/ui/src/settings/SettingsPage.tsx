import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type ConfigWriteLayer,
  type ConfigWriteValue,
  type FolderPath,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { ChevronLeft, ChevronRight, Search, TriangleAlert } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ChatController } from "../chat/controller";
import { useNewChatsOn } from "../chat/newChatsOn";
import { useLate } from "../late";
import { OMP } from "../ompName";
import { ShareSwitch } from "../panels/ports/ShareSwitch";
import { SavedSecrets } from "../secrets/SavedSecrets";
import { shortVersion, useAppVersions } from "./AboutSection";
import { AppPage } from "./AppPage";
import {
  APP_SECTIONS,
  type AppSection,
  appSectionAnchor,
  appSectionsMatching,
  findsSharing,
} from "./appSections";
import {
  loadSettingsData,
  type SettingDef,
  type SettingsData,
  type SettingsTab,
  settingsDataNow,
} from "./data";
import { Fold } from "./Fold";
import { leaveField, useLeftFirst } from "./leaveField";
import { McpServers } from "./McpServers";
import { ModelRoles } from "./ModelRoles";
import {
  changedHere,
  codeParts,
  type Entries,
  firstFound,
  forTerminal,
  inForce,
  matches,
  roomy,
  sections,
  shown,
  TERMINAL_FOLD,
  valueText,
  wide,
} from "./model";
import { ProgramSignIns } from "./ProgramSignIns";
import { signInAnchor } from "./programSignIn";
import { SearchKeys } from "./SearchKeys";
import { SettingControl } from "./SettingControl";
import { SignIn } from "./SignIn";
import { type Config, useConfig } from "./useConfig";

/** The app's own tab, before omp's. */
const APP_TAB = "app";
const words = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * Where the settings open: the app's tab, its Server section with the cursor in the link field, its search by meaning, or
 * the sign-in of a program that runs chats (`HarnessInfo.id`).
 */
export type SettingsPlace = "app" | "server" | "search" | { readonly signIn: string };

/**
 * omp's settings in one sheet, as Tern's prefs page: tabs with what changed, search, and each row's Reset. On a phone it
 * fills the screen as iOS Settings does: the sections as rows with ›, each opening a screen of its own with ‹ back.
 */
export function SettingsPage({
  client,
  folder,
  controller,
  phone,
  place,
  open,
  onOpenChange,
  onWhatsNew,
}: {
  readonly client: AppClient;
  /** The open folder, whose own settings the scope switch reaches. */
  readonly folder: FolderPath;
  /** The chat focused when the settings opened: provider sign-in runs in it. */
  readonly controller: ChatController | null;
  readonly phone: boolean;
  readonly place: SettingsPlace;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Opens What's new: on a phone the App page has its row, as the list has no menu for it. */
  readonly onWhatsNew: () => void;
}): ReactNode {
  const drawn = useLeftFirst(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {drawn && (
        <SettingsSheet
          client={client}
          folder={folder}
          controller={controller}
          phone={phone}
          place={place}
          onClose={() => onOpenChange(false)}
          onWhatsNew={onWhatsNew}
        />
      )}
    </Dialog>
  );
}

function SettingsSheet({
  client,
  folder,
  controller,
  phone,
  place,
  onClose,
  onWhatsNew,
}: {
  readonly client: AppClient;
  readonly folder: FolderPath;
  readonly controller: ChatController | null;
  readonly phone: boolean;
  readonly place: SettingsPlace;
  readonly onClose: () => void;
  readonly onWhatsNew: () => void;
}): ReactNode {
  const [data, setData] = useState<SettingsData | null>(settingsDataNow);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    loadSettingsData().then(
      (loaded) => alive && setData(loaded),
      (failure: unknown) =>
        alive && setProblem(`Could not load the settings. ${asSentence(words(failure))}`),
    );
    return () => {
      alive = false;
    };
  }, []);
  const [thisFolder, setThisFolder] = useState(false);
  const layer: ConfigWriteLayer = thisFolder ? "project" : "global";
  const config = useConfig(client, thisFolder ? { layer, folder } : { layer, folder: null });
  const versions = useAppVersions(client);
  // On a phone the tab list comes first, then the chosen tab; elsewhere, or for the Server section, the app's own tab.
  const [tabId, setTabId] = useState<string | null>(
    typeof place === "object" ? "providers" : phone && place === "app" ? null : APP_TAB,
  );
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const { programs } = useNewChatsOn(client);
  /** The App page's sections the search found. */
  const appSections = appSectionsMatching(needle, phone, APP_SECTIONS, programs.length > 0);
  /** The page's scroller: a section, and a search, open at its top, not where the page before was scrolled to. */
  const pageRef = useRef<HTMLDivElement>(null);
  const searching = needle !== "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new section, or a search begun or ended, starts at the top
  useEffect(() => {
    pageRef.current?.scrollTo({ top: 0 });
  }, [tabId, searching]);
  /** The section to show, by its element's id: after the scroll to the top above, the page goes to it. */
  const [goTo, setGoTo] = useState<string | null>(
    typeof place === "object" ? signInAnchor(place.signIn) : null,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a page of omp's settings is there once they are read
  useEffect(() => {
    if (goTo === null) return;
    const section = document.getElementById(goTo);
    if (section === null) return;
    section.scrollIntoView({ block: "start" });
    setGoTo(null);
  }, [goTo, data]);
  const openSection = (id: string): void => {
    setQuery("");
    setTabId(APP_TAB);
    setGoTo(appSectionAnchor(id));
  };

  const byKey = useMemo(() => new Map((data?.settings ?? []).map((def) => [def.key, def])), [data]);
  const read = (key: string): unknown => {
    const def = byKey.get(key);
    if (def !== undefined) return inForce(def, config.entries);
    const entry = config.entries.get(key);
    return entry === undefined || entry.secret ? undefined : entry.value;
  };
  const visible = (data?.settings ?? []).filter((def) => shown(def, read, config.entries));
  const changedIn = (tab: string): number =>
    visible.filter((def) => def.tab === tab && changedHere(config.entries.get(def.key), layer))
      .length;
  const tab = data?.tabs.find((each) => each.id === tabId) ?? null;
  const appOpen = needle === "" && tabId === APP_TAB;
  // On a phone a search shows its results under the field, in the list's place, so the field (and the keyboard) stays.
  const showPage = !phone || tabId !== null;
  const choose = (id: string): void => {
    leaveField();
    setQuery("");
    setTabId(id);
  };

  /** A phone's Done, 44 px, where a desktop has the sheet's ×. */
  const done = (
    <Button variant="ghost" className="h-11 shrink-0 px-3 text-t1" onClick={onClose}>
      Done
    </Button>
  );
  const searchField = (
    <label
      className={`flex shrink-0 items-center gap-2 rounded-md border border-l2 px-2 text-t3 focus-within:border-ring ${phone ? "h-11" : "h-8 tablet:h-11"}`}
    >
      <Search className="size-3.5 shrink-0" />
      <input
        type="search"
        aria-label="Search settings"
        placeholder="Search"
        // biome-ignore lint/a11y/noAutofocus: the sheet opens to find a setting
        autoFocus={!phone}
        value={query}
        className="min-w-0 flex-1 self-stretch bg-transparent text-sm text-t1 outline-none placeholder:text-t3"
        onChange={(event) => setQuery(event.target.value)}
        // Enter opens the first App section the search found, as a click on it would: from the field a keyboard reached
        // a result only after tabbing through every section (desktop live test, round 13).
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          const [first] = appSections;
          if (first === undefined) return;
          event.preventDefault();
          openSection(first.id);
        }}
      />
    </label>
  );
  const sections = (
    <ul className="min-h-0 flex-1 overflow-y-auto">
      <li>
        <button
          type="button"
          data-tour="settings-tab-app"
          aria-current={appOpen ? "page" : undefined}
          className={`flex w-full items-center rounded-md px-2 text-left ${phone ? "h-13 text-base text-t1" : `h-8 text-sm tablet:h-11 ${appOpen ? "bg-l2 text-t1" : "text-t2 hover:bg-l1 hover:text-t1"}`}`}
          onClick={() => choose(APP_TAB)}
        >
          <span className="min-w-0 flex-1 truncate">App</span>
          {phone && <ChevronRight aria-hidden="true" className="size-4 text-t3" />}
        </button>
      </li>
      <li aria-hidden className="px-2 pt-3 pb-1 text-xs text-t3">
        {OMP}
      </li>
      {(data?.tabs ?? []).map((each) => {
        const count = changedIn(each.id);
        const current = needle === "" && each.id === tabId;
        return (
          <li key={each.id}>
            <button
              type="button"
              aria-current={current ? "page" : undefined}
              aria-label={count > 0 ? `${each.label}, ${count} changed` : each.label}
              data-tour={`settings-tab-${each.id}`}
              className={`flex w-full items-center gap-2 rounded-md px-2 text-left ${phone ? "h-13 text-base text-t1" : `h-8 text-sm tablet:h-11 ${current ? "bg-l2 text-t1" : "text-t2 hover:bg-l1 hover:text-t1"}`}`}
              onClick={() => choose(each.id)}
            >
              <span className="min-w-0 flex-1 truncate">{each.label}</span>
              {count > 0 && <span className="text-xs text-accent-ink">{count} changed</span>}
              {phone && <ChevronRight aria-hidden="true" className="size-4 text-t3" />}
            </button>
          </li>
        );
      })}
    </ul>
  );
  // What runs, at a glance for troubleshooting: omp, the server's omp-app, and in the desktop window the desktop app.
  const version = data !== null && (
    <p className="px-1 text-xs text-t3">
      {[
        `${OMP} ${data.omp}`,
        versions.server !== null && `${brand.name} ${shortVersion(versions.server)}`,
        versions.desktop !== null && `desktop ${shortVersion(versions.desktop)}`,
      ]
        .filter(Boolean)
        .join(" · ")}
    </p>
  );
  /** Whose settings a change goes to: omp's own, for every folder, or this folder's. */
  const scope = (
    <>
      <ToggleGroup
        aria-label="Settings apply to"
        size="sm"
        spacing={0.5}
        className={`rounded-lg border border-l2 p-0.5 ${phone ? "w-full" : ""}`}
        value={[thisFolder ? "folder" : "every"]}
        onValueChange={(next: string[]) => {
          leaveField();
          if (next[0] !== undefined) setThisFolder(next[0] === "folder");
        }}
      >
        <ToggleGroupItem
          value="every"
          className={`text-t3 hover:text-t1 aria-pressed:bg-l2 aria-pressed:text-t1 ${phone ? "h-10 flex-1 text-sm" : "h-6 px-2 text-xs tablet:h-11"}`}
        >
          All folders
        </ToggleGroupItem>
        <ToggleGroupItem
          value="folder"
          className={`text-t3 hover:text-t1 aria-pressed:bg-l2 aria-pressed:text-t1 ${phone ? "h-10 flex-1 text-sm" : "h-6 px-2 text-xs tablet:h-11"}`}
        >
          This folder
        </ToggleGroupItem>
      </ToggleGroup>
      <span className={`min-w-0 text-xs text-t3 ${phone ? "px-1" : "truncate"}`}>
        {thisFolder
          ? `Saved in ${folder.split("/").filter(Boolean).at(-1) ?? folder}/.omp for this folder only`
          : "Saved for all folders"}
      </span>
    </>
  );
  const unreadable = (problem ?? config.problem) !== null && (
    <p role="alert" className="pt-4 text-sm text-bad-ink">
      {problem ?? `Could not load the settings. ${asSentence(config.problem ?? "")}`}
    </p>
  );
  const results = data !== null && needle !== "" && (
    <SearchResults
      client={client}
      data={data}
      defs={visible}
      sections={appSections}
      onOpenSection={openSection}
      needle={needle}
      config={config}
      layer={layer}
    />
  );

  // A phone's first screen: the title and Done, the search field, then the sections, or what the search found.
  const phoneList = (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-3 pt-1 pb-3">
      <div className="flex h-11 items-center">
        <p className="min-w-0 flex-1 px-1 text-base font-semibold text-t1">Settings</p>
        {done}
      </div>
      {searchField}
      {searching ? (
        <div
          ref={pageRef}
          className="@container flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pb-8"
        >
          {scope}
          {unreadable}
          {results}
        </div>
      ) : (
        <nav aria-label="Settings sections" className="flex min-h-0 flex-1 flex-col gap-2">
          {sections}
          {version}
        </nav>
      )}
    </div>
  );
  const nav = (
    <nav
      aria-label="Settings sections"
      className="flex min-h-0 w-56 shrink-0 flex-col gap-2 border-r border-l2 p-3"
    >
      <p className="px-1 text-sm font-medium text-t1">Settings</p>
      {searchField}
      {sections}
      {version}
    </nav>
  );

  return (
    <DialogContent
      data-tour="settings-sheet"
      showCloseButton={!phone}
      className={
        phone
          ? // The whole screen, inside the safe areas, as a phone's own Settings.
            "fixed inset-0 flex h-full max-h-none w-full max-w-none flex-row gap-0 overflow-hidden rounded-none p-0 pt-(--safe-top) pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left) ring-0 sm:max-w-none"
          : // No wider than the safe area: a phone on its side keeps it clear of the Dynamic Island and the corners.
            "flex h-[min(780px,94dvh)] w-[min(1080px,calc(96vw-var(--safe-left)-var(--safe-right)))] max-w-none flex-row gap-0 overflow-hidden p-0 sm:max-w-none"
      }
    >
      <DialogTitle className="sr-only">Settings</DialogTitle>
      {phone ? !showPage && phoneList : nav}
      {showPage && (
        <main className="flex min-w-0 flex-1 flex-col">
          <header
            className={
              phone
                ? "flex flex-col gap-2 border-b border-l2 px-3 pt-1 pb-3"
                : // As high with the switch as without it (the App page), so the page under it stays in place.
                  "flex min-h-13 flex-wrap items-center gap-2 border-b border-l2 px-5 py-2.5 pr-12"
            }
          >
            {phone && (
              <div className="flex h-11 items-center gap-1">
                <Button
                  variant="ghost"
                  className="-ml-2 h-11 shrink-0 text-t2"
                  onClick={() => {
                    leaveField();
                    setQuery("");
                    setTabId(null);
                  }}
                >
                  <ChevronLeft />
                  Settings
                </Button>
                {/* The page's own heading names it, as iOS Settings' large titles do. */}
                <span className="flex-1" />
                {done}
              </div>
            )}
            {/* omp's settings only: the App page's are the app's own, which no folder has. */}
            {!appOpen ? scope : !phone && <span className="text-xs text-t3">App settings</span>}
          </header>
          <div
            ref={pageRef}
            className={`@container min-h-0 flex-1 overflow-y-auto pb-8 ${phone ? "px-3" : "px-5"}`}
          >
            {unreadable}
            {!phone && results}
            {appOpen && <AppPage client={client} place={place} onWhatsNew={onWhatsNew} />}
            {data !== null && needle === "" && tab !== null && (
              <TabPage
                tab={tab}
                defs={visible.filter((def) => def.tab === tab.id)}
                config={config}
                layer={layer}
                first={
                  tab.id === "providers" ? (
                    <>
                      <SignIn client={client} controller={controller} />
                      <ProgramSignIns client={client} folder={folder} />
                      <SearchKeys client={client} controller={controller} onClose={onClose} />
                      <SavedSecrets client={client} />
                    </>
                  ) : tab.id === "tools" ? (
                    <McpServers client={client} folder={folder} controller={controller} />
                  ) : tab.id === "model" ? (
                    <ModelRoles client={client} controller={controller} onClose={onClose} />
                  ) : null
                }
              />
            )}
          </div>
        </main>
      )}
    </DialogContent>
  );
}

function TabPage({
  tab,
  defs,
  config,
  layer,
  first,
}: {
  readonly tab: SettingsTab;
  readonly defs: readonly SettingDef[];
  readonly config: Config;
  readonly layer: ConfigWriteLayer;
  /** What the tab shows before omp's settings (the Providers tab's sign-in). */
  readonly first: ReactNode;
}): ReactNode {
  const { here, terminal } = forTerminal(defs);
  const changed = terminal.filter((def) => changedHere(config.entries.get(def.key), layer)).length;
  return (
    <section aria-label={tab.label}>
      <h2 className="pt-5 text-lg font-medium text-t1">{tab.label}</h2>
      <p className="mt-1 text-sm text-t2">{tab.lead}</p>
      {first}
      <Sections tab={tab} defs={here} config={config} layer={layer} />
      {terminal.length > 0 && (
        <Fold
          title={TERMINAL_FOLD.title}
          tour="terminal-fold"
          words={TERMINAL_FOLD.words}
          aside={changed > 0 ? `${changed} changed · ${terminal.length}` : String(terminal.length)}
          className="mt-8 border-t border-l2 pt-3"
        >
          <Sections tab={tab} defs={terminal} config={config} layer={layer} />
        </Fold>
      )}
      {defs.length === 0 && <p className="mt-6 text-sm text-t3">No settings here.</p>}
    </section>
  );
}

function Sections({
  tab,
  defs,
  config,
  layer,
}: {
  readonly tab: SettingsTab;
  readonly defs: readonly SettingDef[];
  readonly config: Config;
  readonly layer: ConfigWriteLayer;
}): ReactNode {
  return sections(tab, defs).map(({ group, defs: rows }) => (
    <Fragment key={group ?? ""}>
      {group !== null && <h3 className="mt-6 text-xs font-medium text-t3">{group}</h3>}
      <div className={group === null ? "mt-4" : "mt-1"}>
        {rows.map((def) => (
          <SettingRow key={def.key} def={def} config={config} layer={layer} needle="" />
        ))}
      </div>
    </Fragment>
  ));
}

function SearchResults({
  client,
  data,
  defs,
  sections,
  onOpenSection,
  needle,
  config,
  layer,
}: {
  readonly client: AppClient;
  readonly data: SettingsData;
  readonly defs: readonly SettingDef[];
  /** The App page's own sections the search found (`appSections.ts`): each opens the page there. */
  readonly sections: readonly AppSection[];
  readonly onOpenSection: (id: string) => void;
  readonly needle: string;
  readonly config: Config;
  readonly layer: ConfigWriteLayer;
}): ReactNode {
  /** The search whose finds are all asked for. */
  const [whole, setWhole] = useState<string | null>(null);
  const found = defs.filter((def) => matches(def, needle));
  const first = whole === needle ? found : firstFound(found, needle);
  const sharing = findsSharing(needle);
  if (found.length === 0 && sections.length === 0 && !sharing)
    return <p className="pt-5 text-sm text-t3">No settings match “{needle}”.</p>;
  return (
    <section aria-label="Search results">
      {sections.length > 0 && (
        <>
          <h2 className="mt-6 text-xs font-medium text-t3">App</h2>
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              className="flex w-full items-center gap-3 border-b border-l1 py-3 text-left"
              onClick={() => onOpenSection(section.id)}
            >
              <span className="min-w-0 flex-1 text-sm text-t1">
                {marked(section.title, needle)}
              </span>
              <span className="text-xs text-t3">Open</span>
              <ChevronRight aria-hidden="true" className="size-4 text-t3" />
            </button>
          ))}
        </>
      )}
      {sharing && (
        <>
          <h2 className="mt-6 text-xs font-medium text-t3">Ports panel</h2>
          <ShareSwitch client={client} />
        </>
      )}
      {data.tabs.map((tab) => {
        const rows = first.filter((def) => def.tab === tab.id);
        if (rows.length === 0) return null;
        return (
          <Fragment key={tab.id}>
            <h2 className="mt-6 text-xs font-medium text-t3">{tab.label}</h2>
            {rows.map((def) => (
              <SettingRow key={def.key} def={def} config={config} layer={layer} needle={needle} />
            ))}
          </Fragment>
        );
      })}
      {first.length < found.length && (
        <Button size="sm" variant="outline" className="mt-4" onClick={() => setWhole(needle)}>
          Show more: {found.length - first.length}
        </Button>
      )}
    </section>
  );
}

/** The search's match marked in a text. */
function marked(text: string, needle: string): ReactNode {
  if (needle === "") return text;
  const at = text.toLowerCase().indexOf(needle);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-sm bg-accent/25 text-t1">{text.slice(at, at + needle.length)}</mark>
      {text.slice(at + needle.length)}
    </>
  );
}

/** Says that a change is still on its way, once it takes long: the control shows it from the press on. */
function SavingLate(): ReactNode {
  return (
    <span role="status" className="text-xs text-t3">
      {useLate() && "Saving…"}
    </span>
  );
}

function SettingRow({
  def,
  config,
  layer,
  needle,
}: {
  readonly def: SettingDef;
  readonly config: Config;
  readonly layer: ConfigWriteLayer;
  readonly needle: string;
}): ReactNode {
  const [problem, setProblem] = useState<string | null>(null);
  /** The changes of it on their way. */
  const [saving, setSaving] = useState(0);
  const [resets, setResets] = useState(0);
  const entries: Entries = config.entries;
  const entry = entries.get(def.key);
  const changed = changedHere(entry, layer);
  // A variable the setting declares wins over every file while it is set: the row says so and cannot be edited.
  const variable = entry?.source === "env" ? (entry.overriddenBy ?? "a variable") : null;
  const write = async (value: ConfigWriteValue | "unset"): Promise<boolean> => {
    setProblem(null);
    setSaving((count) => count + 1);
    try {
      await config.write(def.key, value);
      return true;
    } catch (failure) {
      setProblem(`Could not save the setting. ${asSentence(words(failure))}`);
      return false;
    } finally {
      setSaving((count) => count - 1);
    }
  };
  const control = (
    <SettingControl
      // Reset takes what is typed in the field along.
      key={resets}
      def={def}
      entry={entry}
      value={inForce(def, entries)}
      disabled={variable !== null || !config.loaded}
      write={write}
    />
  );
  const reset = changed && variable === null && (
    <Button
      size="sm"
      variant="ghost"
      className="tablet:h-11"
      aria-label={`Reset ${def.label}`}
      onClick={() => {
        setResets((count) => count + 1);
        void write("unset");
      }}
    >
      Reset
    </Button>
  );
  /*
   * In a narrow page (a phone, a side panel) the control stands beside the label and the words run under both; what
   * needs more room than that (a text, long choices) goes under the words. Beside them it left them a column of one or
   * two words a line.
   */
  const place = wide(def)
    ? "col-span-2 mt-2"
    : roomy(def)
      ? "col-span-2 mt-2 flex items-center gap-2 @lg:col-span-1 @lg:col-start-2 @lg:row-span-3 @lg:row-start-1 @lg:mt-0"
      : "col-start-2 row-start-1 flex items-center gap-2 @lg:row-span-3";
  return (
    <div className="border-b border-l1 py-3 last:border-b-0">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4">
        <div className="col-start-1 row-start-1 flex items-center gap-1.5 self-center text-sm text-t1 @lg:self-start">
          <span>{marked(def.label, needle)}</span>
          {changed && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    role="img"
                    aria-label={`Changed from default: ${valueText(def, def.default)}`}
                    className="size-1.5 shrink-0 rounded-full bg-accent-ink"
                  />
                }
              />
              <TooltipContent side="top">
                Changed from default: {valueText(def, def.default)}
              </TooltipContent>
            </Tooltip>
          )}
          {saving > 0 && <SavingLate />}
        </div>
        <div className={`col-span-2 row-start-2 ${wide(def) ? "" : "@lg:col-span-1"}`}>
          {/* Under 80 characters a line: 54ch, as this font's "0" (what ch measures) is wider than most letters. */}
          <p className="mt-0.5 max-w-[54ch] text-xs leading-relaxed text-pretty text-t3">
            {def.terminalOnly === true && needle !== "" && (
              <span className="text-t2">Terminal only. </span>
            )}
            {codeParts(def.description).map(({ text, code }, at) =>
              code ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text, always in their order
                <code key={at} className="rounded-sm bg-l1 px-1 font-mono text-t2">
                  {marked(text, needle)}
                </code>
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text, always in their order
                <Fragment key={at}>{marked(text, needle)}</Fragment>
              ),
            )}
          </p>
          {def.warning !== undefined && (
            <p className="mt-1 flex max-w-[54ch] items-center gap-1 text-xs text-pretty text-warn-ink">
              <TriangleAlert className="size-3.5 shrink-0" />
              {def.warning}
            </p>
          )}
          {variable !== null && (
            <p className="mt-1 max-w-[54ch] text-xs text-pretty text-t2">
              ${variable} controls this setting while the variable is set.
            </p>
          )}
          {problem !== null && (
            <p role="alert" className="mt-1 text-xs text-bad-ink">
              {problem}
            </p>
          )}
        </div>
        {wide(def) && <div className="col-start-2 row-start-1">{reset}</div>}
        <div className={place}>
          {control}
          {!wide(def) && reset}
        </div>
      </div>
    </div>
  );
}
