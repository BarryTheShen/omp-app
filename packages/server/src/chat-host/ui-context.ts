/**
 * The host's UI context (SDK plan H5.2d): omp's `ExtensionUIContext` for extensions and tools, over the protocol, as
 * omp's RPC mode builds it (18.12.6 `modes/rpc/rpc-mode.ts:1030-1276, 1425-1619`).
 * - A dialog is a request to the server, answered with omp's fields. omp's own abort and timeout close it with the
 *   dialog's default and tell the server (`ui_cancel`); an answer after that is dropped.
 * - A call that needs no answer is an event.
 * - What only omp's terminal can draw (components, header and footer, themes, raw input) is not offered.
 */
import {
  type ExtensionApprovalAnswer,
  type ExtensionApprovalPrompt,
  type ExtensionAskDialogQuestion,
  type ExtensionAskDialogResult,
  type ExtensionAskDialogSubmitResult,
  type ExtensionFormDialogResult,
  type ExtensionUIContext,
  type ExtensionUIDialogOptions,
  type ExtensionUISelectItem,
  type ExtensionWidgetOptions,
  getExtensionUISelectOptionLabel,
  timedOutAskDialogResult,
} from "@oh-my-pi/pi-coding-agent/extensibility/extensions";
import type { ExtensionTheme } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/render-types";
import type { AutocompleteProviderFactory } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import type { SessionUiTeardown } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import type { Theme } from "@oh-my-pi/pi-tui/theme/contract";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
import {
  type AskAnswer,
  type ChatHostHostMethod,
  type ChatHostHostMethodMap,
  type ChatHostResponse,
  HOST_METHOD_ANSWERS,
  MessageHost,
  type SelectDialog,
  type SignInLink,
  type UiEvent,
  type ValueAnswer,
} from "@omp-app/contracts/chat-host";
// omp's `.tsx` modules are outside its package exports (`./*` maps to `src/*.ts`): loaded by path, as omp's own runner
// loads it, and typed from omp's own declaration of it (the server does not compile omp's JSX).
// @ts-expect-error TS6142: the server's tsconfig has no `jsx`; the type comes from the declaration below.
import { extensionTheme as extensionThemeByPath } from "../../node_modules/@oh-my-pi/pi-coding-agent/src/ui/extensions/render-output.tsx";

const extensionTheme =
  extensionThemeByPath as typeof import("@oh-my-pi/pi-coding-agent/ui/extensions/render-output").extensionTheme;

import { formData, readForm, untouchedFormData } from "./form";

interface PendingRequest {
  readonly method: ChatHostHostMethod;
  /** What was asked, to ask a server that attaches later again. */
  readonly params: unknown;
  readonly resolve: (answer: unknown) => void;
  readonly reject: (error: Error) => void;
}

/** The host's requests to the server that wait for an answer. */
export class HostRequests {
  readonly #write: (message: object) => boolean;
  readonly #pending = new Map<string, PendingRequest>();
  #next = 0;
  #closed: Error | undefined;

  constructor(write: (message: object) => boolean) {
    this.#write = write;
  }

