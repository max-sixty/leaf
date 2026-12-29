interface Row {
  readonly test: string;
  readonly phase: string;
  readonly seconds: number;
  readonly skipped: boolean;
}

export function summarize(rows: ReadonlyArray<Row>): Record<string, unknown> {
  return { total_s: rows.reduce((sum, row) => sum + row.seconds, 0) };
}
