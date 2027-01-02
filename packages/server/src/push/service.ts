/**
 * The app's own notifications: the server's VAPID keys and the subscribed devices, kept in one owner-only file
 * (`<app data>/push.json`, the keys made at first use), and sending a notification to every device. A device whose
 * push service says it is gone (404, 410) is dropped.
 */

import { createHash } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  AppFailure,
  type BarkSetArgs,
  type BarkSettings,
  type PushDevices,
  PushPort,
  type PushSubscribeArgs,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { z } from "zod";
import { replaceFile } from "../modules/A1/fs";
import type { PortHandlerContext, PortRegistration } from "../registry/ports";
import { barkRequest } from "./bark";
import { newVapidKeys, type PushTarget, pushRequest, type VapidKeys } from "./web-push";

/** Who the push services may contact about this server's pushes (VAPID's `sub`: a URL or a mailto). */
const SUBJECT = "https://github.com/BarryTheShen/omp-app";

const StoreFile = z.object({
  version: z.literal(1),
  vapid: z.object({ privatePem: z.string().min(1), publicKey: z.string().min(1) }),
  devices: z.array(
    z.object({
      endpoint: z.string().min(1),
      keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }),
      device: z.string().min(1),
      since: z.string().min(1),
      /** The paired device that asked; none for the server's own computer, nor for one saved before Dec 23 2026. */
      pairedId: z.string().min(1).optional(),
    }),
  ),
  /** The Bark server notifications also go to (an app with no pushes of its own); its keys never leave this file. */
  bark: z
    .object({
      server: z.string().min(1),
      deviceKey: z.string().min(1),
      encryptionKey: z.string().min(1).nullable(),
      since: z.string().min(1),
      /** The paired device it was set on; none for the server's own computer, nor for one set before Dec 26 2026. */
      pairedId: z.string().min(1).optional(),
    })
    .nullable()
    .optional(),
});
type Store = z.infer<typeof StoreFile>;

/** What a notification says and where tapping it leads: a chat by id, or a path in the app. */
export interface PushMessage {
  readonly title: string;
  readonly body: string;
  /** Opens this chat. */
  readonly chat?: string;
  /** Opens this path of the app (`/`, `/#…`) when no chat is named. */
  readonly path?: string;
  /** Replaces an earlier notification with the same tag on the device (and coalesces at the push service). */
  readonly tag?: string;
}

export interface PushServiceOptions {
  readonly file: string;
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
  readonly now?: () => Date;
  readonly log?: (kind: string, fields: Record<string, string | number>) => void;
}

/** Bark's name among the devices a message goes to: no endpoint. */
const BARK = "bark";

/** Whether a push may get out later: no answer (0), too many at once, or trouble at the push service. */
const isPassing = (status: number): boolean => status === 0 || status === 429 || status >= 500;

const idOf = (endpoint: string): string =>
  createHash("sha256").update(endpoint).digest("base64url").slice(0, 12);

