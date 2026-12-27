import { dlopen, FFIType } from "bun:ffi";

/** The settings of glibc's `mallopt` this changes, by their numbers in `malloc.h`. */
const M_TRIM_THRESHOLD = -1;
const M_MMAP_THRESHOLD = -3;
const MIB = 1024 * 1024;

/**
 * What omp's native parts free goes back to the system. They work on some sixty threads, each with memory of its own from
 * glibc, which keeps what is freed at the end of it up to a size it raises by itself to 64 MB: a chat that had worked for
 * a day held 350 to 420 MB of it with 35 to 110 MB in use (measured 2026-12-27), and omp's own `malloc_trim` does not
 * reach it. Set once, the two sizes stay where they are: more than 1 MB free at an end goes back at once, and a block
 * of more than 1 MB is mapped by itself.
 *
 * For this process alone, and only where glibc is: other systems have no such setting and nothing happens.
 */
export function returnFreedMemory(): void {
  if (process.platform !== "linux") return;
  try {
    const { symbols } = dlopen("libc.so.6", {
      mallopt: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
    });
    symbols.mallopt(M_TRIM_THRESHOLD, MIB);
    symbols.mallopt(M_MMAP_THRESHOLD, MIB);
  } catch {
    // Linux without glibc (musl): a chat works the same, with whatever its allocator keeps.
  }
}
