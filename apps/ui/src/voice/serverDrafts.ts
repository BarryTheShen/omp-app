/**
 * Settings → App → Voice input's form, for the web app's section and the iPhone app's alike: the choices it offers,
 * a transcription server being edited, and what is saved from one.
 */
import type {
  SpeechLanguage,
  SpeechServer,
  SpeechServerApi,
  SpeechServerInput,
} from "@omp-app/contracts";

export const LANGUAGES: readonly { value: SpeechLanguage; label: string }[] = [
  { value: "auto", label: "Any language" },
  { value: "zh-en", label: "Chinese and English (mixed)" },
  { value: "zh", label: "Chinese" },
  { value: "en", label: "English" },
];
export const APIS: readonly { value: SpeechServerApi; label: string }[] = [
  { value: "chat-audio", label: "Chat with audio (llama.cpp)" },
  { value: "transcriptions", label: "Transcriptions (vLLM, OpenAI)" },
];
export const KEEP: readonly { value: string; label: string }[] = [
  { value: "7", label: "7 days" },
  { value: "14", label: "14 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
];
/** At most this many servers. */
export const SERVERS_MAX = 4;

/** A server being edited: its fields, and a key typed in (empty keeps the kept one). */
export interface Draft {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly api: SpeechServerApi;
  readonly model: string;
  readonly hasKey: boolean;
  readonly key: string;
  readonly removeKey: boolean;
}

export const draftOf = (server: SpeechServer): Draft => ({ ...server, key: "", removeKey: false });

/** A new server's empty form, with its id. */
export const newDraft = (id: string): Draft => ({
  id,
  name: "",
  url: "",
  api: "chat-audio",
  model: "",
  hasKey: false,
  key: "",
  removeKey: false,
});

export function inputOf(draft: Draft): SpeechServerInput {
  const { id, name, url, api, model } = draft;
  return {
    id,
    name: name.trim() === "" ? id : name.trim(),
    url: url.trim(),
    api,
    model: model.trim(),
    ...(draft.key !== "" ? { key: draft.key } : draft.removeKey ? { key: null } : {}),
  };
}
