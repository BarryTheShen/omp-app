/**
 * The chat host's model hub methods (`get_model_hub`, `assign_model_role`, `clear_model_role`, and the fallbacks,
 * presets and compaction limits of #2838): what omp's model hub (Alt+M) shows and does with roles, taken from omp 18.12.6
 * rule for rule. The rows are the hub's own (`pi-tui/src/overlays/model-hub.ts`, `model-browser.ts`) and the writes are
 * the hub's callbacks (`modes/controllers/selector-controller.ts:947-1203`), minus the terminal's status line and editor
 * border. Where omp shows a status line the methods return it; where omp shows an error they throw it.
 */
import { ThinkingLevel } from "@oh-my-pi/pi-agent-core/thinking";
import { getOAuthProviders } from "@oh-my-pi/pi-ai/oauth";
import { providerEntry } from "@oh-my-pi/pi-catalog/compat/providers";
import { getSupportedEfforts } from "@oh-my-pi/pi-catalog/model-thinking";
import { type Model, modelKind } from "@oh-my-pi/pi-catalog/types";
import {
  acquireModelRoleMutation,
  applyModelPreset as applyOmpModelPreset,
  deleteModelPreset as deleteOmpModelPreset,
  editSessionModelRole,
  findActiveModelPreset,
  formatModelPresetSwitch,
  getModelPresetNames,
  isValidModelPresetName,
  saveSessionModelPreset,
  sessionModelPresetInEffect,
} from "@oh-my-pi/pi-coding-agent/config/model-presets";
import { resolveModelRoleValue } from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { getRoleInfo } from "@oh-my-pi/pi-coding-agent/config/model-roles";
import { formatModelSelectorValue } from "@oh-my-pi/pi-coding-agent/config/model-selector";
import {
  cfgModelRoleStorage,
  hasSessionModelPresetEdits,
} from "@oh-my-pi/pi-coding-agent/config/model-settings";
import { createModelBrowserSource } from "@oh-my-pi/pi-coding-agent/modes/model-browser-source";
import {
  buildBrowserItems,
  resolveRoleAssignments,
  scopedRolePool,
  sortModelItems,
} from "@oh-my-pi/pi-coding-agent/modes/view-model/overlays/model-browser";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import {
  describeModelCompactionPoint,
  previewModelCompactionPoint,
  setModelCompactionPoint,
} from "@oh-my-pi/pi-coding-agent/session/model-compaction-threshold";
import {
  cfgDefaultThinkingLevel,
  cfgRetryFallbackChains,
} from "@oh-my-pi/pi-coding-agent/session/settings";
import {
  AUTO_THINKING,
  concreteThinkingLevel,
  parseConfiguredThinkingLevel,
} from "@oh-my-pi/pi-coding-agent/thinking/levels";
import type { ConfiguredThinkingLevel } from "@oh-my-pi/pi-coding-agent/utils/render-utils";
import type {
  ApplyModelPresetParams,
  AssignModelRoleParams,
  ClearModelRoleParams,
  CompactionPointParams,
  HubModel,
  HubProvider,
  HubRole,
  HubSignIn,
  ModelHub,
  ModelPresetParams,
  SetRoleFallbacksParams,
} from "@omp-app/contracts/chat-host";

/** How many recently used models omp's hub lists (`RECENT_LIMIT`, `model-hub.ts:319`). */
const RECENT_LIMIT = 15;

/**
 * omp's sidebar providers (`model-hub.ts:659-751`, #2838): those with available models, with their counts, and the
 * discoverable ones that have a sign-in stored or need none; then the catalog's others, not signed in, each with how to
 * sign in (`3457-3470`). Optional local endpoints never reached stay out, and a `--models` scope has none not signed in.
 */
