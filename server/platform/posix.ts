/**
 * Thin `bun:ffi` bindings for POSIX operations Bun does not expose natively:
 * `flock(2)` on macOS/Linux (capturing thread-local `errno` immediately at the
 * FFI boundary) and Darwin `libproc`/`sysctl` for process inspection.
 */
import { dlopen, FFIType, type Pointer, ptr, read } from "bun:ffi";
import { Context, Effect, Layer, Schema } from "effect";
import * as os from "node:os";

export const LOCK_SH = 1;
export const LOCK_EX = 2;
export const LOCK_NB = 4;
export const LOCK_UN = 8;

export const PROC_PIDTBSDINFO = 3;
export const PROC_BSDINFO_SIZE = 136;
export const PROC_BSDINFO_PPID_OFFSET = 16;
export const PROC_BSDINFO_RUID_OFFSET = 28;
export const PROC_BSDINFO_COMM_OFFSET = 48;
export const PROC_BSDINFO_COMM_LEN = 16;
export const PROC_BSDINFO_NAME_OFFSET = 64;
export const PROC_BSDINFO_NAME_LEN = 32;
export const PROC_PIDPATHINFO_MAXSIZE = 4096;

export const CTL_KERN = 1;
export const KERN_ARGMAX = 8;
export const KERN_PROCARGS2 = 49;

export class PosixError extends Schema.TaggedError<
  PosixError,
  { readonly brand: unique symbol }
>()("PosixError", {
  syscall: Schema.String,
  errno: Schema.Int,
  message: Schema.String,
}) {}

interface DarwinProcessPrimitives {
  readonly procPidInfo: (
    pid: number,
    flavor: number,
    arg: bigint,
    buffer: Uint8Array,
  ) => number;
  readonly procPidPath: (pid: number, buffer: Uint8Array) => number;
  readonly sysctl: (
    mib: Int32Array,
    oldBuffer: Uint8Array,
    oldLen: BigUint64Array,
  ) => { readonly rc: number; readonly errno: number };
}

export interface PosixService {
  readonly platform: "darwin" | "linux";
  /** Returns 0 on success or positive errno captured immediately after `flock(2)`. */
  readonly flock: (fd: number, operation: number) => number;
  readonly darwin?: DarwinProcessPrimitives | undefined;
}

const makeFlock = (
  rawFlock: (fd: number, operation: number) => number,
  readErrno: () => number,
) => {
  const eintr = os.constants.errno.EINTR;
  return (fd: number, operation: number): number => {
    while (true) {
      if (rawFlock(fd, operation) === 0) return 0;
      const err = readErrno();
      if (err === eintr) continue;
      return err;
    }
  };
};

export class Posix extends Context.Service<Posix, PosixService>()(
  "leaf/server/platform/Posix",
) {
  static readonly layer: Layer.Layer<Posix, PosixError> = Layer.effect(
    Posix,
    Effect.suspend(() => {
      const platform = process.platform;
      if (platform !== "darwin" && platform !== "linux") {
        return Effect.fail(
          new PosixError({
            syscall: "dlopen",
            errno: 0,
            message: `Unsupported platform for POSIX FFI bindings: ${platform}`,
          }),
        );
      }

      if (platform === "darwin") {
        const lib = dlopen("libSystem.B.dylib", {
          flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
          __error: { args: [], returns: FFIType.ptr },
          proc_pidinfo: {
            args: [FFIType.i32, FFIType.i32, FFIType.u64, FFIType.ptr, FFIType.i32],
            returns: FFIType.i32,
          },
          proc_pidpath: {
            args: [FFIType.i32, FFIType.ptr, FFIType.u32],
            returns: FFIType.i32,
          },
          sysctl: {
            args: [
              FFIType.ptr,
              FFIType.u32,
              FFIType.ptr,
              FFIType.ptr,
              FFIType.ptr,
              FFIType.u64,
            ],
            returns: FFIType.i32,
          },
        });
        const readErrno = (): number => {
          const location = lib.symbols.__error() as Pointer | null;
          return location === null ? 0 : read.i32(location, 0);
        };
        return Effect.succeed(
          Posix.of({
            platform: "darwin",
            flock: makeFlock(lib.symbols.flock, readErrno),
            darwin: {
              procPidInfo: (pid, flavor, arg, buffer) =>
                lib.symbols.proc_pidinfo(
                  pid,
                  flavor,
                  arg,
                  ptr(buffer),
                  buffer.byteLength,
                ),
              procPidPath: (pid, buffer) =>
                lib.symbols.proc_pidpath(pid, ptr(buffer), buffer.byteLength),
              sysctl: (mib, oldBuffer, oldLen) => {
                const rc = lib.symbols.sysctl(
                  ptr(mib),
                  mib.length,
                  ptr(oldBuffer),
                  ptr(oldLen),
                  null,
                  0,
                );
                return { rc, errno: rc === 0 ? 0 : readErrno() };
              },
            },
          }),
        );
      }

      const lib = dlopen("libc.so.6", {
        flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
        __errno_location: { args: [], returns: FFIType.ptr },
      });
      const readErrno = (): number => {
        const location = lib.symbols.__errno_location() as Pointer | null;
        return location === null ? 0 : read.i32(location, 0);
      };
      return Effect.succeed(
        Posix.of({
          platform: "linux",
          flock: makeFlock(lib.symbols.flock, readErrno),
        }),
      );
    }),
  );
}
