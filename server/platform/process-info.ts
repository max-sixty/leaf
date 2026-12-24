/**
 * Process inspection for macOS (`libproc` + `sysctl(KERN_PROCARGS2)`) and
 * Linux (`/proc/<pid>/{stat,status,exe,cmdline}` via Effect `FileSystem`).
 *
 * Uses Bun's native `process.kill(pid, 0)` and `process.getuid()`, dropping
 * to Darwin `libproc` or Linux `/proc` only when `EPERM` or metadata/argv
 * readings are needed (avoiding setuid `/bin/ps`, which macOS Seatbelt refuses).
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

const signalProbe = (pid: number): "alive" | "dead" | "eperm" => {
  try {
    process.kill(pid, 0);
    return "alive";
  } catch (cause) {
    const code =
      typeof cause === "object" && cause !== null && "code" in cause
        ? String((cause as { code?: unknown }).code)
        : undefined;
    if (code === "EPERM") return "eperm";
    return "dead";
  }
};

/**
 * Pure parser for Darwin `sysctl([CTL_KERN, KERN_PROCARGS2, pid])` output:
 * `int32 argc`, NUL-terminated `exec_path`, zero or more NUL padding bytes,
 * then `argc` NUL-terminated `argv` strings. Returns `undefined` for truncated
 * buffers where fewer than `argc` arguments are present.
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
  while (offset < buffer.byteLength && buffer[offset] !== 0) {
    offset++;
  }
  if (offset >= buffer.byteLength) return undefined;
  while (offset < buffer.byteLength && buffer[offset] === 0) {
    offset++;
  }

  const argv: Array<string> = [];
  for (let i = 0; i < argc; i++) {
    if (offset >= buffer.byteLength) return undefined;
    const start = offset;
    while (offset < buffer.byteLength && buffer[offset] !== 0) {
      offset++;
    }
    if (offset >= buffer.byteLength) return undefined;
    argv.push(utf8Decoder.decode(buffer.subarray(start, offset)));
    offset++;
  }
  return argv;
};

/** Pure parser for Linux `/proc/<pid>/stat`, handling spaces and `)` in `comm`. */
export const parseLinuxProcStat = (statText: string): ProcessDetails | undefined => {
  const open = statText.indexOf("(");
  const close = statText.lastIndexOf(")");
  if (open === -1 || close === -1 || close <= open) return undefined;
  const name = statText.slice(open + 1, close);
  const rest = statText
    .slice(close + 1)
    .trimStart()
    .split(/\s+/);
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

/**
 * Pure parser for NUL-delimited Linux `/proc/<pid>/cmdline`.
 * Preserves a single empty argument (`new Uint8Array([0])` -> `[""]`).
 */
export const parseLinuxCmdline = (bytes: Uint8Array): ReadonlyArray<string> => {
  if (bytes.byteLength === 0) return [];
  const end =
    bytes[bytes.byteLength - 1] === 0 ? bytes.byteLength - 1 : bytes.byteLength;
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
  // Only expand names that hit the kernel's 15-byte `comm` truncation limit
  // (Linux `TASK_COMM_LEN - 1`, Darwin `MAXCOMLEN - 1`), so a short symlink
  // name such as `codex` -> `codex-x86_64-unknown-linux-musl` stays `codex`.
  if (
    kernelName.length < 15 ||
    executablePath === undefined ||
    executablePath.length === 0
  ) {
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
    pidAlive(pid: number): Effect.Effect<boolean>;
    processInfo(pid: number): Effect.Effect<ProcessDetails | undefined>;
    ancestry(startPid?: number): Effect.Effect<ReadonlyArray<ProcessAncestor>>;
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
      const currentUid = process.getuid?.() ?? -1;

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
        const probe = signalProbe(pid);
        if (probe === "alive") return true;
        if (probe === "dead") return false;
        const bsd = readBsdInfo(pid);
        if (bsd === undefined) return false;
        const ruid = new DataView(bsd.buffer).getUint32(PROC_BSDINFO_RUID_OFFSET, true);
        return ruid === currentUid;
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
        const kernelName = pbiName.length > 0 ? pbiName : pbiComm;
        const name = restoreTruncatedName(
          kernelName,
          readExecPath(pid),
          pathService.basename,
        );
        return { ppid, name };
      });

      const processArgv = Effect.fn("ProcessInfo.processArgv")(function* (
        pid: number,
      ): Effect.fn.Return<ReadonlyArray<string> | undefined> {
        if (!isValidPid(pid)) return undefined;
        const mib = new Int32Array([CTL_KERN, KERN_PROCARGS2, pid]);
        let size = defaultArgMax;
        for (let attempt = 0; attempt < 2; attempt++) {
          const buffer = new Uint8Array(size);
          const oldLen = new BigUint64Array([BigInt(size)]);
          const { rc } = darwin.sysctl(mib, buffer, oldLen);
          if (rc === 0) {
            return parseDarwinProcArgs2(buffer.subarray(0, Number(oldLen[0]!)));
          }
          size *= 2;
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
    FileSystem.FileSystem | Path.Path
  > = Layer.effect(
    ProcessInfo,
    Effect.gen(function* () {
      const fsService = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const currentUid = process.getuid?.() ?? -1;

      const pidAlive = Effect.fn("ProcessInfo.pidAlive")(function* (
        pid: number,
      ): Effect.fn.Return<boolean> {
        if (!isValidPid(pid)) return false;
        const probe = signalProbe(pid);
        if (probe === "alive") return true;
        if (probe === "dead") return false;
        const status = yield* fsService
          .readFileString(`/proc/${pid}/status`)
          .pipe(Effect.option);
        if (status._tag === "None") return false;
        return parseLinuxRealUid(status.value) === currentUid;
      });

      const processInfo = Effect.fn("ProcessInfo.processInfo")(function* (
        pid: number,
      ): Effect.fn.Return<ProcessDetails | undefined> {
        if (!isValidPid(pid)) return undefined;
        const statText = yield* fsService
          .readFileString(`/proc/${pid}/stat`)
          .pipe(Effect.option);
        if (statText._tag === "None") return undefined;
        const parsed = parseLinuxProcStat(statText.value);
        if (parsed === undefined) return undefined;
        const exePath = yield* fsService
          .readLink(`/proc/${pid}/exe`)
          .pipe(Effect.option);
        const name = restoreTruncatedName(
          parsed.name,
          exePath._tag === "Some" ? exePath.value : undefined,
          pathService.basename,
        );
        return { ppid: parsed.ppid, name };
      });

      const processArgv = Effect.fn("ProcessInfo.processArgv")(function* (
        pid: number,
      ): Effect.fn.Return<ReadonlyArray<string> | undefined> {
        if (!isValidPid(pid)) return undefined;
        const bytes = yield* fsService
          .readFile(`/proc/${pid}/cmdline`)
          .pipe(Effect.option);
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
        ? ProcessInfo.layerDarwinNoDeps.pipe(Layer.provide(Posix.layer))
        : ProcessInfo.layerLinuxNoDeps,
    ),
  );
}