  /** Sends a request; its answer is checked against the method's answer before omp sees it. */
  send<M extends ChatHostHostMethod>(
    method: M,
    params: ChatHostHostMethodMap[M]["params"],
  ): { readonly id: string; readonly answer: Promise<ChatHostHostMethodMap[M]["result"]> } {
    const id = `host-${++this.#next}`;
    const { promise, resolve, reject } =
      Promise.withResolvers<ChatHostHostMethodMap[M]["result"]>();
    if (this.#closed) {
      reject(this.#closed);
      return { id, answer: promise };
    }
    this.#pending.set(id, {
      method,
      params,
      resolve: resolve as (answer: unknown) => void,
      reject,
    });
    if (!this.#write({ kind: "request", id, method, params })) {
      this.#pending.delete(id);
      reject(new Error("The server's line is closed"));
    }
    return { id, answer: promise };
  }

  /** Forgets a request omp closed itself, so a late answer finds nothing. */
  forget(id: string): void {
    this.#pending.delete(id);
  }

  /**
   * For a server that attaches to the running chat (D2): each request still waiting for an answer goes to it again,
   * under its own id, so the question shows there and its answer reaches omp.
   */
  resend(): void {
    for (const [id, pending] of this.#pending) {
      this.#write({ kind: "request", id, method: pending.method, params: pending.params });
    }
  }

  /** Settles the request a response answers; false when none waits for it. */
  settle(response: ChatHostResponse): boolean {
    const pending = this.#pending.get(response.id);
    if (!pending) return false;
    this.#pending.delete(response.id);
    if (!response.ok) {
      pending.reject(new Error(`The app refused ${pending.method}: ${response.error.message}`));
      return true;
    }
    const answer = HOST_METHOD_ANSWERS[pending.method].safeParse(response.result);
    if (answer.success) pending.resolve(answer.data);
    else pending.reject(new Error(`The app's answer to ${pending.method} is not one omp takes`));
    return true;
  }

  /** Fails every waiting and later request: nobody is left to answer them. */
  closeAll(message: string): void {
    this.#closed ??= new Error(message);
    const pending = [...this.#pending.values()];
    this.#pending.clear();
    for (const request of pending) request.reject(this.#closed);
  }
}

type DialogOptions = Pick<ExtensionUIDialogOptions, "signal" | "timeout" | "onTimeout">;

/**
 * Opens a dialog on the server. omp's abort or timeout closes it with `fallback` and tells the server, as omp's
 * `requestRpcDialog` does; `read` turns the server's answer into omp's value.
 */
function openDialog<M extends ChatHostHostMethod, T>(
  requests: HostRequests,
  emit: (event: UiEvent) => void,
  method: M,
  params: ChatHostHostMethodMap[M]["params"],
  options: DialogOptions | undefined,
  fallback: T,
  read: (answer: ChatHostHostMethodMap[M]["result"]) => T,
): Promise<T> {
  const signal = options?.signal;
  if (signal?.aborted) return Promise.resolve(fallback);
  const { id, answer } = requests.send(method, params);
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopWatching = (): void => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", close);
  };
  function close(): void {
    stopWatching();
    requests.forget(id);
    emit({ type: "ui_cancel", requestId: id });
    resolve(fallback);
  }
  signal?.addEventListener("abort", close, { once: true });
  if (options?.timeout !== undefined) {
    timer = setTimeout(() => {
      options.onTimeout?.();
      close();
    }, options.timeout);
  }
  answer.then(
    (value) => {
      stopWatching();
      try {
        resolve(read(value));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    (error: Error) => {
      stopWatching();
      reject(error);
    },
  );
  return promise;
}

/** A select's, input's or editor's text; a dialog the server's own countdown closed calls omp's `onTimeout`. */
const readValue =
  (options: DialogOptions | undefined) =>
  (answer: ValueAnswer): string | undefined => {
    if ("cancelled" in answer) {
      if (answer.timedOut) options?.onTimeout?.();
      return undefined;
    }
    return answer.value;
  };

const timeoutOf = (options: DialogOptions | undefined): { timeout?: number } =>
  options?.timeout !== undefined ? { timeout: options.timeout } : {};

/** The ask dialog's answers, checked against the questions as omp checks them (`rpc-mode.ts:1067-1126`). */
function readAskAnswer(
  answer: AskAnswer,
  questions: readonly ExtensionAskDialogQuestion[],
  options: DialogOptions,
): ExtensionAskDialogSubmitResult | undefined {
  if ("cancelled" in answer) {
    if (answer.timedOut) options.onTimeout?.();
    return undefined;
  }
  if (answer.answers.length !== questions.length) {
    throw new Error(`Ask dialog response must carry ${questions.length} answers in question order`);
  }
  return {
    kind: "submit",
    results: questions.map((question, index) => {
      const given = answer.answers[index];
      if (given?.id !== question.id) {
        throw new Error(`Ask dialog answer ${index} must have id ${JSON.stringify(question.id)}`);
      }
      const labels = question.options.map((option) => option.label);
      const multi = question.multi ?? false;
      const selected: string[] = [];
      for (const label of given.selectedOptions) {
        if (!labels.includes(label)) {
          throw new Error(
            `Ask dialog answer ${JSON.stringify(question.id)} selected unknown option ${JSON.stringify(label)}`,
          );
        }
        if (selected.includes(label)) {
          throw new Error(
            `Ask dialog answer ${JSON.stringify(question.id)} selected ${JSON.stringify(label)} twice`,
          );
        }
        selected.push(label);
      }
      const custom = given.customInput?.trim() || undefined;
      if (!multi && (selected.length > 1 || (selected.length > 0 && custom !== undefined))) {
        throw new Error(
          `Ask dialog answer ${JSON.stringify(question.id)} is single-select but carries more than one answer`,
        );
      }
      const note = given.note?.trim() || undefined;
      return {
        id: question.id,
        question: question.question,
        options: labels,
        multi,
        selectedOptions: selected,
        customInput: custom,
        ...(note === undefined ? {} : { note }),
      };
    }),
  };
}

export class HostUIContext implements ExtensionUIContext {
  readonly supportsEditor = true;
  /** Set by `set_ask_dialog`. Off, omp asks with selects and editors. */
  askDialogEnabled = false;
  /** Set by `set_form_dialog`. Off, omp asks a form's fields one at a time with selects and editors. */
  formDialogEnabled = false;
  /**
   * The app the message being read was sent from (a message's `host`, such as the lite view's `siyuan`), while the
   * extensions' `input` hooks run (`loop.ts` readMessage); null otherwise, and for a message from the full app. Not in
   * omp's interface: an extension reads it as `ctx.ui.messageHost`, and its absence tells it the chat is not in the app.
   */
  messageHost: string | null = null;
  readonly #requests: HostRequests;
  readonly #emit: (event: UiEvent) => void;
  /** The chat's folder: a form's pictures with a relative path are read from it, as omp reads them. */
  readonly #cwd: () => string;
  /** The statuses, widgets and title on show, by key, for a server that attaches later (`shown`, D2). */
  readonly #shown = new Map<string, UiEvent>();

  constructor(
    requests: HostRequests,
    emit: (event: UiEvent) => void,
    cwd: () => string = () => process.cwd(),
  ) {
    this.#requests = requests;
    this.#emit = emit;
    this.#cwd = cwd;
  }

  /** What extensions put on show and did not clear: statuses, widgets, the title, as their last events said. */
  shown(): readonly UiEvent[] {
    return [...this.#shown.values()];
  }

  /** Emits a UI state event and keeps it on show under `key`, or forgets the key when the event clears it. */
  #show(key: string, event: UiEvent, cleared: boolean): void {
    if (cleared) this.#shown.delete(key);
    else this.#shown.set(key, event);
    this.#emit(event);
  }

  /**
   * Takes the outgoing conversation's widgets off show before omp switches conversations (`onBeforeSessionSwitchHooks`,
   * omp 19.4.10, as its terminal parks them). A switch that fails puts back each one the incoming hooks did not set.
   */
  stageSessionSwitchTeardown(): SessionUiTeardown {
    const parked = [...this.#shown].filter(([key]) => key.startsWith("widget:"));
    for (const [key, event] of parked) {
      if (event.type === "ui_widget")
        this.#show(key, { type: "ui_widget", widgetKey: event.widgetKey }, true);
    }
    return {
      commit: () => {},
      rollback: () => {
        for (const [key, event] of parked) {
          if (!this.#shown.has(key)) this.#show(key, event, false);
        }
      },
    };
  }

  /** Takes off show, and out of the box's menus, what the extensions put there: before a `/reload` starts them anew. */
  clearExtensions(): void {
    this.completionProviders.length = 0;
    for (const [key, event] of [...this.#shown]) {
      if (event.type === "ui_status")
        this.#show(key, { type: "ui_status", statusKey: event.statusKey }, true);
      else if (event.type === "ui_widget")
        this.#show(key, { type: "ui_widget", widgetKey: event.widgetKey }, true);
      else if (event.type === "ui_title") this.#show(key, { type: "ui_title", title: "" }, true);
    }
  }

  get askDialog(): ExtensionUIContext["askDialog"] {
    if (!this.askDialogEnabled) return undefined;
    return (questions, options) => this.#ask(questions, options);
  }

  get formDialog(): ExtensionUIContext["formDialog"] {
    if (!this.formDialogEnabled) return undefined;
    return (html, options) => this.#form(html, options);
  }

  select(
    title: string,
    options: ExtensionUISelectItem[],
    dialogOptions?: ExtensionUIDialogOptions,
  ): Promise<string | undefined> {
    const descriptions = options.map((option) =>
      typeof option === "string" ? undefined : option.description?.trim() || undefined,
    );
    const params: SelectDialog = {
      title,
      options: options.map(getExtensionUISelectOptionLabel),
      ...(descriptions.some((description) => description !== undefined)
        ? { optionDetails: descriptions.map((description) => (description ? { description } : {})) }
        : {}),
      ...(dialogOptions?.initialIndex !== undefined
        ? { initialIndex: dialogOptions.initialIndex }
        : {}),
      ...timeoutOf(dialogOptions),
    };
    return openDialog(
      this.#requests,
      this.#emit,
      "ui.select",
      params,
      dialogOptions,
      undefined,
      readValue(dialogOptions),
    );
  }

  confirm(
    title: string,
    message: string,
    dialogOptions?: ExtensionUIDialogOptions,
  ): Promise<boolean> {
    return openDialog(
      this.#requests,
      this.#emit,
      "ui.confirm",
      { title, message, ...timeoutOf(dialogOptions) },
      dialogOptions,
      false,
      (answer) => {
        if ("cancelled" in answer) {
          if (answer.timedOut) dialogOptions?.onTimeout?.();
          return false;
        }
        return answer.confirmed;
      },
    );
  }

  /** omp's text question; `extra.signIn` is the app's own: a sign-in's page, shown with the question (#2784). */
  input(
    title: string,
    placeholder?: string,
    dialogOptions?: ExtensionUIDialogOptions,
    extra?: { readonly signIn?: SignInLink },
  ): Promise<string | undefined> {
    return openDialog(
      this.#requests,
      this.#emit,
      "ui.input",
      {
        title,
        ...(placeholder !== undefined ? { placeholder } : {}),
        ...timeoutOf(dialogOptions),
        ...(extra?.signIn !== undefined ? { signIn: extra.signIn } : {}),
      },
      dialogOptions,
      undefined,
      readValue(dialogOptions),
    );
  }

  /** As omp's RPC editor: only an abort closes it; it has no timeout. */
  editor(
    title: string,
    prefill?: string,
    dialogOptions?: ExtensionUIDialogOptions,
    editorOptions?: { promptStyle?: boolean },
  ): Promise<string | undefined> {
    return openDialog(
      this.#requests,
      this.#emit,
      "ui.editor",
      {
        title,
        ...(prefill !== undefined ? { prefill } : {}),
        ...(editorOptions?.promptStyle !== undefined
          ? { promptStyle: editorOptions.promptStyle }
          : {}),
      },
      dialogOptions?.signal ? { signal: dialogOptions.signal } : undefined,
      undefined,
      (answer) => ("cancelled" in answer ? undefined : answer.value),
    );
  }

  /** A tool approval with omp's own choices; anything but an answer is `deny`, and omp checks the answer again. */
  approve(
    prompt: ExtensionApprovalPrompt,
    dialogOptions?: ExtensionUIDialogOptions,
  ): Promise<ExtensionApprovalAnswer> {
    return openDialog(
      this.#requests,
      this.#emit,
      "ui.approve",
      { prompt, ...timeoutOf(dialogOptions) },
      dialogOptions,
      "deny" as ExtensionApprovalAnswer,
      (answer) => answer,
    );
  }

  /** All questions in one dialog; a timeout answers each with its recommended option, as omp's does. */
  async #ask(
    questions: ExtensionAskDialogQuestion[],
    dialogOptions?: ExtensionUIDialogOptions,
  ): Promise<ExtensionAskDialogResult | undefined> {
    let timedOut = false;
    const options: DialogOptions = {
      ...dialogOptions,
      onTimeout: () => {
        timedOut = true;
        dialogOptions?.onTimeout?.();
      },
    };
    const result = await openDialog(
      this.#requests,
      this.#emit,
      "ui.ask",
      { questions, ...timeoutOf(dialogOptions) },
      options,
      undefined,
      (answer) => readAskAnswer(answer, questions, options),
    );
    return timedOut ? timedOutAskDialogResult(questions) : result;
  }

  /**
   * omp's question form as one card (`form.ts`): its data, never its HTML. A timeout sends the form as it was offered,
   * as omp's own form does; a page's countdown sends it as the person left it.
   */
  async #form(
    html: string,
    dialogOptions?: ExtensionUIDialogOptions,
  ): Promise<ExtensionFormDialogResult | undefined> {
    const read = await readForm(html, this.#cwd(), dialogOptions?.signal);
    let timedOut = false;
    const options: DialogOptions = {
      ...dialogOptions,
      onTimeout: () => {
        timedOut = true;
        dialogOptions?.onTimeout?.();
      },
    };
    const result = await openDialog(
      this.#requests,
      this.#emit,
      "ui.form",
      { ...read.dialog, ...timeoutOf(dialogOptions) },
      options,
      undefined,
      (answer): ExtensionFormDialogResult | undefined => {
        if ("cancelled" in answer) {
          if (answer.timedOut) options.onTimeout?.();
          return undefined;
        }
        return {
          data: formData(read.form, answer.fields, answer.cards),
          ...(answer.timedOut === true ? { timedOut: true } : {}),
        };
      },
    );
    return timedOut ? { data: untouchedFormData(read.form), timedOut: true } : result;
  }

  notify(message: string, type?: "info" | "warning" | "error"): void {
    this.#emit({ type: "ui_notify", message, ...(type ? { notifyType: type } : {}) });
  }

  setStatus(key: string, text: string | undefined): void {
    this.#show(
      `status:${key}`,
      { type: "ui_status", statusKey: key, ...(text !== undefined ? { statusText: text } : {}) },
      !text,
    );
  }

  /**
   * Lines only; a widget that is a component stays terminal-only, as in omp's RPC mode. Besides omp's placement, the
   * options may name the app whose lite view alone shows the widget (`host`, as a message's `host` names it).
   */
  setWidget(
    key: string,
    content: unknown,
    options?: ExtensionWidgetOptions & { readonly host?: unknown },
  ): void {
    if (content !== undefined && !Array.isArray(content)) return;
    const lines = content as string[] | undefined;
    const host = MessageHost.safeParse(options?.host);
    this.#show(
      `widget:${key}`,
      {
        type: "ui_widget",
        widgetKey: key,
        ...(lines !== undefined ? { widgetLines: lines } : {}),
        ...(options?.placement !== undefined ? { widgetPlacement: options.placement } : {}),
        ...(host.success ? { widgetHost: host.data } : {}),
      },
      !lines?.length,
    );
  }

  setTitle(title: string): void {
    this.#show("title", { type: "ui_title", title }, false);
  }

  setEditorText(text: string): void {
    this.#emit({ type: "ui_editor_text", text });
  }

  pasteToEditor(text: string): void {
    this.setEditorText(text);
  }

  /** The composer lives in the app; omp cannot read it synchronously, as in its RPC mode. */
  getEditorText(): string {
    return "";
  }

  onTerminalInput(): () => void {
    return () => {};
  }

  /**
   * omp's transcript presenters, assistant-text renderers and link hints draw omp's terminal transcript; the app draws its
   * own, so these do what omp's RPC mode does (18.18.5 `modes/rpc/rpc-mode.ts`): nothing, and no link clicks.
   */
  rerenderMessage(): void {}

  refreshTranscript(): void {}

  getLinkClicksAvailable(): boolean {
    return false;
  }

  setWorkingMessage(): void {}

  setFooter(): void {}

  setHeader(): void {}

  async custom(): Promise<never> {
    return undefined as never;
  }

  /** Extensions' providers for the box's menus, in the order added; asked by `extension_completions` (`completions.ts`). */
  readonly completionProviders: AutocompleteProviderFactory[] = [];

  addAutocompleteProvider(factory: AutocompleteProviderFactory): void {
    this.completionProviders.push(factory);
  }

  // As omp's RPC mode (`modes/rpc/rpc-mode.ts`): the theme a renderer reads, and no theme list or switching.
  get theme(): ExtensionTheme {
    return extensionTheme(currentTheme());
  }

  getAllThemes(): Promise<{ name: string; path: string | undefined }[]> {
    return Promise.resolve([]);
  }

  getTheme(): Promise<ExtensionTheme | undefined> {
    return Promise.resolve(undefined);
  }

  setTheme(_theme: string | Theme): Promise<{ success: boolean; error?: string }> {
    return Promise.resolve({ success: false, error: "Themes are not switched from the app" });
  }

  getToolsExpanded(): boolean {
    return false;
  }

  setToolsExpanded(): void {}
}
