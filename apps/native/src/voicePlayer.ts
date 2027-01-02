/**
 * Plays a kept voice recording, whichever device made it: its pieces one after another, as the web app does
 * (`RecentRecordings.tsx`), each fetched from the server once and kept in the phone's cache until the recording is gone.
 * A piece goes to its file chunk by chunk as it comes, decoded by iOS: minutes of audio as a text in here would stall
 * the app. It plays on with the phone locked, and stops for a call or when the headphones are taken off.
 */
import type { AppClient } from "@omp-app/client";
import { type SpeechRecording, SpeechToTextPort } from "@omp-app/contracts";
import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { Directory, File, Paths } from "expo-file-system";
import { sayFailure } from "./panelReads";

export interface VoicePlaying {
  /** The recording played, or fetched to be. */
  readonly id: string | null;
  /** Its next sound is still on its way from the server. */
  readonly fetching: boolean;
  /** What went wrong with the last one. */
  readonly problem: { readonly id: string; readonly words: string } | null;
}

const SILENT: VoicePlaying = { id: null, fetching: false, problem: null };
/** A sound that stopped without its end told: iOS tells the end a moment later, or something else took the sound. */
const END_FOLLOWS_MS = 500;

const heardFolder = () => new Directory(Paths.cache, "voice-heard");
const fileOf = (id: string, index: number) => new File(heardFolder(), `${id}-${index}.wav`);
const bytesIn = (base64: string): number =>
  (base64.length / 4) * 3 - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);

export class VoicePlayer {
  readonly #client: AppClient;
  readonly #listeners = new Set<() => void>();
  #snapshot = SILENT;
  /** Counts the plays and stops: a play that is not the last one ends without a word. */
  #turn = 0;
  #silence: (() => void) | null = null;
  /** The pieces on their way, by file name. */
  readonly #coming = new Map<string, Promise<void>>();

  constructor(client: AppClient) {
    this.#client = client;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly getSnapshot = (): VoicePlaying => this.#snapshot;

  /** Plays a recording from its start; whatever played stops. */
  play(recording: SpeechRecording): void {
    this.stop();
    const { id } = recording;
    const mine = this.#turn;
    this.#set({ id, fetching: true, problem: null });
    this.#playPieces(recording, mine).then(
      () => mine === this.#turn && this.#set(SILENT),
      (failure: unknown) => {
        if (mine === this.#turn)
          this.#set({ ...SILENT, problem: { id, words: sayFailure(failure) } });
      },
    );
  }

  stop(): void {
    this.#turn += 1;
    this.#silence?.();
    if (this.#snapshot !== SILENT) this.#set(SILENT);
  }

  /** The recordings there are: the audio of any other goes from the phone, and stops. */
  keepOnly(ids: ReadonlySet<string>): void {
    if (this.#snapshot.id !== null && !ids.has(this.#snapshot.id)) this.stop();
    const folder = heardFolder();
    if (!folder.exists) return;
    for (const { name } of folder.list())
      if (!ids.has(name.slice(0, name.lastIndexOf("-")))) new File(folder, name).delete();
  }

  async #playPieces({ id, pieces }: SpeechRecording, mine: number): Promise<void> {
    for (const [at, { index }] of pieces.entries()) {
      const file = fileOf(id, index);
      if (!file.exists) {
        this.#set({ id, fetching: true, problem: null });
        await this.#fetched(id, index);
        if (mine !== this.#turn) return;
      }
      if (at === 0) {
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
          interruptionMode: "doNotMix",
          shouldPlayInBackground: true,
        });
        if (mine !== this.#turn) return;
      }
      // The next one meanwhile, so that no pause is heard; asked for again above when it fails here.
      const next = pieces[at + 1];
      if (next !== undefined) void this.#fetched(id, next.index).catch(() => undefined);
      this.#set({ id, fetching: false, problem: null });
      if (!(await this.#toItsEnd(file.uri)) || mine !== this.#turn) return;
    }
  }

  /** Plays one file. False when it was stopped before its end, here or by iOS. */
  #toItsEnd(uri: string): Promise<boolean> {
    return new Promise((done, failed) => {
      // The audio session stays for the next piece, which could not take it back with the phone locked.
      const player = createAudioPlayer({ uri }, { keepAudioSessionActive: true });
      let begun = false;
      let stopped: ReturnType<typeof setTimeout> | undefined;
      const over = (): void => {
        clearTimeout(stopped);
        heard.remove();
        this.#silence = null;
        // `remove` alone lets go of the player and leaves it playing until its memory is freed.
        player.pause();
        player.remove();
      };
      const heard = player.addListener("playbackStatusUpdate", (status) => {
        clearTimeout(stopped);
        if (status.didJustFinish) {
          over();
          done(true);
        } else if (status.error) {
          over();
          failed(new Error(status.error));
        } else if (status.playing) begun = true;
        else if (begun)
          stopped = setTimeout(() => {
            over();
            done(false);
          }, END_FOLLOWS_MS);
      });
      this.#silence = () => {
        over();
        done(false);
      };
      player.play();
    });
  }

  /** Brings a piece onto the phone, once however often it is asked for. */
  #fetched(id: string, index: number): Promise<void> {
    const { name } = fileOf(id, index);
    let coming = this.#coming.get(name);
    if (coming === undefined) {
      coming = this.#fetch(id, index).finally(() => this.#coming.delete(name));
      this.#coming.set(name, coming);
    }
    return coming;
  }

  async #fetch(id: string, index: number): Promise<void> {
    const file = fileOf(id, index);
    if (file.exists) return;
    const folder = heardFolder();
    if (!folder.exists) folder.create({ intermediates: true });
    // Under another name until it is whole: iOS may end the app in the middle.
    const part = new File(folder, `${file.name}.part`);
    if (part.exists) part.delete();
    part.create();
    let offset = 0;
    for (;;) {
      const { data, size } = await this.#client
        .port(SpeechToTextPort)
        .audio({ recordingId: id, index, offset });
      await part.write(data, { encoding: "base64", append: true });
      offset += bytesIn(data);
      if (offset >= size) break;
      if (data === "") throw new Error("The server has only part of this recording.");
    }
    await part.move(file);
  }

  #set(next: VoicePlaying): void {
    this.#snapshot = next;
    for (const listener of this.#listeners) listener();
  }
}

const players = new WeakMap<AppClient, VoicePlayer>();
export function voicePlayerFor(client: AppClient): VoicePlayer {
  let player = players.get(client);
  if (player === undefined) {
    player = new VoicePlayer(client);
    players.set(client, player);
  }
  return player;
}
