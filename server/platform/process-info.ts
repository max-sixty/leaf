/**
 * Process inspection for macOS (`libproc` + `sysctl(KERN_PROCARGS2)`) and
 * Linux (`/proc/<pid>/{stat,status,exe,cmdline}` via Effect `FileSystem`).
 *
 * Mirrors `src/leaf/base/machine.py` (`pid_alive`, `process_info`, `ancestry`,
 * `process_argv`) without shelling out to `ps` (which macOS Seatbelt refuses).
 */
import { Context, Effect, FileSystem, Layer, Path } from "effect";
import {
  CTL_KERN,
  KERN_ARGMAX,
  KERN_PROCARGS2,
  PROC_BSDINFO_COMM_LEN,
  PROC_BSDINFO_COMM_OFFSET,
  PROC_BSDINFO_NAME_LEN,
  PROC_BSDINFO_NAME_OFFSET,
  PROC_BSDINFO_PPID_OFFSET,
  PROC_BSDINFO_RUID_OFFSET,
  PROC_BSDINFO_SIZE,
  PROC_PIDPATHINFO_MAXSIZE,
  PROC_PIDTBSDINFO,
  Posix,
  type PosixError,
} from "./posix";

export interface ProcessDetails {
  readonly ppid: number;
  readonly name: string;
}

export interface ProcessAncestor {
  readonly pid: number;
  readonly name: string;
}

const utf8Decoder = new TextDecoder();

const readCString = (buffer: Uint8Array, offset: number, maxLen: number): string => {
  let end = offset;
  const limit = Math.min(buffer.byteLength, offset + maxLen);
  while (end < limit && buffer[end] !== 0) {
    end++;
  }
  return utf8Decoder.decode(buffer.subarray(offset, end));
};

/**
 * Pure parser for Darwin `sysctl([CTL_KERN, KERN_PROCARGS2, pid])` output:
 * `int32 argc`, NUL-terminated `exec_path`, zero or more NUL padding bytes,
 * then `argc` NUL-terminated `argv` strings (preserving empty `""` entries).
 */
export const parseDarwinProcArgs2 = (
  buffer: Uint8Array,
): ReadonlyArray<string> | undefined => {
  if (buffer.byteLength < 4) return undefined;
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const argc = view.getInt32(0, true);
  if (argc < 0) return undefined;
  if (argc === 0) return [];

  let offset = 4;
  // Skip exec_path up to its terminating NUL.
  while (offset < buffer.byteLength && buffer[offset] !== 0) {
    offset++;
  }
  if (offset >= buffer.byteLength) return undefined;
  // Skip alignment NUL padding between exec_path and argv[0].
  while (offset < buffer.byteLength && buffer[offset] === 0) {
    offset++;
  }

  const argv: Array<string> = [];
  for (let i = 0; i < argc && offset < buffer.byteLength; i++) {
    const start = offset;
    while (offset < buffer.byteLength && buffer[offset] !== 0) {
      offset++;
    }
    argv.push(utf8Decoder.decode(buffer.subarray(start, offset)));
    // Advance past the single NUL terminator so a subsequent empty "" arg is preserved.
    offset++;
  }
  return argv;
};

/**
 * Pure parser for Linux `/proc/<pid>/stat`, handling spaces and `)` inside
 * the parenthesized `comm` field.
 */
export const parseLinuxProcStat = (statText: string): ProcessDetails | undefined => {
  const open = statText.indexOf("(");
  const close = statText.lastIndexOf(")");
  if (open === -1 || close === -1 || close <= open) return undefined;
  const name = statText.slice(open + 1, close);
  const rest = statText
    .slice(close + 1)
    .trimStart()
    .split(/\s+/);
  // rest[0] is state (R/S/Z/...), rest[1] is ppid
  if (rest.length < 2) return undefined;
  const ppid = Number.parseInt(rest[1]!, 10);
  if (!Number.isInteger(ppid) || ppid < 0) return undefined;
  return { ppid, name };
};

/** Pure parser for real UID from Linux `/proc/<pid>/status` (`Uid:\t<real> ...`). */
export const parseLinuxRealUid = (statusText: string): number | undefined => {
  const match = /^Uid:\s+(\d+)/m.exec(statusText);
  if (match === null) return undefined;
  const uid = Number.parseInt(match[1]!, 10);
  return Number.isInteger(uid) && uid >= 0 ? uid : undefined;
};

/** Pure parser for NUL-delimited Linux `/proc/<pid>/cmdline`. */
export const parseLinuxCmdline = (bytes: Uint8Array): ReadonlyArray<string> => {
  if (bytes.byteLength === 0) return [];
  const end =
    bytes[bytes.byteLength - 1] === 0 ? bytes.byteLength - 1 : bytes.byteLength;
  if (end === 0) return [];
  const args: Array<string> = [];
  let start = 0;
  for (let i = 0; i < end; i++) {
    if (bytes[i] === 0) {
      args.push(utf8Decoder.decode(bytes.subarray(start, i)));
      start = i + 1;
    }
  }
  args.push(utf8Decoder.decode(bytes.subarray(start, end)));
  return args;
};