function hubProviders(
  session: AgentSession,
  disabledProviders: () => readonly string[],
  allModels: ReadonlyArray<Model>,
  availableModels: ReadonlyArray<Model>,
  scoped: boolean,
): HubProvider[] {
  const registry = session.modelRegistry;
  let disabled: ReadonlySet<string>;
  try {
    disabled = new Set(disabledProviders());
  } catch {
    disabled = new Set();
  }
  const counts = new Map<string, number>();
  for (const model of availableModels)
    counts.set(model.provider, (counts.get(model.provider) ?? 0) + 1);
  const unlocked = new Set(counts.keys());
  const locked = new Set<string>();
  if (!scoped) {
    for (const model of allModels)
      if (!unlocked.has(model.provider) && !disabled.has(model.provider))
        locked.add(model.provider);
    for (const provider of registry.getDiscoverableProviders()) {
      if (unlocked.has(provider) || disabled.has(provider)) continue;
      // Discoverable without a stored sign-in: catalog-backed providers stay locked; keyless endpoints show, unless
      // they are optional ones discovery never reached.
      const authenticated = registry.authStorage.keys.source(provider) !== undefined;
      if (!authenticated && locked.has(provider)) continue;
      if (!authenticated) {
        const discovery = registry.getProviderDiscoveryState(provider);
        if (
          discovery?.optional &&
          (discovery.status === "idle" || discovery.status === "unavailable")
        )
          continue;
      }
      locked.delete(provider);
      unlocked.add(provider);
    }
  }
  const oauth = new Set(getOAuthProviders().map((provider) => provider.id));
  const signIn = (id: string): HubSignIn => {
    if (oauth.has(id)) return { kind: "oauth" };
    const vars = providerEntry(id)?.envVars ?? [];
    return vars.length > 0 ? { kind: "env", vars: [...vars] } : { kind: "config" };
  };
  const byName = (a: string, b: string): number => a.localeCompare(b);
  return [
    ...[...unlocked]
      .sort(byName)
      .map((id) => ({ id, models: counts.get(id) ?? 0, locked: false, signIn: null })),
    ...[...locked].sort(byName).map((id) => ({ id, models: 0, locked: true, signIn: signIn(id) })),
  ];
}

/**
 * Whether the hub's role edits stay with this chat (`modelRoleStorage: session`, or a chat on a model preset), as
 * omp's hub decides it (`model-browser-source.ts:61-65`, omp 19.8.9).
 */
function roleEditsStayWithChat(settings: AgentSession["settings"]): boolean {
  return (
    cfgModelRoleStorage.get(settings) === "session" ||
    sessionModelPresetInEffect(settings) !== undefined
  );
}

/**
 * The available model with this provider and id. One that is not in the catalog yet waits for omp's background
 * discovery first (a discovery-backed provider fills in seconds after start), as omp's own lookup does
 * (`rpc-mode.ts:959-965`).
 */
export async function findModel(session: AgentSession, provider: string, modelId: string) {
  const find = () =>
    session
      .getAvailableModels()
      .find((model) => model.provider === provider && model.id === modelId);
  const model = find();
  if (model) return model;
  await session.modelRegistry.awaitBackgroundRefresh();
  return find();
}

/**
 * A model a role other than Default takes, of any kind: omp's hub lists every kind for the roles that take it (the web
 * role takes search engines, `web/<id>`). Default switches the chat, so it looks up chat models only, as `set_model` does.
 */
async function findRoleModel(session: AgentSession, provider: string, modelId: string) {
  const find = () =>
    session.modelRegistry
      .getAvailable("all")
      .find((model) => model.provider === provider && model.id === modelId);
  const model = find();
  if (model) return model;
  await session.modelRegistry.awaitBackgroundRefresh();
  return find();
}

/**
 * The thinking levels a role assignment can apply to a model (`ModelHubComponent#thinkingOptionsFor`, `model-hub.ts`
 * 1329-1333). A model that does not reason gets none: no request sends reasoning for it, so `inherit`, `off` and `auto`
 * would all be no-ops. A reasoner without an effort dial keeps the always-on levels, and `auto` only where its
 * reasoning surface is verified.
 */
function thinkingOptionsFor(model: Model): ConfiguredThinkingLevel[] {
  if (!model.reasoning) return [];
  if (model.thinking?.unverified)
    return [ThinkingLevel.Inherit, ThinkingLevel.Off, ...getSupportedEfforts(model)];
  return [ThinkingLevel.Inherit, ThinkingLevel.Off, AUTO_THINKING, ...getSupportedEfforts(model)];
}

/**
 * What omp's hub shows for the chat: its roles with the model each resolves to, and the models a role can take. The
 * model pool is the hub's (`model-hub.ts:597-622`): the `--models` scope when the chat has one, else the registry's
 * catalog as it is now.
 */
