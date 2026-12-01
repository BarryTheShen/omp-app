/**
 * Photos and files for a message, as the omp app's message box takes them (`docs/using.md`, "Pictures and files"):
 * a picture goes to the model with the message; any other file is uploaded into the chat's own folder (omp's
 * `local://`), a chunk at a time, and the message names it (`withAttached`).
 */
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  MAX_FILE_CHUNK_BYTES,
  WorkspaceFilesPort,
  WorkspaceRelativePath,
} from "@omp-app/contracts";
import type { ChatHostImage } from "@omp-app/contracts/chat-host";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { keepBothName } from "../../ui/src/panels/files/names";

/** A picture's longest side once shrunk: plenty for a model, a fraction of a phone photo's bytes. */
const LONGEST_SIDE = 2048;

export interface PickedImage {
  readonly image: ChatHostImage;
  /** For the thumbnail in the box. */
  readonly uri: string;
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

/** Base64 of bytes, in slices so a big chunk never makes one huge argument list. */
export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let start = 0; start < bytes.length; start += 0x8000)
    text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(text);
}

/** Pictures from the library (several) or one from the camera, each shrunk to a JPEG for the model; none if cancelled. */
export async function pickImages(from: "library" | "camera"): Promise<PickedImage[]> {
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 1 };
  const result =
    from === "camera"
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: true });
  if (result.canceled) return [];
  const picked: PickedImage[] = [];
  for (const asset of result.assets) {
    const scale = Math.min(1, LONGEST_SIDE / Math.max(asset.width, asset.height));
    const context = ImageManipulator.manipulate(asset.uri);
    if (scale < 1) context.resize({ width: Math.round(asset.width * scale) });
    const rendered = await context.renderAsync();
    const saved = await rendered.saveAsync({
      compress: 0.8,
      format: SaveFormat.JPEG,
      base64: true,
    });
    if (saved.base64 === undefined) continue;
    picked.push({
      image: { type: "image", data: saved.base64, mimeType: "image/jpeg" },
      uri: saved.uri,
    });
  }
  return picked;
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
  const { uploadId } = await files.beginWrite({
    folder,
    path: WorkspaceRelativePath.parse(name),
    expectedHash: null,
  });
  const handle = new File(file.uri).open();
  try {
    const size = handle.size ?? file.size;
    for (let offset = 0; offset < size; offset += MAX_FILE_CHUNK_BYTES) {
      handle.offset = offset;
      const bytes = await handle.readBytes(Math.min(MAX_FILE_CHUNK_BYTES, size - offset));
      await files.writeChunk({ uploadId, offset, bytes: toBase64(bytes) });
      options.onProgress(offset + bytes.length);
    }
  } finally {
    handle.close();
  }
  await files.commit({ uploadId });
  return name;
}
