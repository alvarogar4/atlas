// flock(2) through bun:ffi, for the log hook and the tools that hold a lock while they write.
import { dlopen, FFIType } from "bun:ffi";

export const LOCK_SH = 1;
export const LOCK_EX = 2;
export const LOCK_NB = 4;
export const LOCK_UN = 8;

let call: ((fd: number, operation: number) => number) | undefined;

// 0 when the lock is taken, -1 when it is not (held elsewhere with LOCK_NB, or an error).
export function flock(fd: number, operation: number): number {
  call ??= dlopen(process.platform === "darwin" ? "libc.dylib" : "libc.so.6", {
    flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  }).symbols.flock;
  return call(fd, operation);
}
