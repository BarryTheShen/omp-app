import { writeFile } from "node:fs/promises";
import { UPDATES as WEB_UPDATES, TOURS as WEB_TOURS } from "../../ui/src/tour/tours";
import { available } from "../qml/keys.mjs";

// The tour vocabulary used by the web app. A new desktop step cannot silently acquire an unmapped selector.
const TOUR_NAMES: Record<string, true> = {
  "access-panel": true, "add-secret": true, "attach-files": true, "browser-panel": true, "btw-panel": true,
  "chat-list": true, "chat-list-edge": true, "chat-list-hide": true, "chat-list-show": true, "compaction-limit": true,
  "connection": true, "dashboard": true, "dashboard-button": true, "debug-log": true, "devices": true,
  "files-panel": true, "folder": true, "folder-menu": true, "group-tools": true, "inbox": true, "inbox-button": true,
  "jobs-panel": true, "keys": true, "message-box": true, "middle": true, "model": true, "model-hub": true, "model-menu": true,
  "model-presets": true, "model-roles-link": true, "model-star": true, "new-chat": true, "omp-updates": true,
  "open-a-folder": true, "open-folder": true, "pair-new-device": true, "palette": true, "paused": true, "phone-top-bar": true, "chat-details-button": true,
  "plan": true, "plus": true, "plus-sheet": true, "ports-panel": true, "provider-accounts": true,
  "provider-sign-in": true, "questions": true, "questions-hidden": true, "quick-panel": true,
  "quick-prompts-key": true, "role-fallbacks": true, "search-by-meaning": true, "search-chats": true,
  "search-engines": true, "search-order": true, "send-button": true, "server": true, "settings": true,
  "settings-sheet": true, "settings-tab-app": true, "settings-tab-appearance": true, "settings-tab-interaction": true,
  "settings-tab-providers": true, "setting-rows": true, "side-panel": true,
  "side-panel-rail": true, "style": true, "terminal-fold": true, "theme": true, "theme-gallery": true, "thinking": true,
  "to-all": true, "todos": true, "transcript": true, "usage-budget": true, "usage-pause": true, "voice-input": true, "watches": true,
  "whats-new-button": true, "whats-new-list": true, "workbench-panel": true, "your-yes": true,
};

// These are the objectNames actually installed in Qt QML. Names not present here remain visible in the generated source
// data but make the tour unsupported instead of starting at the wrong element.
const QT_TOUR_ITEMS: Record<string, true> = {
  "access-panel": true, "add-secret": true, "attach-files": true, "browser-panel": true,
  "chat-list": true, "chat-list-edge": true, "chat-list-hide": true, "compaction-limit": true, "composer-menu": true,
  "connection": true, "dashboard": true, "dashboard-button": true, "debug-log": true, "devices": true,
  "files-panel": true, "folder": true, "folder-menu": true, "group-tools": true, "inbox": true,
  "inbox-button": true, "jobs-panel": true, "keys": true, "message-box": true, "middle": true, "model": true, "model-hub": true,
  "model-menu": true, "model-presets": true, "model-roles-link": true, "model-star": true, "new-agent": true, "new-chat": true,
  "omp-updates": true, "open-a-folder": true, "open-folder": true, "palette": true, "paused": true,
  "pair-new-device": true, "plan": true, "ports-panel": true, "provider-accounts": true, "provider-sign-in": true,
  "questions": true, "questions-hidden": true, "role-fallbacks": true, "search-by-meaning": true,
  "search-chats": true, "search-engines": true, "search-order": true, "send-button": true, "server": true,
  "settings": true, "settings-sheet": true, "settings-tab-app": true, "settings-tab-appearance": true,
  "settings-tab-interaction": true, "settings-tab-providers": true, "setting-rows": true,
  "shell-mode": true, "side-panel": true, "side-panel-rail": true, "style": true, "terminal-fold": true, "theme": true,
  "theme-gallery": true, "thinking": true, "thinking-menu": true, "transcript": true, "usage-budget": true,
  "to-all": true, "todos": true,
  "usage-pause": true, "voice-input": true, "watches": true, "whats-new-button": true, "whats-new-list": true,
  "workbench-panel": true, "your-yes": true,
};

