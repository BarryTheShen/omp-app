/** Who is at the other end of a Unix socket, by the kernel's word: Bun gives a socket's descriptor, not its credentials. */
import { dlopen, FFIType, ptr } from "bun:ffi";

const SOL_SOCKET = 1;
const SO_PEERCRED = 17;

const open = () =>
  dlopen("libc.so.6", {
    getsockopt: {
      args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    },
  });
let libc: ReturnType<typeof open> | undefined;

/** The process that connected to this socket; null when it cannot be told. */
export function peerPid(socket: Bun.Socket<unknown>): number | null {
  const { fd } = socket as unknown as { readonly fd: number };
  libc ??= open();
  const who = new Int32Array(3); // its process, user and group
  const size = new Uint32Array([who.byteLength]);
  const failed = libc.symbols.getsockopt(fd, SOL_SOCKET, SO_PEERCRED, ptr(who), ptr(size));
  return failed === 0 && who[0] !== undefined && who[0] > 0 ? who[0] : null;
}
