import type { Api, Model } from "@oh-my-pi/pi-ai";
import { getOAuthProviders } from "@oh-my-pi/pi-ai/oauth";
import type { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import {
  disabledProviderIds,
  resolveRoutedModelSelector,
} from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import type { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { getRestorableSessionModels } from "@oh-my-pi/pi-coding-agent/session/session-context";
import type { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { providerWord, signedOutWords } from "@omp-app/contracts/chat-host";

/**
 * The model a saved chat was on, when omp knows it and only its provider's sign-in is missing: given to omp as the chat's
 * model, the chat opens on it, and its next message works as soon as someone signed in. omp itself refuses such a chat
 * (`SessionModelRestoreError`) and stops, which left nothing to read, no word of why, and no chat to sign in from.
 * Undefined when omp restores the chat's model by itself, or knows it no more: then omp's refusal stands.
 */
export function signedOutModel(
  sessionManager: Pick<SessionManager, "getBranch" | "getLastModelChangeRole">,
  registry: ModelRegistry,
  settings: Settings,
): Model<Api> | undefined {
  const byRole: Record<string, string> = {};
  for (const entry of sessionManager.getBranch())
    if (entry.type === "model_change" && entry.model) byRole[entry.role ?? "default"] = entry.model;
  const off = disabledProviderIds(settings);
  const known = getRestorableSessionModels(byRole, sessionManager.getLastModelChangeRole())
    .map((selector) => resolveRoutedModelSelector(registry, selector)?.model)
    .filter((model) => model !== undefined && !off.has(model.provider));
  return known.some((model) => model !== undefined && registry.hasConfiguredAuth(model))
    ? undefined
    : known[0];
}

/** A message was refused for want of a sign-in, and the chat has said so. */
export class SignedOut extends Error {}

/** What the chat says while nobody is signed in to its model's provider. */
export function signedOutHint(provider: string): string {
  const listed = getOAuthProviders().find(({ id }) => id === provider)?.name;
  return signedOutWords(providerWord(provider, listed));
}