const restoreTruncatedName = (
  kernelName: string,
  executablePath: string | undefined,
  basename: (p: string) => string,
): string => {
  if (executablePath === undefined || executablePath.length === 0) {
    return kernelName;
  }
  const cleaned = executablePath.endsWith(" (deleted)")
    ? executablePath.slice(0, -" (deleted)".length)
    : executablePath;
  const base = basename(cleaned);
  if (base.length > kernelName.length && base.startsWith(kernelName)) {
    return base;
  }
  return kernelName;
};

const isValidPid = (pid: number): boolean => Number.isInteger(pid) && pid > 0;

const makeAncestry = (
  infoOf: (pid: number) => Effect.Effect<ProcessDetails | undefined>,
) =>
  Effect.fn("ProcessInfo.ancestry")(function* (
    startPid: number = process.pid,
  ): Effect.fn.Return<ReadonlyArray<ProcessAncestor>> {
    const chain: Array<ProcessAncestor> = [];
    const visited = new Set<number>();
    let current = startPid;
    while (current > 1 && !visited.has(current)) {
      visited.add(current);
      const details = yield* infoOf(current);
      if (details === undefined) break;
      chain.push({ pid: current, name: details.name });
      current = details.ppid;
    }
    return chain;
  });

export class ProcessInfo extends Context.Service<
  ProcessInfo,
  {
    /**
     * Whether `pid` is a running process owned by this user. Distinguishes
     * macOS Seatbelt `EPERM` on this user's own process from another user's
     * recycled PID (e.g. root PID 1).
     */
    pidAlive(pid: number): Effect.Effect<boolean>;
    /** Parent PID and executable name of `pid`, or `undefined` when gone or inaccessible. */
    processInfo(pid: number): Effect.Effect<ProcessDetails | undefined>;
    /** Walk from `startPid` (default `process.pid`) upward until PID 1 or exit. */
    ancestry(startPid?: number): Effect.Effect<ReadonlyArray<ProcessAncestor>>;
    /** Command-line arguments of `pid`, or `undefined` when gone or inaccessible. */
    processArgv(pid: number): Effect.Effect<ReadonlyArray<string> | undefined>;
  }
