/**
 * Photos and files for a message, as the omp app's message box takes them (`docs/using.md`, "Pictures and files"):
 * a picture goes to the model with the message; any other file is uploaded into the chat's own folder (omp's
 * `local://`), a chunk at a time, and the message names it (`withAttached`).
 */
import type { AppClient } from "@omp-app/client";
import { type FolderPath, WorkspaceFilesPort, WorkspaceRelativePath } from "@omp-app/contracts";
import type { ChatHostImage } from "@omp-app/contracts/chat-host";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { imageMarker } from "../../ui/src/chat/imageMarkers";
import { keepBothName } from "../../ui/src/panels/files/names";
import { sendFile } from "./fileTransfer";

/** A picture's longest side once shrunk: plenty for a model, a fraction of a phone photo's bytes. */
const LONGEST_SIDE = 2048;

export interface PickedImage {
  readonly image: ChatHostImage;
  /** For the thumbnail in the box. */
  readonly uri: string;
  /** Its size as sent, for its marker (`[Image #N, WxH]`); unknown for a message's picture put back by Edit. */
  readonly size?: { readonly width: number; readonly height: number };
}

/**
 * What goes in at the caret for pictures added to a box, as the web's boxes write it (`imageMarkers.ts`): each one's
 * marker, numbered on from `first`, with a space before when the text there does not end in one, and one after. The
 * marker names the picture where the person means it; deleting it leaves the picture out of the send.
 */
export function markersFor(
  before: string,
  first: number,
  pictures: readonly PickedImage[],
): string {
  const markers = pictures.map((picture, index) => imageMarker(first + index, picture.size));
  return `${before === "" || /\s$/.test(before) ? "" : " "}${markers.join(" ")} `;
}

export interface PickedFile {
  readonly uri: string;
  readonly name: string;
  readonly size: number;
}

/** A size as people read it: bytes, KB or MB (as the web app's `sizeText`). */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The camera may not be used: iOS asks only once, after that only Settings can allow it. */
export class CameraRefused extends Error {
  constructor() {
    super("omp may not use the camera. Allow it in Settings → omp → Camera.");
  }
}

/** Pictures from the library (several) or one from the camera, each shrunk to a JPEG for the model; none if cancelled. */
export async function pickImages(from: "library" | "camera"): Promise<PickedImage[]> {
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 1 };
  // iOS opens the camera only once the app may use it: expo-image-picker refuses outright otherwise, so ask first.
  if (from === "camera") {
    const allowed = await ImagePicker.requestCameraPermissionsAsync();
    if (!allowed.granted) throw new CameraRefused();
  }
  const result =
    from === "camera"
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: true });
  if (result.canceled) return [];
  const picked: PickedImage[] = [];
  for (const asset of result.assets) {
    const one = await shrunk(asset.uri, asset.width, asset.height);
    if (one !== null) picked.push(one);
  }
  return picked;
}

/**
 * A picture made ready for the model: shrunk so its longest side is at most `LONGEST_SIDE`, as a JPEG (a HEIC from the
 * library too); null when it could not be read.
 */
export async function shrunk(
  uri: string,
  width: number,
  height: number,
): Promise<PickedImage | null> {
  const scale = Math.min(1, LONGEST_SIDE / Math.max(width, height, 1));
  const context = ImageManipulator.manipulate(uri);
  if (scale < 1) context.resize({ width: Math.round(width * scale) });
  const rendered = await context.renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.8, format: SaveFormat.JPEG, base64: true });
  if (saved.base64 === undefined) return null;
  return {
    image: { type: "image", data: saved.base64, mimeType: "image/jpeg" },
    uri: saved.uri,
    size: { width: saved.width, height: saved.height },
  };
}

/** Files from Files (several); none if cancelled. */
export async function pickFiles(): Promise<PickedFile[]> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return [];
  return result.assets.map((asset) => ({
    uri: asset.uri,
    name: asset.name === "" ? "file" : asset.name,
    size: asset.size ?? new File(asset.uri).size ?? 0,
  }));
}

/**
 * Uploads a picked file into the chat's folder under its own name, or `name (n).ext` when the folder or `reserved` (the
 * box's other files) holds it; `onName` hears the name at once. Reads and sends one chunk at a time, never over a file
 * already there. Returns the name.
 */
export async function uploadFile(
  client: AppClient,
  folder: FolderPath,
  file: PickedFile,
  options: {
    readonly reserved: ReadonlySet<string>;
    readonly onName: (name: string) => void;
    readonly onProgress: (sent: number) => void;
  },
): Promise<string> {
  const files = client.port(WorkspaceFilesPort);
  const listed = await files.list({ folder, showIgnored: true });
  const taken = new Set([...listed.entries.map((entry) => entry.name), ...options.reserved]);
  const name = taken.has(file.name) ? keepBothName(file.name, taken) : file.name;
  options.onName(name);
  const sent = await sendFile(
    client,
    folder,
    WorkspaceRelativePath.parse(name),
    file,
    null,
    options.onProgress,
  );
  if (sent.kind === "conflict") throw new Error(`${name} appeared there meanwhile: not uploaded.`);
  return name;
}