export class PushService {
  readonly #options: PushServiceOptions;
  readonly #fetch: NonNullable<PushServiceOptions["fetch"]>;
  readonly #now: () => Date;
  /** Every change goes through this chain, so two at once never lose one. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: PushServiceOptions) {
    this.#options = options;
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#now = options.now ?? (() => new Date());
  }

  async #read(): Promise<Store> {
    try {
      return StoreFile.parse(JSON.parse(await readFile(this.#options.file, "utf8")));
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code !== "ENOENT") throw failure;
      const fresh: Store = { version: 1, vapid: newVapidKeys(), devices: [] };
      await this.#write(fresh);
      return fresh;
    }
  }

  async #write(store: Store): Promise<void> {
    await mkdir(dirname(this.#options.file), { recursive: true });
    const temporary = `${this.#options.file}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
    await chmod(temporary, 0o600);
    await replaceFile(temporary, this.#options.file);
  }

  #change<T>(work: (store: Store) => Promise<T> | T): Promise<T> {
    const next = this.#queue.then(async () => work(await this.#read()));
    this.#queue = next.catch(() => undefined);
    return next;
  }

  static #listed(store: Store): PushDevices {
    return {
      devices: store.devices.map((each) => ({
        id: idOf(each.endpoint),
        device: each.device,
        since: each.since,
      })),
    };
  }

  static #barkOf(store: Store): BarkSettings {
    const bark = store.bark ?? null;
    return bark === null
      ? null
      : { server: bark.server, encrypted: bark.encryptionKey !== null, since: bark.since };
  }

  bark(): Promise<BarkSettings> {
    return this.#change((store) => PushService.#barkOf(store));
  }

  /** Bark for this app; `pairedId` is the paired device that sets it. */
  setBark(settings: BarkSetArgs, pairedId?: string | null): Promise<BarkSettings> {
    return this.#change(async (store) => {
      const next: Store = {
        ...store,
        bark: {
          server: settings.server,
          deviceKey: settings.deviceKey,
          encryptionKey: settings.encryptionKey ?? null,
          since: this.#now().toISOString(),
          ...(pairedId ? { pairedId } : {}),
        },
      };
      await this.#write(next);
      return PushService.#barkOf(next);
    });
  }

  removeBark(): Promise<BarkSettings> {
    return this.#change(async (store) => {
      if ((store.bark ?? null) === null) return null;
      await this.#write({ ...store, bark: null });
      return null;
    });
  }

  async publicKey(): Promise<string> {
    return (await this.#change((store) => store)).vapid.publicKey;
  }

  devices(): Promise<PushDevices> {
    return this.#change((store) => PushService.#listed(store));
  }

  /** Notifications for a device; `pairedId` is the paired device that asks for them. */
  subscribe(device: PushSubscribeArgs, pairedId?: string | null): Promise<PushDevices> {
    return this.#change(async (store) => {
      const others = store.devices.filter((each) => each.endpoint !== device.endpoint);
      const next: Store = {
        ...store,
        devices: [
          ...others,
          { ...device, since: this.#now().toISOString(), ...(pairedId ? { pairedId } : {}) },
        ],
      };
      await this.#write(next);
      return PushService.#listed(next);
    });
  }

  unsubscribe(
    which: { readonly endpoint: string } | { readonly id: string },
  ): Promise<PushDevices> {
    return this.#change(async (store) => {
      const keep = store.devices.filter((each) =>
        "endpoint" in which ? each.endpoint !== which.endpoint : idOf(each.endpoint) !== which.id,
      );
      const next: Store = { ...store, devices: keep };
      if (keep.length !== store.devices.length) await this.#write(next);
      return PushService.#listed(next);
    });
  }

  /**
   * A paired device was removed: it gets no more notifications (a lost phone went on showing the chats' titles), nor does
   * the Bark that was set on it.
   */
  forget(pairedId: string): Promise<void> {
    return this.#change(async (store) => {
      const devices = store.devices.filter((each) => each.pairedId !== pairedId);
      const barkGoes = store.bark?.pairedId === pairedId;
      if (devices.length === store.devices.length && !barkGoes) return;
      await this.#write({ ...store, devices, ...(barkGoes ? { bark: null } : {}) });
    });
  }

  /**
   * Sends `message` to every device and to Bark, or to those of them in `only` (devices by their endpoint, `BARK`);
   * returns how many took it and how many did not, and which of these may take it later: the push service could not be
   * reached, or had trouble of its own.
   */
  async send(
    message: PushMessage,
    only?: readonly string[],
  ): Promise<{ sent: number; failed: number; again: string[] }> {
    const store = await this.#change((current) => current);
    const isMeant = (to: string): boolean => only === undefined || only.includes(to);
    const targets = store.devices.filter((each) => isMeant(each.endpoint));
    const bark = isMeant(BARK) ? (store.bark ?? null) : null;
    const payload = JSON.stringify({
      title: message.title,
      body: message.body,
      ...(message.chat === undefined ? {} : { chat: message.chat }),
      ...(message.path === undefined ? {} : { path: message.path }),
      ...(message.tag === undefined ? {} : { tag: message.tag }),
    });
    const gone: string[] = [];
    const again: string[] = [];
    let sent = 0;
    await Promise.all([
      ...targets.map(async (target) => {
        const status = await this.#deliver(target, payload, store.vapid, message.tag);
        if (status >= 200 && status < 300) sent += 1;
        else if (status === 404 || status === 410) gone.push(target.endpoint);
        else if (isPassing(status)) again.push(target.endpoint);
        this.#options.log?.("push.sent", { device: target.device, status });
      }),
      ...(bark === null
        ? []
        : [
            (async () => {
              const status = await this.#deliverBark(bark, message);
              if (status >= 200 && status < 300) sent += 1;
              else if (isPassing(status)) again.push(BARK);
              this.#options.log?.("push.sent", { device: "Bark", status });
            })(),
          ]),
    ]);
    if (gone.length > 0) {
      await this.#change(async (current) => {
        await this.#write({
          ...current,
          devices: current.devices.filter((each) => !gone.includes(each.endpoint)),
        });
      });
    }
    return { sent, failed: targets.length + (bark === null ? 0 : 1) - sent, again };
  }

  /** Bark's answer: its HTTP status, the `code` it said no with, or 0 when it could not be reached. */
  async #deliverBark(bark: NonNullable<Store["bark"]>, message: PushMessage): Promise<number> {
    try {
      const request = barkRequest(bark, {
        title: message.title,
        body: message.body,
        ...(message.chat === undefined ? {} : { chat: message.chat }),
        ...(message.tag === undefined ? {} : { tag: message.tag }),
      });
      const answer = await this.#fetch(request.url, {
        method: "POST",
        headers: request.headers,
        body: request.body,
        signal: AbortSignal.timeout(15_000),
      });
      if (!answer.ok) return answer.status;
      const said = (await answer.json().catch(() => null)) as { code?: unknown } | null;
      return typeof said?.code === "number" ? said.code : 0;
    } catch {
      return 0;
    }
  }

  async #deliver(
    target: PushTarget,
    payload: string,
    vapid: VapidKeys,
    tag?: string,
  ): Promise<number> {
    try {
      const request = pushRequest(target, payload, vapid, {
        subject: SUBJECT,
        now: this.#now(),
        ...(tag === undefined
          ? {}
          : { topic: createHash("sha256").update(tag).digest("base64url").slice(0, 32) }),
      });
      const answer = await this.#fetch(request.url, {
        method: "POST",
        headers: request.headers,
        body: request.body,
        signal: AbortSignal.timeout(15_000),
      });
      return answer.status;
    } catch {
      return 0;
    }
  }
}

