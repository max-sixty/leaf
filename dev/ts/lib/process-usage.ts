/**
 * What a macOS process has used so far, as the kernel counts it for Activity Monitor:
 * processor time, and the energy an Apple chip's cores spent on it.
 */
import { dlopen, FFIType, ptr } from "bun:ffi";

// `proc_pid_rusage`'s `RUSAGE_INFO_V6`, in `sys/resource.h`: fields of 8 bytes each, by
// their place in the struct.
const RUSAGE_INFO_V6 = 6;
const RUSAGE_FIELDS = 64;
const USER_TIME = 2;
const SYSTEM_TIME = 3;
const ENERGY_NJ = 42;
// Apple silicon's clock ticks 24 times in a microsecond.
const TICKS_PER_MS = 24_000;

export interface ProcessUsage {
  readonly cpuMs: number;
  readonly energyMj: number;
}

const openLibrary = () =>
  dlopen("libSystem.B.dylib", {
    proc_pid_rusage: {
      args: [FFIType.i32, FFIType.i32, FFIType.ptr],
      returns: FFIType.i32,
    },
    responsibility_get_pid_responsible_for_pid: {
      args: [FFIType.i32],
      returns: FFIType.i32,
    },
  }).symbols;
let library: ReturnType<typeof openLibrary> | undefined;

/** What `pid` has used, or `undefined` where the process has gone. */
export const processUsage = (pid: number): ProcessUsage | undefined => {
  const fields = new BigUint64Array(RUSAGE_FIELDS);
  library ??= openLibrary();
  if (library.proc_pid_rusage(pid, RUSAGE_INFO_V6, ptr(fields)) !== 0) return undefined;
  return {
    cpuMs: Number(fields[USER_TIME]! + fields[SYSTEM_TIME]!) / TICKS_PER_MS,
    energyMj: Number(fields[ENERGY_NJ]!) / 1e6,
  };
};

/** The app or session macOS holds to account for `pid`, which a service that macOS starts
 *  for a program shares with it, though its parent is another. */
export const accountableProcess = (pid: number): number => {
  library ??= openLibrary();
  return library.responsibility_get_pid_responsible_for_pid(pid);
};
