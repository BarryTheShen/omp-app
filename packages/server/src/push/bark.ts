/**
 * A notification as a push to a Bark server (https://github.com/Finb/Bark; its API: `docs/API_V2.md` of bark-server):
 * a form POST to `<server>/<device key>`. Its title, body, group and the link a tap opens (the omp iPhone app at
 * the chat: `ompapp-native://chat/<id>`) go as Bark's fields, or with an encryption key as one AES-CBC `ciphertext` of
 * them with a fresh 16-character `iv` (Bark's encrypted push, decrypted on the phone with the key set in the Bark
 * app), so neither the Bark server nor Apple reads them. `id` (the notification's tag) makes a newer push replace
 * the older one on the phone.
 */

import { createCipheriv, randomInt } from "node:crypto";
import { brand } from "@omp-app/contracts/brand";

export interface BarkConfig {
  readonly server: string;
  readonly deviceKey: string;
  /** 16, 24 or 32 characters: AES-128, -192 or -256. */
  readonly encryptionKey: string | null;
}

export interface BarkPush {
  readonly title: string;
  readonly body: string;
  /** Opens this chat in the omp iPhone app. */
  readonly chat?: string;
  /** A newer push with the same tag replaces this one on the phone. */
  readonly tag?: string;
}

export interface BarkRequest {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

/** The link a tap opens: the chat in the omp iPhone app. */
export const barkChatLink = (chat: string): string =>
  `ompapp-native://chat/${encodeURIComponent(chat)}`;

const IV_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Bark's iv: 16 characters, used as the 16 bytes of the cipher's IV. */
export function barkIv(pick: (max: number) => number = randomInt): string {
  let iv = "";
  for (let at = 0; at < 16; at += 1) iv += IV_CHARACTERS[pick(IV_CHARACTERS.length)];
  return iv;
}

/** The fields encrypted as Bark's app reads them back: one JSON object, AES-CBC with PKCS#7 padding, in base64. */
export function barkCiphertext(fields: Record<string, string>, key: string, iv: string): string {
  const cipher = createCipheriv(
    `aes-${key.length * 8}-cbc`,
    Buffer.from(key, "utf8"),
    Buffer.from(iv, "utf8"),
  );
  return Buffer.concat([cipher.update(JSON.stringify(fields), "utf8"), cipher.final()]).toString(
    "base64",
  );
}

export function barkRequest(config: BarkConfig, push: BarkPush, iv = barkIv()): BarkRequest {
  const fields: Record<string, string> = {
    title: push.title,
    body: push.body,
    group: brand.short,
    ...(push.chat === undefined ? {} : { url: barkChatLink(push.chat) }),
  };
  const form = new URLSearchParams(
    config.encryptionKey === null
      ? fields
      : { ciphertext: barkCiphertext(fields, config.encryptionKey, iv), iv },
  );
  form.set("level", "active");
  if (push.tag !== undefined) form.set("id", `omp-${push.tag}`);
  return {
    url: `${config.server.replace(/\/+$/, "")}/${encodeURIComponent(config.deviceKey)}`,
    headers: { "content-type": "application/x-www-form-urlencoded;charset=utf-8" },
    body: form.toString(),
  };
}
