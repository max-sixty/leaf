/**
 * `leaf-dev logs usage` — count what this machine's non-preview pages used:
 * widgets, packages, browser commands, and `leaf` CLI commands.
 *
 * A tab whose browser calls itself headless is a check or a probe driving the page,
 * not a person, and is left out. A widget that registers a command per element, as
 * `lf-options` does per option, shows as one row ending `-*`.
 */
import { Console, Effect, Option, Path } from "effect";
import { Command, Flag } from "effect/cli";
import * as parse5 from "parse5";
import { subcommandLoaders } from "../../../../server/commands/loaders.ts";
import { getOrInsert } from "../../../../server/records/events.ts";
import { walkParse5Elements } from "../../../../server/records/markup-checks.ts";
import {
  type ObservationInstant,
  type ObservationRecord,
  readObservations,
} from "../../../../server/records/observations.ts";
import { readLayerPackagesRaw } from "../../../../server/source/layer.ts";
import { isElementName } from "../../../../server/source/registry.ts";
import { canonicalPath, statIfExists } from "../../../../server/storage/files.ts";
import { stateHomeRoot } from "../../../../server/storage/state-home.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  instantUs,
  readDir,
  readJsonObject,
  readText,
  timeFlag,
} from "../../lib/reply-phases.ts";

const declaredWidgets = Effect.fn("logs.declaredWidgets")(function* () {
  const pathService = yield* Path.Path;
  const packagesDir = pathService.join(REPO_ROOT, "packages");
  const pkgNames = yield* readDir(packagesDir);
  const registries = [
    ["kernel", pathService.join(REPO_ROOT, "browser", "registry.json")] as const,
    ...[...pkgNames]
      .sort()
      .map((n) => [n, pathService.join(packagesDir, n, "registry.json")] as const),
  ];
  const widgets = new Map<string, string>();
  for (const [pkg, filePath] of registries) {
    const parsed = yield* readJsonObject(filePath);
    if (parsed === undefined) continue;
    for (const key of Object.keys(parsed))
      if (isElementName(key)) widgets.set(key, pkg);
  }
  return widgets;
});

const declaredLeafCommands = Effect.promise(() =>
  Promise.all(Object.values(subcommandLoaders).map((load) => load())),
).pipe(
  Effect.map((commands) =>
    commands
      .filter((command) => !command.unlisted)
      .flatMap(({ name, subcommands }) => {
        const children = subcommands
          .flatMap((group) => group.commands)
          .filter((child) => !child.unlisted);
        return children.length > 0 ? children.map((c) => `${name} ${c.name}`) : [name];
      }),
  ),
);

const families = (ids: ReadonlyArray<string>): Map<string, string> => {
  const stems = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const cmd of ids) {
    const dot = cmd.lastIndexOf(".");
    const dash = dot === -1 ? -1 : cmd.indexOf("-", dot + 1);
    if (dash === -1) continue;
    const stem = cmd.slice(0, dash);
    stems.set(cmd, stem);
    counts.set(stem, (counts.get(stem) ?? 0) + 1);
  }
  return new Map(
    ids.map((cmd) => {
      const stem = stems.get(cmd);
      return [
        cmd,
        stem !== undefined && (counts.get(stem) ?? 0) >= 10 ? `${stem}-*` : cmd,
      ] as const;
    }),
  );
};

const firstRun = (rows: ReadonlyArray<ObservationRecord>): string | null =>
  rows.reduce<string | null>(
    (first, { ts }) =>
      first === null || instantUs(ts) < instantUs(first) ? ts : first,
    null,
  );