export function readModelHub(session: AgentSession): ModelHub {
  const settings = session.settings;
  const source = createModelBrowserSource(settings, (model) => session.effectiveServiceTier(model));
  const registry = session.modelRegistry;
  const scoped = session.scopedModels;

  let allModels: ReadonlyArray<Model>;
  let availableModels: ReadonlyArray<Model>;
  if (scoped.length > 0) {
    const scopedModels = scoped.map((entry) => entry.model);
    try {
      allModels = scopedRolePool(scopedModels, registry);
    } catch {
      allModels = scopedModels;
    }
    availableModels = allModels;
  } else {
    allModels = registry.getAll("all");
    try {
      availableModels = registry.getAvailable("all");
    } catch {
      availableModels = [];
    }
  }
  const assignments = resolveRoleAssignments(source, allModels, availableModels);

  const infos = new Map(
    source.knownRoleIds
      .map((role) => [role, source.getRoleInfo(role)] as const)
      .filter(([, info]) => !info.hidden),
  );
  const roles: HubRole[] = [...infos].map(([role, info]) => {
    const assigned = assignments[role];
    return {
      role,
      tag: info.tag ?? null,
      name: info.name,
      section: info.section,
      value: settings.getModelRole(role) ?? null,
      provenance: settings.getModelRoleProvenance(role),
      model: assigned
        ? {
            provider: assigned.model.provider,
            modelId: assigned.model.id,
            name: assigned.model.name,
          }
        : null,
      thinkingLevel: assigned ? `${assigned.thinkingLevel}` : null,
      autoSelected: assigned?.autoSelected ?? false,
      fallbacks: [...(source.fallbackChains[role] ?? [])],
    };
  });
  // The hub's own order: models with a role first, then the most recently used, then by provider and recency.
  const items = buildBrowserItems(availableModels);
  sortModelItems(items, { roles: assignments, mruOrder: source.mruOrder });
  const models: HubModel[] = items.map(({ model }) => {
    // Where auto-compaction triggers, as the hub's preview shows it (`model-browser-source.ts:89`).
    const point = describeModelCompactionPoint(settings, model);
    return {
      provider: model.provider,
      modelId: model.id,
      name: model.name,
      contextWindow: model.contextWindow ?? null,
      reasoning: Boolean(model.reasoning),
      thinkingLevels: thinkingOptionsFor(model).map((level) => `${level}`),
      roles: [...infos].filter(([, info]) => info.accepts(model)).map(([role]) => role),
      compaction: {
        tokens: point.tokens ?? null,
        basis: point.basis ?? null,
        source: point.source,
        draft: point.draft ?? null,
      },
      kind: modelKind(model),
    };
  });
  // The available models in omp's most-recent order (`model-hub.ts:645-651`).
  const bySelector = new Map(items.map((item) => [item.selector, item.model]));
  const recent: string[] = [];
  for (const selector of source.mruOrder) {
    const model = bySelector.get(selector);
    if (model !== undefined) recent.push(`${model.provider}/${model.id}`);
    if (recent.length >= RECENT_LIMIT) break;
  }
  const live = session.model;
  const onPreset = sessionModelPresetInEffect(settings);
  return {
    storage: roleEditsStayWithChat(settings) ? "session" : cfgModelRoleStorage.get(settings),
    current: live ? { provider: live.provider, modelId: live.id } : null,
    roles,
    models,
    presets: {
      names: getModelPresetNames(settings),
      active: findActiveModelPreset(settings) ?? null,
      current: onPreset?.preset ?? null,
      edited: onPreset !== undefined && hasSessionModelPresetEdits(onPreset),
    },
    recent,
    providers: hubProviders(
      session,
      () => source.disabledProviders,
      allModels,
      availableModels,
      scoped.length > 0,
    ),
  };
}

/**
 * The hub's `onAssign` (`selector-controller.ts:1132-1229`, omp 19.6.1). `default` switches the live chat; any other role
 * writes its setting only. A chat on a model preset keeps the edit to itself until the preset is saved. The model is
 * looked up as `set_model` does, and its selector is `provider/id`, as the hub's rows have it.
 */