export function createPushRegistration(
  push: PushService,
  /** The paired device of a connection; null for the server's own computer. */
  deviceOf: (connectionId: string) => string | null,
): PortRegistration {
  const handlers = {
    key: async (_args: unknown, _call: PortHandlerContext) => ({
      publicKey: await push.publicKey(),
    }),
    devices: (_args: unknown, _call: PortHandlerContext) => push.devices(),
    subscribe: (args: unknown, call: PortHandlerContext) =>
      push.subscribe(args as PushSubscribeArgs, deviceOf(call.connectionId)),
    bark: (_args: unknown, _call: PortHandlerContext) => push.bark(),
    setBark: (args: unknown, call: PortHandlerContext) =>
      push.setBark(args as BarkSetArgs, deviceOf(call.connectionId)),
    removeBark: (_args: unknown, _call: PortHandlerContext) => push.removeBark(),
    unsubscribe: (args: unknown, _call: PortHandlerContext) =>
      push.unsubscribe(args as { endpoint: string } | { id: string }),
    test: async (args: unknown, _call: PortHandlerContext) => {
      const { endpoint } = args as { endpoint?: string };
      const { sent, failed } = await push.send(
        {
          title: brand.name,
          body: "This device receives notifications from the app. Select this notification to open the app.",
          path: "/",
          tag: "test",
        },
        endpoint === undefined ? undefined : [endpoint],
      );
      if (sent === 0 && failed === 0) {
        throw new AppFailure({
          code: "not_found",
          message: "No device receives notifications from this app yet.",
          retryable: false,
        });
      }
      return { sent, failed };
    },
    send: async (args: unknown, _call: PortHandlerContext) => {
      const { sent, failed } = await push.send(args as PushMessage);
      return { sent, failed };
    },
  };
  return { port: PushPort, context: push, handlers };
}
