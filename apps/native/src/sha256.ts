import type { Sha256 } from "@omp-app/contracts";
import { CryptoDigestAlgorithm, digest } from "expo-crypto";

/** iOS's own hashing (`scanning.ts`: not in every app file). */
export const sha256: Sha256 = async (bytes) =>
  new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes as BufferSource));
