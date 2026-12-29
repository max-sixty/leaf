import type rows from "./measurements.json";

export function summarize(measurements: typeof rows): Record<string, unknown> {
  return { total_s: measurements.reduce((sum, row) => sum + row.seconds, 0) };
}