export async function assignModelRole(
  session: AgentSession,
  params: AssignModelRoleParams,
): Promise<{ readonly applied: boolean; readonly status: string }> {
  const model =
    params.role === "default"
      ? await findModel(session, params.provider, params.modelId)
      : await findRoleModel(session, params.provider, params.modelId);
  if (!model) throw new Error(`Model not found: ${params.provider}/${params.modelId}`);
  const settings = session.settings;
  const { role } = params;
  const thinkingLevel =
    params.thinkingLevel === undefined
      ? undefined
      : parseConfiguredThinkingLevel(params.thinkingLevel);
  const selector = `${model.provider}/${model.id}`;

  const releaseDefaultMutation = role === "default" ? await acquireModelRoleMutation() : undefined;
  const configuredStorage = cfgModelRoleStorage.get(settings);
  const targetScope = configuredStorage === "project" ? (params.scope ?? "project") : "global";
  const selectorValue = selector;
  const scopeLabel =
    configuredStorage === "project" ? `${targetScope === "project" ? "Project" : "Global"} ` : "";
  const defaultStatusLabel = configuredStorage === "project" ? `${scopeLabel}default` : "Default";
  const isAuto = thinkingLevel === AUTO_THINKING;
  const concreteThinking = isAuto || thinkingLevel === undefined ? undefined : thinkingLevel;
  try {
    if (roleEditsStayWithChat(settings)) {
      // The edit stays with the chat (recorded in its session file) until `/modelpreset save` writes it back. An
      // `auto` pick stays on the role's selector, so it never reaches the shared `defaultThinkingLevel`.
      if (role === "default") {
        const { switched } = await session.setModel(model, role, {
          selector,
          thinkingLevel: isAuto ? ThinkingLevel.Inherit : concreteThinking,
          persist: false,
        });
        if (!switched) return { applied: false, status: "" };
        if (isAuto) {
          session.setThinkingLevel(AUTO_THINKING, false);
        } else if (concreteThinking && concreteThinking !== ThinkingLevel.Inherit) {
          session.setThinkingLevel(concreteThinking);
        }
      }
      editSessionModelRole(
        settings,
        session,
        role,
        formatModelSelectorValue(selectorValue, thinkingLevel),
      );
      const roleInfo = getRoleInfo(role, settings);
      return {
        applied: true,
        status: `${roleInfo?.tag ?? roleInfo?.name ?? role} model ${selector} (this chat)`,
      };
    }
    if (role === "default") {
      // `auto` on the default role configures the active session. Other roles persist an explicit `:auto` suffix and
      // must not mutate the current model.
      const effectiveProvenance = settings.getModelRoleProvenance("default");
      const shadowedGlobal =
        configuredStorage === "project" &&
        targetScope === "global" &&
        (effectiveProvenance === "project" ||
          effectiveProvenance === "overlay" ||
          (effectiveProvenance === "runtime" &&
            settings.isProjectModelRoleRuntimeOverrideActive("default")));
      const shadowedProject =
        configuredStorage === "project" &&
        targetScope === "project" &&
        effectiveProvenance === "overlay";
      if (shadowedGlobal) {
        settings.setModelRole("default", formatModelSelectorValue(selectorValue, concreteThinking));
        if (isAuto) cfgDefaultThinkingLevel.set(settings, AUTO_THINKING);
      } else if (shadowedProject) {
        settings.setProjectModelRole(
          "default",
          formatModelSelectorValue(selectorValue, concreteThinking),
        );
        if (isAuto) cfgDefaultThinkingLevel.set(settings, AUTO_THINKING);
      } else {
        const { switched } = await session.setModel(model, role, {
          selector,
          thinkingLevel: isAuto ? ThinkingLevel.Inherit : concreteThinking,
          persist: targetScope === "global",
        });
        if (!switched) return { applied: false, status: "" };
        if (targetScope === "project") {
          settings.setProjectModelRole(
            "default",
            formatModelSelectorValue(selectorValue, concreteThinking),
          );
        }
        if (isAuto) {
          session.setThinkingLevel(AUTO_THINKING, true);
        } else if (concreteThinking && concreteThinking !== ThinkingLevel.Inherit) {
          session.setThinkingLevel(concreteThinking);
        }
      }
      return { applied: true, status: `${defaultStatusLabel} model ${selector}` };
    }
    // Other roles (smol, slow, custom): update settings, not the current model.
    const modelRoleValue = formatModelSelectorValue(selectorValue, thinkingLevel);
    if (targetScope === "project") {
      settings.setProjectModelRole(role, modelRoleValue);
    } else {
      settings.setModelRole(role, modelRoleValue);
    }
    const roleInfo = getRoleInfo(role, settings);
    return {
      applied: true,
      status: `${scopeLabel}${roleInfo?.tag ?? roleInfo?.name ?? role} model ${selector}`,
    };
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  } finally {
    releaseDefaultMutation?.();
  }
}

/**
 * The hub's `onFallbackChainChange` (`selector-controller.ts:1117-1129`, #2838): writes the role's chain to omp's
 * `retry.fallbackChains`, or clears it when empty, and says so in omp's words.
 */