const knownPages = Effect.fn("logs.knownPages")(function* () {
  const pathService = yield* Path.Path;
  const root = yield* canonicalPath(yield* stateHomeRoot());
  const found = new Set<string>();

  const pagesDir = pathService.join(root, "pages");
  for (const name of yield* readDir(pagesDir)) {
    const candidate = pathService.join(pagesDir, name);
    if ((yield* statIfExists(candidate))?.type === "Directory")
      found.add(yield* canonicalPath(candidate));
  }

  const claimsDir = pathService.join(root, "claims");
  for (const name of yield* readDir(claimsDir)) {
    if (!name.includes("@") || !name.endsWith(".json")) continue;
    const stored = yield* readJsonObject(pathService.join(claimsDir, name));
    if (
      stored !== undefined &&
      typeof stored["format"] === "string" &&
      stored["format"].startsWith("leaf-claim/") &&
      typeof stored["page"] === "string" &&
      (yield* statIfExists(stored["page"]))?.type === "Directory"
    ) {
      found.add(yield* canonicalPath(stored["page"]));
    }
  }
  const pages: Array<string> = [];
  for (const page of [...found].sort()) {
    const entries = yield* readDir(page);
    if (!entries.some((n) => n.startsWith("preview@") && n.endsWith(".json")))
      pages.push(page);
  }
  return pages;
});

const surveyUsage = Effect.fn("logs.surveyUsage")(function* (
  pages: ReadonlyArray<string>,
  since: ObservationInstant | undefined,
) {
  const pathService = yield* Path.Path;
  const [widgets, leafCommandNames] = yield* Effect.all([
    declaredWidgets(),
    declaredLeafCommands,
  ]);

  const held = new Map<string, Set<string>>();
  const uses = new Map<string, number>();
  const selected = new Map<string, number>();
  let layered = 0;
  const ran = new Map<string, Map<string, number>>();
  const ranOn = new Map<string, Set<string>>();
  // By the id that each page's copy of one run shares.
  const cliRows = new Map<unknown, ObservationRecord>();
  const cliPages = new Map<string, Set<string>>();
  const people = new Set<string>();
  const peopleRows: Array<ObservationRecord> = [];

  yield* Effect.forEach(
    pages,
    Effect.fnUntraced(function* (page) {
      const html = yield* readText(pathService.join(page, "index.html"));
      if (html !== undefined) {
        const count = (element: parse5.DefaultTreeAdapterTypes.Element): void => {
          if (widgets.has(element.tagName)) {
            getOrInsert(held, element.tagName, () => new Set()).add(page);
            uses.set(element.tagName, (uses.get(element.tagName) ?? 0) + 1);
          }
          if ("content" in element)
            walkParse5Elements(
              element.content as parse5.DefaultTreeAdapterTypes.DocumentFragment,
              count,
            );
        };
        walkParse5Elements(parse5.parse(html), count);
      }

      const packages = yield* readLayerPackagesRaw(page);
      if (packages !== null) {
        layered++;
        for (const pkg of packages) {
          const name = pathService.basename(pkg);
          selected.set(name, (selected.get(name) ?? 0) + 1);
        }
      }

      const rows = yield* readObservations(page, {
        since,
        types: ["tab_start", "command", "leaf_command"],
      });

      const headless = new Set(
        rows.flatMap((r) =>
          r.type === "tab_start" &&
          typeof r.tab === "string" &&
          typeof r["userAgent"] === "string" &&
          r["userAgent"].includes("Headless")
            ? [r.tab]
            : [],
        ),
      );

      for (const row of rows) {
        if (
          row.type === "leaf_command" &&
          row.source === "cli" &&
          typeof row["command"] === "string"
        ) {
          cliRows.set(row["observation"] ?? row, row);
          getOrInsert(cliPages, row["command"], () => new Set()).add(page);
        } else if (
          row.type === "command" &&
          typeof row.tab === "string" &&
          !headless.has(row.tab) &&
          typeof row["id"] === "string"
        ) {
          const tabs = getOrInsert(ran, row["id"], () => new Map());
          tabs.set(row.tab, (tabs.get(row.tab) ?? 0) + 1);
          getOrInsert(ranOn, row["id"], () => new Set()).add(page);
          people.add(row.tab);
          peopleRows.push(row);
        }
      }
    }),
    { concurrency: 16 },
  );

  const cliRuns = new Map<string, number>();
  for (const row of cliRows.values()) {
    const cmd = row["command"] as string;
    cliRuns.set(cmd, (cliRuns.get(cmd) ?? 0) + 1);
  }

  const family = families([...ran.keys()]);
  const grouped = new Map<string, Map<string, number>>();
  const groupedOn = new Map<string, Set<string>>();
  for (const [cmd, tabs] of ran) {
    const rowId = family.get(cmd) ?? cmd;
    const dstTabs = getOrInsert(grouped, rowId, () => new Map());
    for (const [tab, count] of tabs) dstTabs.set(tab, (dstTabs.get(tab) ?? 0) + count);
    const dstPages = getOrInsert(groupedOn, rowId, () => new Set());
    for (const page of ranOn.get(cmd) ?? []) dstPages.add(page);
  }

  return {
    pages: pages.length,
    pages_with_layer_record: layered,
    tabs: people.size,
    widgets: [...widgets.entries()].map(([tag, pkg]) => ({
      tag,
      package: pkg,
      pages: held.get(tag)?.size ?? 0,
      uses: uses.get(tag) ?? 0,
    })),
    packages: Object.fromEntries(selected),
    commands_from: firstRun(peopleRows),
    commands: [...grouped.entries()].map(([id, tabs]) => ({
      id,
      runs: [...tabs.values()].reduce((a, b) => a + b, 0),
      tabs: tabs.size,
      pages: groupedOn.get(id)?.size ?? 0,
    })),
    leaf_commands_from: firstRun([...cliRows.values()]),
    leaf_commands: [...new Set([...leafCommandNames, ...cliRuns.keys()])]
      .sort()
      .map((command) => ({
        command,
        runs: cliRuns.get(command) ?? 0,
        pages: cliPages.get(command)?.size ?? 0,
      })),
  };
});