const namedTarget = (selector: string | null): string | null => {
  if (selector === null) return null;
  const matches = selector.match(/\[data-tour="([^"]+)"\]/g);
  if (!matches || matches.length === 0) return null;
  const last = matches[matches.length - 1];
  return last.slice(12, -2);
};
const QT_TARGET_BY_WEB_NAME: Record<string, string> = {
  "btw-panel": "questions",
};
const QT_TARGET_BY_SELECTOR: Record<string, string> = {
  "chat-list": "chat-list",
  "[data-tour=\"chat-list\"] [aria-label=\"New agent\"]": "new-agent",
  "[data-slot=\"dropdown-menu-content\"]": "thinking-menu",
};
const qtTarget = (selector: string | null, webTarget: string | null): string | null => {
  const own = selector === null ? undefined : QT_TARGET_BY_SELECTOR[selector];
  if (own !== undefined) return own;
  return webTarget === null ? null : QT_TARGET_BY_WEB_NAME[webTarget] || webTarget;
};

const convertTour = (tour: (typeof WEB_TOURS)[number]) => {
  const steps = tour.steps.map((step) => {
    const target = namedTarget(step.target);
    const itemTarget = qtTarget(step.target, target);
    const desktopStep = !step.phoneOnly && !step.tabletOnly;
    if (desktopStep && target !== null && TOUR_NAMES[target] !== true) {
      throw new Error(`${tour.id}: desktop step uses unlisted data-tour target ${target}`);
    }
    let action = step.action;
    let missingAction: string | undefined;
    if (step.action.kind === "appears" || step.action.kind === "disappears") {
      const actionName = namedTarget(step.action.selector);
      const actionTarget = qtTarget(step.action.selector, actionName);
      action = { ...step.action, selector: actionTarget };
      if (actionTarget === null || QT_TOUR_ITEMS[actionTarget] !== true) missingAction = step.action.selector;
    }
    if (step.action.kind === "keys" && !available(step.action.key)) missingAction = step.action.key;
    const missingTarget = step.target !== null && (itemTarget === null || QT_TOUR_ITEMS[itemTarget] !== true)
      ? step.target
      : undefined;
    return {
      ...step,
      target,
      qtTarget: itemTarget,
      ...(missingTarget !== undefined ? { missingTarget } : {}),
      ...(missingAction !== undefined ? { missingAction } : {}),
      action,
    };
  });
  const desktopSteps = steps.filter((step) => !step.phoneOnly && !step.tabletOnly);
  const supported = desktopSteps.length > 0 && desktopSteps.every((step) =>
    step.missingTarget === undefined && step.missingAction === undefined,
  );
  return { ...tour, supported, steps };
};

const tours = WEB_TOURS.map(convertTour);
const updates = WEB_UPDATES.map((update) => ({ ...update, tours: update.tours.map((tour) => tour.id) }));
const output = `// Generated by apps/qt/tools/tours-qt.ts from apps/ui/src/tour/tours.ts.\nexport const TOURS = ${JSON.stringify(tours, null, 2)};\n\nexport const UPDATES = ${JSON.stringify(updates, null, 2)};\n\nexport function tourStep(tour, index) {\n  return tour.steps[index] ?? null;\n}\nexport function nextStep(tour, index) {\n  return Math.min(Math.max(0, tour.steps.length - 1), index + 1);\n}\nexport function previousStep(index) {\n  return Math.max(0, index - 1);\n}\nexport function updatesNewestFirst(updates) {\n  return [...updates].sort((a, b) => Date.parse(b.when) - Date.parse(a.when));\n}\n`;
await writeFile(new URL("../qml/tours.mjs", import.meta.url), output);
console.log(`Wrote ${tours.length} tours (${tours.filter((tour) => tour.supported).length} supported) and ${updates.length} updates.`);
