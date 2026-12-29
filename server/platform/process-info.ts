/**
 * Process inspection for macOS (`libproc` + `sysctl(KERN_PROCARGS2)`) and
 * Linux (`/proc/<pid>/{stat,status,exe,cmdline,environ,cwd}` via Effect `FileSystem`).
 *
 * Uses Bun's native `process.kill(pid, 0)` and `process.getuid()`, dropping
 * to Darwin `libproc` or Linux `/proc` only when `EPERM` or metadata/argv/env/cwd
 * readings are needed (avoiding setuid `/bin/ps`, which macOS Seatbelt refuses).
 */
import * as os from "node:os";
import { Context, Effect, FileSystem, Layer, Path } from "effect";
import { errorCode } from "./fs-ops";
import {
  CTL_KERN,
  KERN_ARGMAX,
  KERN_PROCARGS2,
  MAXPATHLEN,
  PROC_BSDINFO_COMM_LEN,
  PROC_BSDINFO_COMM_OFFSET,
  PROC_BSDINFO_NAME_LEN,
  PROC_BSDINFO_NAME_OFFSET,
  PROC_BSDINFO_PPID_OFFSET,
  PROC_BSDINFO_RUID_OFFSET,
  PROC_BSDINFO_SIZE,
  PROC_PIDPATHINFO_MAXSIZE,
  PROC_PIDTBSDINFO,
  PROC_PIDVNODEPATHINFO,
  PROC_VNODEPATHINFO_CDIR_PATH_OFFSET,
  PROC_VNODEPATHINFO_SIZE,
  Posix,
} from "./posix";

export interface ProcessDetails {
  readonly ppid: number;
  readonly name: string;
}

export interface ProcessAncestor {
  readonly pid: number;
  readonly name: string;
}

export interface ProcessEntry {
  readonly pid: number;
  readonly ppid: number;
  readonly name: string;
  readonly argv: ReadonlyArray<string>;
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
    return errorCode(cause) === "EPERM" ? "eperm" : "dead";
  }
};

interface DarwinProcArgs2 {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
}

/**
 * Pure parser for Darwin `sysctl([CTL_KERN, KERN_PROCARGS2, pid])` output:
 * `int32 argc`, NUL-terminated `exec_path`, zero or more NUL padding bytes,
 * `argc` NUL-terminated `argv` strings, then NUL-terminated `KEY=VALUE` `envp`
 * strings terminated by an empty NUL before Darwin's `apple[]` auxiliary vector.
 * Returns `undefined` for truncated buffers where fewer than `argc` arguments are present.
 */
const parseDarwinProcArgs2Parts = (buffer: Uint8Array): DarwinProcArgs2 | undefined => {
  if (buffer.byteLength < 4) return undefined;
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const argc = view.getInt32(0, true);
  if (argc < 0) return undefined;

  let offset = 4;
  while (offset < buffer.byteLength && buffer[offset] !== 0) {
    offset++;
  }
  if (offset >= buffer.byteLength) {
    return argc === 0 ? { argv: [], env: {} } : undefined;
  }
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

  const envEntries: Array<readonly [string, string]> = [];
  while (offset < buffer.byteLength && buffer[offset] !== 0) {
    const start = offset;
    while (offset < buffer.byteLength && buffer[offset] !== 0) {
      offset++;
    }
    const entry = utf8Decoder.decode(buffer.subarray(start, offset));
    const eq = entry.indexOf("=");
    if (eq > 0) {
      envEntries.push([entry.slice(0, eq), entry.slice(eq + 1)]);
    }
    offset++;
  }
  return { argv, env: Object.fromEntries(envEntries) };
};

export const parseDarwinProcArgs2 = (
  buffer: Uint8Array,
): ReadonlyArray<string> | undefined => parseDarwinProcArgs2Parts(buffer)?.argv;

export const parseDarwinProcEnv = (
  buffer: Uint8Array,
): Readonly<Record<string, string>> | undefined =>
  parseDarwinProcArgs2Parts(buffer)?.env;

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