const formatTable = (rows: ReadonlyArray<ReadonlyArray<string | number>>): string => {
  const widths = rows[0]!.map((_, col) =>
    Math.max(...rows.map((r) => String(r[col]).length)),
  );
  return rows
    .map((row) =>
      row
        .map((c, i) =>
          typeof c === "number" ? String(c).padStart(widths[i]!) : c.padEnd(widths[i]!),
        )
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
};

export const usageCommand = Command.make(
  "usage",
  {
    since: timeFlag(
      "since",
      "Count observations and `leaf` commands from this timezone-qualified ISO time.",
    ),
    asJson: Flag.Boolean("json").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Print the survey as JSON."),
    ),
  },
  Effect.fn(function* ({ asJson, since }) {
    const result = yield* surveyUsage(
      yield* knownPages(),
      Option.getOrUndefined(since),
    );
    if (asJson) {
      yield* Console.log(JSON.stringify(result, null, 2));
      return;
    }
    yield* Console.log(
      [
        `${result.pages} pages, ${result.tabs} tabs that ran a command`,
        "",
        "Widgets, by pages whose source holds them",
        formatTable([
          ["pages", "uses", "tag", "package"],
          ...[...result.widgets]
            .sort((a, b) => b.pages - a.pages)
            .map((r) => [r.pages, r.uses, r.tag, r.package]),
        ]),
        "",
        `Packages selected, of ${result.pages_with_layer_record} pages with a layer record`,
        formatTable([
          ["pages", "package"],
          ...Object.entries(result.packages)
            .sort((a, b) => b[1] - a[1])
            .map(([n, c]) => [c, n]),
        ]),
        "",
        `Commands people ran, the first at ${result.commands_from ?? "—"}`,
        formatTable([
          ["runs", "tabs", "pages", "id"],
          ...[...result.commands]
            .sort((a, b) => b.runs - a.runs)
            .map((r) => [r.runs, r.tabs, r.pages, r.id]),
        ]),
        "",
        `\`leaf\` commands agents ran against a page, the first at ${result.leaf_commands_from ?? "—"}`,
        formatTable([
          ["runs", "pages", "command"],
          ...[...result.leaf_commands]
            .sort((a, b) => b.runs - a.runs)
            .map((r) => [r.runs, r.pages, r.command]),
        ]),
        "A run that opens no page, such as `leaf package list`, `leaf page init` or a bare `leaf wait`, isn't recorded, so a low count may not mean little use.",
      ].join("\n"),
    );
  }),
).pipe(
  Command.withDescription(
    "Count what this machine's pages used: widgets, packages, commands, `leaf` commands.",
  ),
);
