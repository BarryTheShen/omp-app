import type { AppClient } from "@omp-app/client";
import { SecretStore } from "@omp-app/contracts";
import { writeClipboard } from "../clipboard";

/** Copies a saved secret's value: it goes from the server to the clipboard, never into a chat. */
export function copySecret(client: AppClient, name: string): Promise<void> {
  return writeClipboard(
    client
      .port(SecretStore)
      .reveal({ name })
      .then((revealed) => revealed.value),
  );
}

/** What opens "Add a secret" in a chat's message box: its button, its ＋ row, or the palette. */
export class AddSecretToggle {
  #open = false;
  readonly #listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): boolean => this.#open;

  show(): void {
    this.#set(true);
  }

  hide(): void {
    this.#set(false);
  }

  #set(open: boolean): void {
    if (this.#open === open) return;
    this.#open = open;
    for (const listener of [...this.#listeners]) listener();
  }
}
