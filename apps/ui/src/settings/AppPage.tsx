import type { AppClient } from "@omp-app/client";
import { ChevronRight, Sparkles } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { Switch } from "@/components/ui/switch";
import { setGroupTools, useGroupTools } from "../chat/groupTools";
import { ServerSection } from "../desktop/ServerSection";
import { KeyList } from "../palette/Shortcuts";
import { usePhone } from "../phone";
import { PushSection } from "../push/PushSection";
import { StylePicker } from "../theme/StylePicker";
import { ThemeGallery } from "../theme/ThemeGallery";
import { ThemeSwitch } from "../theme/ThemeSwitch";
import { AgentsSection } from "./AgentsSection";
import { AppVersionSection } from "./AppVersionSection";
import { appSectionAnchor } from "./appSections";
import { DebugLog } from "./DebugLog";
import { Devices } from "./Devices";
import { Line } from "./Line";
import { LookScopeSwitch } from "./LookScope";
import { OmpSection } from "./OmpSection";
import { QuickPromptsSection } from "./QuickPromptsSection";
import { SearchSection } from "./SearchSection";
import type { SettingsPlace } from "./SettingsPage";
import { SetupSection } from "./SetupSection";
import { SharingSection } from "./SharingSection";
import { VoiceSection } from "./VoiceSection";
import { WakeUpsSection } from "./WakeUpsSection";
import { WatchesSection } from "./WatchesSection";
import { YourYesSection } from "./YourYesSection";

/**
 * The app's own settings, before omp's tabs: how it looks, a phone's quick prompts, the server it is connected to, the
 * omp it runs (and its automatic updates, where a job beside the app makes them), the devices paired with it, its debug
 * log, and its keys; on a phone also What's new, which a desktop has at the list's foot.
 * It opens at its `place`: at the server, with the cursor in the desktop window's field for another server's link.
 */
export function AppPage({
  client,
  place,
  onWhatsNew,
}: {
  readonly client: AppClient;
  readonly place: SettingsPlace;
  readonly onWhatsNew: () => void;
}): ReactNode {
  const phone = usePhone();
  const groupTools = useGroupTools();
  return (
    <section aria-label="App settings">
      <h2 className="pt-5 text-lg font-medium text-t1">App</h2>
      <p className="mt-1 text-sm text-t2">
        Version, appearance, server connection, omp, paired devices,{" "}
        {phone ? "and debug log" : "debug log and keyboard shortcuts"}.
      </p>
      <Anchor id="version" />
      <AppVersionSection client={client} />
      <Anchor id="setup" />
      <SetupSection client={client} />
      {phone && (
        <button
          type="button"
          data-tour="whats-new-button"
          className="mt-4 flex h-13 w-full items-center gap-3 rounded-lg border border-l2 px-3 text-left text-base text-t1"
          onClick={onWhatsNew}
        >
          <Sparkles aria-hidden="true" className="size-4 text-t2" />
          <span className="min-w-0 flex-1">What's new</span>
          <ChevronRight aria-hidden="true" className="size-4 text-t3" />
        </button>
      )}
      <Anchor id="look" />
      <h3 className="mt-6 text-xs font-medium text-t3">Appearance</h3>
      <LookScopeSwitch />
      <Line
        title="Theme"
        words="Match the system, or always use light or dark. Select the light and dark themes below."
      >
        <ThemeSwitch />
      </Line>
      <div className="pt-1">
        <p className="text-sm text-t1">Style</p>
        <p className="mt-0.5 text-xs text-t3">
          The fonts, shapes and spacing of the app. Every style works with every theme.
        </p>
        <StylePicker />
      </div>
      <Anchor id="themes" />
      <ThemeGallery />
      <Anchor id="group-tools" />
      <Line
        title="Group tool calls"
        tour="group-tools"
        ruled
        words={
          <>
            Two or more tool calls in a row are shown as one line, including omp's short lines
            between them (&ldquo;Checking the queue:&rdquo;). The line shows the current action and
            the number of calls. Select the line to see each call.
          </>
        }
      >
        <Switch
          aria-label="Group tool calls"
          checked={groupTools}
          onCheckedChange={(next) => setGroupTools(next)}
        />
      </Line>
      <AgentsSection client={client} />
      <Anchor id="your-yes" />
      <YourYesSection client={client} />
      <Anchor id="wake-ups" />
      <WakeUpsSection client={client} />
      <Anchor id="watches" />
      <WatchesSection client={client} />
      <Anchor id="voice" />
      <VoiceSection client={client} />
      <Anchor id="notifications" />
      <PushSection client={client} />
      {phone && <Anchor id="quick-prompts" />}
      {phone && <QuickPromptsSection />}
      <Anchor id="server" />
      <ServerSection focusLink={place === "server"} />
      <Anchor id="omp" />
      <OmpSection client={client} />
      <Anchor id="search" opensHere={place === "search"} />
      <SearchSection client={client} />
      <Anchor id="devices" />
      <Devices client={client} />
      <Anchor id="sharing" />
      <SharingSection client={client} />
      <Anchor id="debug-log" />
      <DebugLog client={client} />
      {!phone && (
        <>
          <Anchor id="keys" />
          <h3 className="mt-6 mb-3 text-xs font-medium text-t3">Keyboard shortcuts</h3>
          <KeyList />
        </>
      )}
    </section>
  );
}

/** Where a section starts, for Settings search to open the page there (`appSections.ts`). */
function Anchor({
  id,
  opensHere = false,
}: {
  readonly id: string;
  /** The page was opened for this section. */
  readonly opensHere?: boolean;
}): ReactNode {
  const at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!opensHere) return;
    // After the page's own start at its top.
    const frame = requestAnimationFrame(() => at.current?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [opensHere]);
  return (
    <span ref={at} id={appSectionAnchor(id)} aria-hidden="true" className="block scroll-mt-4" />
  );
}
