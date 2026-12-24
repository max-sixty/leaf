/**
 * Thin `bun:ffi` POSIX bindings for `server/platform/`.
 *
 * Captures thread-local `errno` immediately at the FFI boundary (`__error` on
 * macOS, `__errno_location` on Linux) so no intervening runtime work can
 * clobber it, and keeps Darwin vs Linux errno and struct constants in one home.
 */
import { dlopen, FFIType, type Pointer, ptr, read } from "bun:ffi";
import { Context, Effect, Layer, Schema } from "effect";

export const LOCK_SH = 1;
export const LOCK_EX = 2;
export const LOCK_NB = 4;
export const LOCK_UN = 8;

export const F_SETFD = 2;
export const FD_CLOEXEC = 1;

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

export interface PosixErrnoConstants {
  readonly EPERM: number;
  readonly ESRCH: number;
  readonly EINTR: number;
  readonly EBADF: number;
  readonly ENOMEM: number;
  readonly EAGAIN: number;
  readonly EWOULDBLOCK: number;
}

export const DARWIN_ERRNO: PosixErrnoConstants = {
  EPERM: 1,
  ESRCH: 3,
  EINTR: 4,
  EBADF: 9,
  ENOMEM: 12,
  EAGAIN: 35,
  EWOULDBLOCK: 35,
};

export const LINUX_ERRNO: PosixErrnoConstants = {
  EPERM: 1,
  ESRCH: 3,
  EINTR: 4,
  EBADF: 9,
  ENOMEM: 12,
  EAGAIN: 11,
  EWOULDBLOCK: 11,
};

export class PosixError extends Schema.TaggedError<
  PosixError,
  { readonly brand: unique symbol }
>()("PosixError", {
  syscall: Schema.String,
  errno: Schema.Int,
  message: Schema.String,
}) {}

export interface DarwinProcessPrimitives {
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
  readonly errno: PosixErrnoConstants;
  /** Returns 0 on success or positive errno captured immediately after `flock(2)`. */
  readonly flock: (fd: number, operation: number) => number;
  /** Returns 0 on success or positive errno captured immediately after `kill(2)`. */
  readonly kill: (pid: number, signal: number) => number;
  readonly getuid: () => number;
  /** Creates a one-way POSIX pipe with `FD_CLOEXEC` set on both ends. */
  readonly pipeCloexec: Effect.Effect<
    readonly [readFd: number, writeFd: number],
    PosixError
  >;
  readonly darwin?: DarwinProcessPrimitives | undefined;
}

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
          kill: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
          getuid: { args: [], returns: FFIType.u32 },
          pipe: { args: [FFIType.ptr], returns: FFIType.i32 },
          fcntl: {
            args: [FFIType.i32, FFIType.i32, FFIType.i32],
            returns: FFIType.i32,
          },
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

        const flock = (fd: number, operation: number): number => {
          while (true) {
            const rc = lib.symbols.flock(fd, operation);
            if (rc === 0) return 0;
            const err = readErrno();
            if (err === DARWIN_ERRNO.EINTR) continue;
            return err;
          }
        };

        const kill = (pid: number, signal: number): number => {
          const rc = lib.symbols.kill(pid, signal);
          return rc === 0 ? 0 : readErrno();
        };

        const pipeCloexec = Effect.suspend(() => {
          const fds = new Int32Array(2);
          const rc = lib.symbols.pipe(ptr(fds));
          if (rc !== 0) {
            const err = readErrno();
            return Effect.fail(
              new PosixError({
                syscall: "pipe",
                errno: err,
                message: `pipe(2) failed with errno ${err}`,
              }),
            );
          }
          const readFd = fds[0]!;
          const writeFd = fds[1]!;
          for (const fd of [readFd, writeFd]) {
            if (lib.symbols.fcntl(fd, F_SETFD, FD_CLOEXEC) !== 0) {
              const err = readErrno();
              return Effect.fail(
                new PosixError({
                  syscall: "fcntl",
                  errno: err,
                  message: `fcntl(FD_CLOEXEC) failed with errno ${err}`,
                }),
              );
            }
          }
          return Effect.succeed([readFd, writeFd] as const);
        });

        return Effect.succeed(
          Posix.of({
            platform: "darwin",
            errno: DARWIN_ERRNO,
            flock,
            kill,
            getuid: () => lib.symbols.getuid(),
            pipeCloexec,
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
        kill: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
        getuid: { args: [], returns: FFIType.u32 },
        pipe: { args: [FFIType.ptr], returns: FFIType.i32 },
        fcntl: {
          args: [FFIType.i32, FFIType.i32, FFIType.i32],
          returns: FFIType.i32,
        },
        __errno_location: { args: [], returns: FFIType.ptr },
      });

      const readErrno = (): number => {
        const location = lib.symbols.__errno_location() as Pointer | null;
        return location === null ? 0 : read.i32(location, 0);
      };

      const flock = (fd: number, operation: number): number => {
        while (true) {
          const rc = lib.symbols.flock(fd, operation);
          if (rc === 0) return 0;
          const err = readErrno();
          if (err === LINUX_ERRNO.EINTR) continue;
          return err;
        }
      };

      const kill = (pid: number, signal: number): number => {
        const rc = lib.symbols.kill(pid, signal);
        return rc === 0 ? 0 : readErrno();
      };

      const pipeCloexec = Effect.suspend(() => {
        const fds = new Int32Array(2);
        const rc = lib.symbols.pipe(ptr(fds));
        if (rc !== 0) {
          const err = readErrno();
          return Effect.fail(
            new PosixError({
              syscall: "pipe",
              errno: err,
              message: `pipe(2) failed with errno ${err}`,
            }),
          );
        }
        const readFd = fds[0]!;
        const writeFd = fds[1]!;
        for (const fd of [readFd, writeFd]) {
          if (lib.symbols.fcntl(fd, F_SETFD, FD_CLOEXEC) !== 0) {
            const err = readErrno();
            return Effect.fail(
              new PosixError({
                syscall: "fcntl",
                errno: err,
                message: `fcntl(FD_CLOEXEC) failed with errno ${err}`,
              }),
            );
          }
        }
        return Effect.succeed([readFd, writeFd] as const);
      });

      return Effect.succeed(
        Posix.of({
          platform: "linux",
          errno: LINUX_ERRNO,
          flock,
          kill,
          getuid: () => lib.symbols.getuid(),
          pipeCloexec,
        }),
      );
    }),
  );
}