/** Pure parser for NUL-delimited Linux `/proc/<pid>/environ` `KEY=VALUE` entries. */
export const parseLinuxEnviron = (
  bytes: Uint8Array,
): Readonly<Record<string, string>> => {
  if (bytes.byteLength === 0) return {};
  const entries: Array<readonly [string, string]> = [];
  let start = 0;
  for (let i = 0; i <= bytes.byteLength; i++) {
    if (i < bytes.byteLength && bytes[i] !== 0) continue;
    if (i > start) {
      const entry = utf8Decoder.decode(bytes.subarray(start, i));
      const eq = entry.indexOf("=");
      if (eq > 0) {
        entries.push([entry.slice(0, eq), entry.slice(eq + 1)]);
      }
    }
    start = i + 1;
  }
  return Object.fromEntries(entries);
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
    readonly listPids: Effect.Effect<ReadonlyArray<number>>;
    processEnv(
      pid: number,
    ): Effect.Effect<Readonly<Record<string, string>> | undefined>;
    processCwd(pid: number): Effect.Effect<string | undefined>;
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
      const enomem = os.constants.errno.ENOMEM;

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

      // Reused scratch buffers for synchronous FFI calls (single-threaded JS).
      const bsdBuf = new Uint8Array(PROC_BSDINFO_SIZE);
      const bsdView = new DataView(bsdBuf.buffer);
      const vnodeBuf = new Uint8Array(PROC_VNODEPATHINFO_SIZE);
      const execPathBuf = new Uint8Array(PROC_PIDPATHINFO_MAXSIZE);
      const argBuf = new Uint8Array(defaultArgMax);

      const readBsdInfo = (pid: number): boolean =>
        darwin.procPidInfo(pid, PROC_PIDTBSDINFO, 0n, bsdBuf) === PROC_BSDINFO_SIZE;

      const readExecPath = (pid: number): string | undefined => {
        const len = darwin.procPidPath(pid, execPathBuf);
        return len > 0 ? utf8Decoder.decode(execPathBuf.subarray(0, len)) : undefined;
      };

      const readProcArgs2 = (pid: number): DarwinProcArgs2 | undefined => {
        if (!isValidPid(pid)) return undefined;
        const mib = new Int32Array([CTL_KERN, KERN_PROCARGS2, pid]);
        const oldLen = new BigUint64Array([BigInt(argBuf.byteLength)]);
        const first = darwin.sysctl(mib, argBuf, oldLen);
        if (first.rc === 0) {
          return parseDarwinProcArgs2Parts(argBuf.subarray(0, Number(oldLen[0]!)));
        }
        if (first.errno !== enomem) return undefined;
        const larger = new Uint8Array(argBuf.byteLength * 2);
        const retryLen = new BigUint64Array([BigInt(larger.byteLength)]);
        const second = darwin.sysctl(mib, larger, retryLen);
        return second.rc === 0
          ? parseDarwinProcArgs2Parts(larger.subarray(0, Number(retryLen[0]!)))
          : undefined;
      };

      const pidAlive = Effect.fn("ProcessInfo.pidAlive")(function* (
        pid: number,
      ): Effect.fn.Return<boolean> {
        if (!isValidPid(pid)) return false;
        const probe = signalProbe(pid);
        if (probe === "alive") return true;
        if (probe === "dead") return false;
        if (!readBsdInfo(pid)) return false;
        return bsdView.getUint32(PROC_BSDINFO_RUID_OFFSET, true) === currentUid;
      });

      const processInfo = Effect.fn("ProcessInfo.processInfo")(function* (
        pid: number,
      ): Effect.fn.Return<ProcessDetails | undefined> {
        if (!isValidPid(pid)) return undefined;
        if (!readBsdInfo(pid)) return undefined;
        const ppid = bsdView.getUint32(PROC_BSDINFO_PPID_OFFSET, true);
        const pbiName = readCString(
          bsdBuf,
          PROC_BSDINFO_NAME_OFFSET,
          PROC_BSDINFO_NAME_LEN,
        );
        const pbiComm = readCString(
          bsdBuf,
          PROC_BSDINFO_COMM_OFFSET,
          PROC_BSDINFO_COMM_LEN,
        );
        const kernelName = pbiName.length > 0 ? pbiName : pbiComm;
        const name = restoreTruncatedName(
          kernelName,
          kernelName.length >= 15 ? readExecPath(pid) : undefined,
          pathService.basename,
        );
        return { ppid, name };
      });

      const processArgv = Effect.fn("ProcessInfo.processArgv")(function* (
        pid: number,
      ): Effect.fn.Return<ReadonlyArray<string> | undefined> {
        return readProcArgs2(pid)?.argv;
      });

      const listPids: Effect.Effect<ReadonlyArray<number>> = Effect.sync(() => {
        const estimate = darwin.procListAllPids(null);
        if (estimate <= 0) return [];
        let cap = estimate + 256;
        for (let attempt = 0; attempt < 3; attempt++) {
          const buffer = new Int32Array(cap);
          const count = darwin.procListAllPids(buffer);
          if (count <= 0) return [];
          if (count < cap || attempt === 2) {
            const pids: Array<number> = [];
            for (let i = 0; i < count; i++) {
              const pid = buffer[i]!;
              if (pid > 0) pids.push(pid);
            }
            return pids;
          }
          cap *= 2;
        }
        return [];
      });

      const processEnv = Effect.fn("ProcessInfo.processEnv")(function* (
        pid: number,
      ): Effect.fn.Return<Readonly<Record<string, string>> | undefined> {
        return readProcArgs2(pid)?.env;
      });

      const processCwd = Effect.fn("ProcessInfo.processCwd")(function* (
        pid: number,
      ): Effect.fn.Return<string | undefined> {
        if (!isValidPid(pid)) return undefined;
        const bytes = darwin.procPidInfo(pid, PROC_PIDVNODEPATHINFO, 0n, vnodeBuf);
        if (bytes !== PROC_VNODEPATHINFO_SIZE) return undefined;
        const cwd = readCString(
          vnodeBuf,
          PROC_VNODEPATHINFO_CDIR_PATH_OFFSET,
          MAXPATHLEN,
        );
        return cwd.length > 0 ? cwd : undefined;
      });

      return ProcessInfo.of({
        pidAlive,
        processInfo,
        ancestry: makeAncestry(processInfo),
        processArgv,
        listPids,
        processEnv,
        processCwd,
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
        const exePath =
          parsed.name.length >= 15
            ? yield* fsService.readLink(`/proc/${pid}/exe`).pipe(Effect.option)
            : ({ _tag: "None" } as const);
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

      const listPids: Effect.Effect<ReadonlyArray<number>> = fsService
        .readDirectory("/proc")
        .pipe(
          Effect.orElseSucceed(() => [] as ReadonlyArray<string>),
          Effect.map((entries) => {
            const pids: Array<number> = [];
            for (const entry of entries) {
              if (!/^\d+$/.test(entry)) continue;
              const pid = Number.parseInt(entry, 10);
              if (isValidPid(pid)) pids.push(pid);
            }
            return pids;
          }),
        );

      const processEnv = Effect.fn("ProcessInfo.processEnv")(function* (
        pid: number,
      ): Effect.fn.Return<Readonly<Record<string, string>> | undefined> {
        if (!isValidPid(pid)) return undefined;
        const bytes = yield* fsService
          .readFile(`/proc/${pid}/environ`)
          .pipe(Effect.option);
        if (bytes._tag === "None") return undefined;
        return parseLinuxEnviron(bytes.value);
      });

      const processCwd = Effect.fn("ProcessInfo.processCwd")(function* (
        pid: number,
      ): Effect.fn.Return<string | undefined> {
        if (!isValidPid(pid)) return undefined;
        const cwd = yield* fsService.readLink(`/proc/${pid}/cwd`).pipe(Effect.option);
        return cwd._tag === "Some" && cwd.value.length > 0 ? cwd.value : undefined;
      });

      return ProcessInfo.of({
        pidAlive,
        processInfo,
        ancestry: makeAncestry(processInfo),
        processArgv,
        listPids,
        processEnv,
        processCwd,
      });
    }),
  );

  static readonly layer: Layer.Layer<
    ProcessInfo,
    never,
    FileSystem.FileSystem | Path.Path
  > = Layer.unwrap(
    Effect.sync(() =>
      process.platform === "darwin"
        ? ProcessInfo.layerDarwinNoDeps.pipe(Layer.provide(Posix.layer))
        : ProcessInfo.layerLinuxNoDeps,
    ),
  );
}

/** Every inspectable process on the host, with its parent PID, name, and argv. */
export const listProcesses: Effect.Effect<
  ReadonlyArray<ProcessEntry>,
  never,
  ProcessInfo
> = Effect.gen(function* () {
  const proc = yield* ProcessInfo;
  const pids = yield* proc.listPids;
  const entries: Array<ProcessEntry> = [];
  for (const pid of pids) {
    const info = yield* proc.processInfo(pid);
    if (info === undefined) continue;
    const argv = yield* proc.processArgv(pid);
    entries.push({ pid, ppid: info.ppid, name: info.name, argv: argv ?? [] });
  }
  return entries;
});
