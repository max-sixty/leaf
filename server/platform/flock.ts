/**
 * `flock(2)` and `dup(2)` through `bun:ffi`. They sit apart from `posix.ts` so that the
 * thread a contended lock waits on (`flock-worker.ts`) starts without loading Effect.
 */
import { dlopen, FFIType, type Pointer, read } from "bun:ffi";
import * as os from "node:os";

export const LOCK_SH = 1;
export const LOCK_EX = 2;
export const LOCK_NB = 4;
export const LOCK_UN = 8;

export interface FlockCalls {
  /** Returns 0 on success or positive errno captured immediately after `flock(2)`. */
  readonly flock: (fd: number, operation: number) => number;
  /** A second descriptor on the same open file, so on the same lock. */
  readonly dup: (fd: number) => number;
}

const CALLS = {
  flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  dup: { args: [FFIType.i32], returns: FFIType.i32 },
} as const;
const LOCATION = { args: [], returns: FFIType.ptr } as const;

export const openFlock = (platform: "darwin" | "linux"): FlockCalls => {
  const { calls, location } =
    platform === "darwin"
      ? (({ symbols }) => ({ calls: symbols, location: symbols.__error }))(
          dlopen("libSystem.B.dylib", { ...CALLS, __error: LOCATION }),
        )
      : (({ symbols }) => ({ calls: symbols, location: symbols.__errno_location }))(
          dlopen("libc.so.6", { ...CALLS, __errno_location: LOCATION }),
        );
  const eintr = os.constants.errno.EINTR;
  return {
    flock: (fd, operation) => {
      while (true) {
        if (calls.flock(fd, operation) === 0) return 0;
        const errno = read.i32(location() as Pointer, 0);
        if (errno !== eintr) return errno;
      }
    },
    dup: calls.dup,
  };
};