>()("leaf/server/platform/ProcessInfo") {
  static readonly layerDarwinNoDeps: Layer.Layer<
    ProcessInfo,
    never,
    Posix | Path.Path
  > = Layer.effect(
    ProcessInfo,
    Effect.gen(function* () {
      const posix = yield* Posix;
      const pathService = yield* Path.Path;
      const darwin = posix.darwin!;

      // Query KERN_ARGMAX once for sizing KERN_PROCARGS2 buffers.
      const defaultArgMax = (() => {
        const mib = new Int32Array([CTL_KERN, KERN_ARGMAX]);
        const out = new Uint8Array(4);
        const len = new BigUint64Array([4n]);
        const { rc } = darwin.sysctl(mib, out, len);
        if (rc === 0 && len[0] === 4n) {
          const val = new DataView(out.buffer).getInt32(0, true);
          if (val > 0 && val <= 4 * 1024 * 1024) return val;
        }
        return 262_144;
      })();

      const readBsdInfo = (pid: number): Uint8Array | undefined => {
        const buffer = new Uint8Array(PROC_BSDINFO_SIZE);
        const bytes = darwin.procPidInfo(pid, PROC_PIDTBSDINFO, 0n, buffer);
        return bytes === PROC_BSDINFO_SIZE ? buffer : undefined;
      };

      const readExecPath = (pid: number): string | undefined => {
        const buffer = new Uint8Array(PROC_PIDPATHINFO_MAXSIZE);
        const len = darwin.procPidPath(pid, buffer);
        return len > 0 ? utf8Decoder.decode(buffer.subarray(0, len)) : undefined;
      };

      const pidAlive = Effect.fn("ProcessInfo.pidAlive")(function* (
        pid: number,
      ): Effect.fn.Return<boolean> {
        if (!isValidPid(pid)) return false;
        const err = posix.kill(pid, 0);
        if (err === 0) return true;
        if (err === posix.errno.ESRCH) return false;
        if (err === posix.errno.EPERM) {
          const bsd = readBsdInfo(pid);
          if (bsd === undefined) return false;
          const ruid = new DataView(bsd.buffer).getUint32(
            PROC_BSDINFO_RUID_OFFSET,
            true,
          );
          return ruid === posix.getuid();
        }
        return false;
      });

      const processInfo = Effect.fn("ProcessInfo.processInfo")(function* (
        pid: number,
      ): Effect.fn.Return<ProcessDetails | undefined> {
        if (!isValidPid(pid)) return undefined;
        const bsd = readBsdInfo(pid);
        if (bsd === undefined) return undefined;
        const ppid = new DataView(bsd.buffer).getUint32(PROC_BSDINFO_PPID_OFFSET, true);
        const pbiName = readCString(
          bsd,
          PROC_BSDINFO_NAME_OFFSET,
          PROC_BSDINFO_NAME_LEN,
        );
        const pbiComm = readCString(
          bsd,
          PROC_BSDINFO_COMM_OFFSET,
          PROC_BSDINFO_COMM_LEN,
        );
        const rawName = pbiName.length > 0 ? pbiName : pbiComm;
        const name =
          rawName.length >= 15
            ? restoreTruncatedName(rawName, readExecPath(pid), pathService.basename)
            : rawName;
        return { ppid, name };
      });

      const processArgv = Effect.fn("ProcessInfo.processArgv")(function* (
        pid: number,
      ): Effect.fn.Return<ReadonlyArray<string> | undefined> {
        if (!isValidPid(pid)) return undefined;
        const mib = new Int32Array([CTL_KERN, KERN_PROCARGS2, pid]);
        let capacity = defaultArgMax;
        for (let attempt = 0; attempt < 3; attempt++) {
          const buffer = new Uint8Array(capacity);
          const size = new BigUint64Array([BigInt(capacity)]);
          const { errno, rc } = darwin.sysctl(mib, buffer, size);
          if (rc === 0) {
            const actual = Number(size[0]);
            return parseDarwinProcArgs2(buffer.subarray(0, actual));
          }
          if (errno === posix.errno.ENOMEM) {
            capacity *= 2;
            continue;
          }
          return undefined;
        }
        return undefined;
      });

      return ProcessInfo.of({
        pidAlive,
        processInfo,
        ancestry: makeAncestry(processInfo),
        processArgv,
      });
    }),
  );

  static readonly layerLinuxNoDeps: Layer.Layer<
    ProcessInfo,
    never,
    Posix | FileSystem.FileSystem | Path.Path
  > = Layer.effect(
    ProcessInfo,
    Effect.gen(function* () {
      const posix = yield* Posix;
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;

      const pidAlive = Effect.fn("ProcessInfo.pidAlive")(function* (
        pid: number,
      ): Effect.fn.Return<boolean> {
        if (!isValidPid(pid)) return false;
        const err = posix.kill(pid, 0);
        if (err === 0) return true;
        if (err === posix.errno.ESRCH) return false;
        if (err === posix.errno.EPERM) {
          const status = yield* fs
            .readFileString(`/proc/${pid}/status`)
            .pipe(Effect.option);
          if (status._tag === "None") return false;
          const ruid = parseLinuxRealUid(status.value);
          return ruid !== undefined && ruid === posix.getuid();
        }
        return false;
      });

      const processInfo = Effect.fn("ProcessInfo.processInfo")(function* (
        pid: number,
      ): Effect.fn.Return<ProcessDetails | undefined> {
        if (!isValidPid(pid)) return undefined;
        const statText = yield* fs
          .readFileString(`/proc/${pid}/stat`)
          .pipe(Effect.option);
        if (statText._tag === "None") return undefined;
        const parsed = parseLinuxProcStat(statText.value);
        if (parsed === undefined) return undefined;
        if (parsed.name.length < 15) return parsed;
        const exe = yield* fs.readLink(`/proc/${pid}/exe`).pipe(Effect.option);
        const name = restoreTruncatedName(
          parsed.name,
          exe._tag === "Some" ? exe.value : undefined,
          pathService.basename,
        );
        return { ppid: parsed.ppid, name };
      });

      const processArgv = Effect.fn("ProcessInfo.processArgv")(function* (
        pid: number,
      ): Effect.fn.Return<ReadonlyArray<string> | undefined> {
        if (!isValidPid(pid)) return undefined;
        const bytes = yield* fs.readFile(`/proc/${pid}/cmdline`).pipe(Effect.option);
        if (bytes._tag === "None") return undefined;
        return parseLinuxCmdline(bytes.value);
      });

      return ProcessInfo.of({
        pidAlive,
        processInfo,
        ancestry: makeAncestry(processInfo),
        processArgv,
      });
    }),
  );

  static readonly layer: Layer.Layer<
    ProcessInfo,
    PosixError,
    FileSystem.FileSystem | Path.Path
  > = Layer.unwrap(
    Effect.sync(() =>
      process.platform === "darwin"
        ? ProcessInfo.layerDarwinNoDeps
        : ProcessInfo.layerLinuxNoDeps,
    ),
  ).pipe(Layer.provide(Posix.layer));
}
