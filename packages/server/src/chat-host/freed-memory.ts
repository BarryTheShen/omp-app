import { dlopen, FFIType } from "bun:ffi";

/** The settings of glibc's `mallopt` this changes, by their numbers in `malloc.h`. */
const M_TRIM_THRESHOLD = -1;
const M_MMAP_THRESHOLD = -3;
const MIB = 1024 * 1024;

/** How much the program must have grown, since its memory was last given back, for that to be worth doing again. */
const GROWN = 64 * MIB;

/**
 * What omp's native parts free goes back to the system. They work on some sixty threads, each with memory of its own from
 * glibc, which keeps what is freed there: at the end of it up to a size it raises by itself to 64 MB, in the middle all of
 * it. omp hands the middle back once no native work has run for five seconds, and a chat whose helpers work has no such
 * five seconds: one that had been at it for two days held 1,600 MB with 110 MB in use (measured 2026-12-27). So two sizes
 * are set once and stay where they are (more than 1 MB free at an end goes back at once, a block of more than 1 MB is
 * mapped by itself), and every `everyMs` the middle goes back too, if the program has grown: that takes 20 to 50 ms, and
 * six shells at work side by side then kept 20 MB instead of 470.
 *
 * For this process alone, and only where glibc is: other systems have no such setting and nothing happens.
 */
export function returnFreedMemory(everyMs = 60_000): void {
  if (process.platform !== "linux") return;
  try {
    const { symbols } = dlopen("libc.so.6", {
      mallopt: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
      malloc_trim: { args: [FFIType.u64], returns: FFIType.i32 },
    });
    symbols.mallopt(M_TRIM_THRESHOLD, MIB);
    symbols.mallopt(M_MMAP_THRESHOLD, MIB);
    let least = process.memoryUsage.rss();
    setInterval(() => {
      const now = process.memoryUsage.rss();
      if (now - least < GROWN) {
        least = Math.min(least, now);
        return;
      }
      symbols.malloc_trim(0n);
      least = process.memoryUsage.rss();
    }, everyMs).unref();
  } catch {
    // Linux without glibc (musl): a chat works the same, with whatever its allocator keeps.
  }
}