export function setRoleFallbacks(
  session: AgentSession,
  params: SetRoleFallbacksParams,
): { readonly status: string } {
  const settings = session.settings;
  cfgRetryFallbackChains.setEntry(
    settings,
    params.role,
    params.chain.length > 0 ? params.chain : undefined,
  );
  const info = getRoleInfo(params.role, settings);
  const label = info?.tag ?? info?.name ?? params.role;
  return {
    status:
      params.chain.length > 0
        ? `${label} fallbacks ${params.chain.join(" → ")}`
        : `${label} fallbacks cleared`,
  };
}

/**
 * The hub's `onSavePreset` (`selector-controller.ts:1391-1399`, omp 19.6.1): the chat's roles as `name` (on a preset,
 * that preset's roles under the chat's own edits), then the chat goes on the saved preset, in omp's words. A name omp
 * does not take is refused with its message, as `/modelpreset save` says it.
 */
export function saveModelPreset(
  session: AgentSession,
  params: ModelPresetParams,
): { readonly status: string } {
  if (!isValidModelPresetName(params.name)) {
    throw new Error(
      `The preset name "${params.name}" is invalid. Start with a letter, then use letters, digits, - or _`,
    );
  }
  return { status: saveSessionModelPreset(session.settings, session, params.name).message };
}

/**
 * The hub's `onSwitchPreset` (`selector-controller.ts:1400-1416`, omp 19.6.1), and `/modelpreset clear` for a null
 * name: puts this chat on the preset (or on none), makes it the one new chats start on and moves the chat to its default
 * model, in omp's words; `clean` is false where omp warns instead (not found, unavailable, the model not switched).
 */
export async function applyModelPreset(
  session: AgentSession,
  params: ApplyModelPresetParams,
): Promise<{ readonly status: string; readonly clean: boolean }> {
  const name = params.name ?? undefined;
  const result = await applyOmpModelPreset(session.settings, session, name);
  return { status: formatModelPresetSwitch(name, result), clean: result.kind === "switched" };
}

/** `/modelpreset delete` (`builtin-modes.ts:984-995`, #2838): removes the preset from the global settings, in omp's words. */
export function deleteModelPreset(
  session: AgentSession,
  params: ModelPresetParams,
): { readonly status: string; readonly deleted: boolean } {
  const result = deleteOmpModelPreset(session.settings, params.name);
  if (result === "deleted")
    return { status: `Deleted model preset "${params.name}"`, deleted: true };
  if (result === "project")
    return {
      status: `A project or --config file defines the preset "${params.name}". Remove it there`,
      deleted: false,
    };
  return { status: `There is no preset ${params.name}.`, deleted: false };
}

/** The available model a compaction limit is for; omp's hub only offers those. */
async function compactionModel(session: AgentSession, params: CompactionPointParams) {
  const model = await findModel(session, params.provider, params.modelId);
  if (!model) throw new Error(`Model not found: ${params.provider}/${params.modelId}`);
  return model;
}

/** The hub's `previewCompactionPoint` (`selector-controller.ts:1173-1179`, #2838): omp's line for the typed limit. */
export async function previewCompactionPoint(
  session: AgentSession,
  params: CompactionPointParams,
): Promise<{ readonly preview: string | null }> {
  const model = await compactionModel(session, params);
  const tiers = session.modelRegistry.contextWindowTiers(model);
  return {
    preview: previewModelCompactionPoint(session.settings, model, params.input, tiers) ?? null,
  };
}

/**
 * The hub's `onCompactionPointChange` (`selector-controller.ts:1145-1172`, #2838): writes the model's own entry in
 * `compaction.modelThresholds`, or returns omp's warning when it opens the model's extended window and is not
 * `confirmed`. The entry can move the model between its window tiers, so omp's window policies are applied again
 * before the hub is read, as omp's hub does before it refreshes.
 */
export async function setCompactionPoint(
  session: AgentSession,
  params: CompactionPointParams,
): Promise<
  | { readonly kind: "saved"; readonly status: string }
  | { readonly kind: "confirm"; readonly message: string }
> {
  const model = await compactionModel(session, params);
  const tiers = session.modelRegistry.contextWindowTiers(model);
  const update = setModelCompactionPoint(session.settings, model, params.input, {
    ...(tiers === undefined ? {} : { tiers }),
    confirmed: params.confirmed === true,
  });
  if (update.kind === "confirm") return { kind: "confirm", message: update.message };
  await session.modelRegistry.reapplyModelPolicies();
  const summary = update.summary === undefined ? "" : ` · ${update.summary}`;
  return {
    kind: "saved",
    status: `Compaction limit for ${model.provider}/${model.id}, ${update.described}${summary}`,
  };
}

