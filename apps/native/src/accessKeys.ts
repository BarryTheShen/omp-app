/**
 * What lets this device allow requests on a computer (`access-phone.ts` of the contracts): a key for each computer, read
 * once from its screen and kept in the Keychain on this device alone, which hands it out only after Face ID. A face added
 * on the device later ends the key, and the device is added again.
 */
import type { AppClient } from "@omp-app/client";
import {
  type AccessAsk,
  type AccessMachine,
  DeviceAccessPort,
  phoneAddProof,
  phoneAllowProof,
  type readPhoneCode,
  toBase64Url,
} from "@omp-app/contracts";
import { getRandomBytes } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { jobArgs, type Points } from "../../ui/src/panels/access/points";
import { DEVICE_NAME, UNLOCK_NAME } from "./deviceName";
import { sayFailure } from "./panelReads";
import { sha256 } from "./sha256";

/** What a computer's code says. */
export type PhoneCode = NonNullable<ReturnType<typeof readPhoneCode>>;

/** This device as the computers know it, and the computers whose keys it holds. */
export interface ThisDevice {
  readonly id: string;
  readonly computers: readonly string[];
}

/** What came of a step: done, stopped by the person at Face ID, or what to tell them. */
export type Outcome = "done" | "canceled" | { readonly problem: string };

const ENTRY = "omp-app.access";
const keyEntry = (machineId: string): string => `${ENTRY}.${machineId}`;

function readDevice(raw: string | null): ThisDevice | null {
  try {
    const { id, computers } = JSON.parse(raw ?? "null") as Partial<ThisDevice>;
    return typeof id === "string" && Array.isArray(computers) ? { id, computers } : null;
  } catch {
    return null;
  }
}

/** Who this device is, made on the first call. Nothing in it is secret. */
export async function thisDevice(): Promise<ThisDevice> {
  const kept = readDevice(await SecureStore.getItemAsync(ENTRY));
  if (kept !== null) return kept;
  return keepDevice({ id: toBase64Url(getRandomBytes(16)), computers: [] });
}

async function keepDevice(device: ThisDevice): Promise<ThisDevice> {
  await SecureStore.setItemAsync(ENTRY, JSON.stringify(device), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  return device;
}

/** Keeps in mind that this device has the computer's key, or has it no more. */
async function holds(machineId: string, key: boolean): Promise<void> {
  const { id, computers } = await thisDevice();
  const others = computers.filter((each) => each !== machineId);
  await keepDevice({ id, computers: key ? [...others, machineId] : others });
}

async function drop(machineId: string): Promise<void> {
  await SecureStore.deleteItemAsync(keyEntry(machineId));
  await holds(machineId, false);
}

/** The computer's key, once its person was recognized; null when this device has it no more. */
async function unlock(
  machineId: string,
  why: string,
): Promise<{ readonly key: string | null } | Exclude<Outcome, "done">> {
  try {
    return {
      key: await SecureStore.getItemAsync(keyEntry(machineId), {
        requireAuthentication: true,
        authenticationPrompt: why,
      }),
    };
  } catch (failure) {
    // iOS's own words, which the module passes on in English.
    if (/cancel/i.test(String(failure))) return "canceled";
    return {
      problem: `${UNLOCK_NAME} did not succeed. Unlock this ${DEVICE_NAME} with its passcode once, then try again.`,
    };
  }
}

/**
 * Adds this device to the computer whose code it scanned. The key is read back before anything is sent, so a device that
 * cannot use it is never added.
 */
export async function addDevice(
  client: AppClient,
  { id: machineId, alias }: Pick<AccessMachine, "id" | "alias">,
  { key }: PhoneCode,
): Promise<Outcome> {
  const NOT_USABLE = `${UNLOCK_NAME} is not set up, or this app is not allowed to use it. Check the iOS settings, then try again.`;
  if (!SecureStore.canUseBiometricAuthentication()) return { problem: NOT_USABLE };
  const { id } = await thisDevice();
  try {
    // One of before could be read only by a face that is no longer there, and would not be replaced.
    await drop(machineId);
    await SecureStore.setItemAsync(keyEntry(machineId), key, {
      requireAuthentication: true,
      keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY,
    });
  } catch {
    return { problem: NOT_USABLE };
  }
  const read = await unlock(machineId, `Add this ${DEVICE_NAME} to ${alias}`);
  if (read === "canceled" || "problem" in read || read.key !== key) {
    await drop(machineId);
    return read === "canceled" || "problem" in read ? read : { problem: NOT_USABLE };
  }
  await holds(machineId, true);
  try {
    const { problem } = await client.port(DeviceAccessPort).phoneAdd({
      machineId,
      phone: id,
      name: DEVICE_NAME,
      proof: await phoneAddProof(sha256, key, { id, name: DEVICE_NAME }),
    });
    if (problem === null) return "done";
    await drop(machineId);
    return { problem: `${alias} did not add this ${DEVICE_NAME}: ${problem}.` };
  } catch (failure) {
    // The computer may have added it all the same, and then lists it: the key stays.
    return { problem: `This ${DEVICE_NAME} could not be added: ${sayFailure(failure)}` };
  }
}

/** Takes this device off a computer. */
export async function removeDevice(
  client: AppClient,
  { id: machineId, alias }: Pick<AccessMachine, "id" | "alias">,
): Promise<Outcome> {
  const { id } = await thisDevice();
  try {
    const { problem } = await client.port(DeviceAccessPort).phoneRemove({ machineId, phone: id });
    if (problem !== null)
      return { problem: `${alias} did not remove this ${DEVICE_NAME}: ${problem}.` };
    await drop(machineId);
    return "done";
  } catch (failure) {
    return { problem: `This ${DEVICE_NAME} could not be removed: ${sayFailure(failure)}` };
  }
}

/**
 * Allows a request with the points its person chose; sudo is never among them. The computer's number is fetched while
 * they look at the phone, and `sending` is called as the computer begins to be waited for.
 */
export async function allowRequest(
  client: AppClient,
  alias: string,
  ask: AccessAsk,
  points: Points,
  sending: () => void,
): Promise<Outcome> {
  const { machineId, threadId, chat } = ask;
  const { id } = await thisDevice();
  const port = client.port(DeviceAccessPort);
  const asked = port.phoneNumber({ machineId, phone: id });
  // Read below, after Face ID.
  asked.catch(() => undefined);
  const read = await unlock(machineId, `Allow this request on ${alias}`);
  if (read === "canceled" || "problem" in read) return read;
  if (read.key === null) {
    await drop(machineId);
    return {
      problem: `${UNLOCK_NAME} on this ${DEVICE_NAME} has changed since it was added to ${alias}. Add it again.`,
    };
  }
  sending();
  const refused = (problem: string | null): Outcome => ({
    problem: `${alias} did not allow this request: ${problem ?? "it gave no reason"}.`,
  });
  try {
    const { problem, number } = await asked;
    if (number === null) return refused(problem);
    const { minutes, folders } = jobArgs(points);
    const allowance = { phone: id, number, minutes, folders };
    const answer = await port.phoneAllow({
      ...allowance,
      id: ask.id,
      proof: await phoneAllowProof(sha256, read.key, { ...allowance, threadId, chat }),
    });
    return answer.problem === null ? "done" : refused(answer.problem);
  } catch (failure) {
    return { problem: `This request could not be allowed: ${sayFailure(failure)}` };
  }
}