/**
 * The hub's `onUnassign` (`selector-controller.ts:1235-1320`, omp 19.6.1): clears the role's setting in the chosen layer,
 * or for this chat alone while it is on a model preset. Clearing `default` can expose another persisted default; when
 * that changes the effective default, or the live chat runs another model, the chat switches to it without writing it
 * back (`switchedTo`, which omp reports as "Default model: …").
 */
export async function clearModelRole(
  session: AgentSession,
  params: ClearModelRoleParams,
): Promise<{ readonly status: string; readonly switchedTo: string | null }> {
  const settings = session.settings;
  const { role } = params;
  const releaseDefaultMutation = role === "default" ? await acquireModelRoleMutation() : undefined;
  const configuredStorage = cfgModelRoleStorage.get(settings);
  const targetScope = configuredStorage === "project" ? (params.scope ?? "project") : "global";
  const scopeLabel =
    configuredStorage === "project" ? `${targetScope === "project" ? "Project" : "Global"} ` : "";
  try {
    if (roleEditsStayWithChat(settings)) {
      editSessionModelRole(settings, session, role, undefined);
      const roleInfo = getRoleInfo(role, settings);
      return {
        status: `${roleInfo?.tag ?? roleInfo?.name ?? role} role cleared (this chat)`,
        switchedTo: null,
      };
    }
    const previousEffectiveRoleValue =
      role === "default" ? settings.getModelRole("default") : undefined;
    if (targetScope === "project") {
      settings.clearProjectModelRole(role);
    } else {
      settings.setModelRole(role, undefined);
    }
    const roleInfo = getRoleInfo(role, settings);
    const status = `${scopeLabel}${roleInfo?.tag ?? roleInfo?.name ?? role} role cleared. omp selects the model automatically`;
    // Clearing either persisted scope can also remove a captured runtime override. When that changes the effective
    // default, or the live session runs a different model than it (an earlier in-session pick that a project role
    // shadows), resolve the exposed persisted layer and switch the live session without writing it back to global
    // settings. Overlay and runtime provenance remain authoritative and session-neutral.
    if (role !== "default") return { status, switchedTo: null };
    const fallbackRoleValue = settings.getModelRole("default");
    const fallbackProvenance = settings.getModelRoleProvenance("default");
    const exposesPersistedFallback =
      fallbackProvenance === "project" || fallbackProvenance === "global";
    if (!fallbackRoleValue || !exposesPersistedFallback) return { status, switchedTo: null };
    const scopedModels = session.scopedModels.map((entry) => entry.model);
    const availableModels = scopedModels.length > 0 ? scopedModels : session.getAvailableModels();
    const resolved = resolveModelRoleValue(fallbackRoleValue, availableModels, { settings });
    const live = session.model;
    const liveDiffers =
      !live ||
      !resolved.model ||
      live.provider !== resolved.model.provider ||
      live.id !== resolved.model.id;
    if (!resolved.model || (fallbackRoleValue === previousEffectiveRoleValue && !liveDiffers)) {
      return { status, switchedTo: null };
    }
    const fallbackModel = resolved.model;
    const isAuto = resolved.thinkingLevel === AUTO_THINKING;
    let concreteThinking = concreteThinkingLevel(resolved.thinkingLevel);
    let isAutoFromDefault = false;
    if (!resolved.explicitThinkingLevel && !concreteThinking) {
      const defaultLevel = parseConfiguredThinkingLevel(cfgDefaultThinkingLevel.get(settings));
      if (defaultLevel === AUTO_THINKING) {
        isAutoFromDefault = true;
      } else if (defaultLevel) {
        concreteThinking = defaultLevel;
      }
    }
    const effectiveIsAuto = isAuto || isAutoFromDefault;
    const { switched } = await session.setModel(fallbackModel, "default", {
      persist: false,
      thinkingLevel: effectiveIsAuto
        ? ThinkingLevel.Inherit
        : (concreteThinking ?? ThinkingLevel.Inherit),
    });
    if (!switched) return { status, switchedTo: null };
    if (effectiveIsAuto) {
      session.setThinkingLevel(AUTO_THINKING, true);
    } else if (concreteThinking && concreteThinking !== ThinkingLevel.Inherit) {
      session.setThinkingLevel(concreteThinking);
    }
    return { status, switchedTo: `${fallbackModel.provider}/${fallbackModel.id}` };
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  } finally {
    releaseDefaultMutation?.();
  }
}
