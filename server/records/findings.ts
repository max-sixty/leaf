/**
 * Colocated event-admission findings and refusal errors
 * (`src/leaf/base/findings.py`, `src/leaf/log/event_log.py`).
 *
 * Holds only the ~45 refusal templates admission actually emits, instead of
 * cloning Python's 2,400-line central `findings.py`.
 */
import { Schema } from "effect";
import { RefusedError } from "../platform/refusals";

const GUARANTEES = {
  admits: "each logged event fits its kind and names only what the page holds",
  ownVoice: "each writer's words and decisions come only from that writer",
  asSeen: "an update changes only what its sender saw when making it",
  withdrawn: "what the user withdrew stays withdrawn",
  live: "the log records decisions only from live widgets, never quoted ones",
  activated: "each revision's place in the log is where Leaf activated it",
  edited: "a message shows as edited only when its words changed",
  askedAgain: "each question a reply asks again stands on the user's Questions list",
  decides: "each decision the user makes is recorded and reads back as made",
  names: "each write acts on the item its id names",
  ended: "a task's recorded outcome stays as its first end gave it",
  once: "each undoable event is withdrawn once, and the agent hears of it once",
  readAsWritten: "the user's recorded decisions are read as they were written",
  retried: "a retried write returns the event it first made, never a second",
} as const;

const quotePy = (value: string): string => {
  if (value.includes("'") && !value.includes('"')) {
    return JSON.stringify(value);
  }
  const escaped = value
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "\\'")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
  return `'${escaped}'`;
};

const jsonValue = (value: unknown): string => JSON.stringify(value);

export const elementAt = (tag: string, id = ""): string =>
  id.length > 0 ? `<${tag} id=${id}>` : `<${tag}>`;

const lineAt = (at: string, v: Readonly<Record<string, unknown>>): string =>
  `${at} (line ${String(v["line"])})`;

const invalidRecordPrefix = (v: Readonly<Record<string, unknown>>): string =>
  `<${String(v["tag"])}> ${String(v["kind"])} ${quotePy(String(v["verb"]))} is invalid: `;

const admittedParts = (prefixes: ReadonlyArray<string>): string =>
  prefixes.length > 0
    ? `ids starting with ${prefixes.map(quotePy).join(" or ")}`
    : "no visual parts";

interface FindingTemplate {
  readonly keeps: string;
  readonly say: (at: string, v: Readonly<Record<string, unknown>>) => string;
}

const ADMISSION_TEMPLATES = {
  "attempt-conflict": {
    keeps: GUARANTEES.retried,
    say: (_at, v) =>
      `attempt ${quotePy(String(v["attempt"]))} already belongs to another event`,
  },
  "foreign-layer": {
    keeps: GUARANTEES.readAsWritten,
    say: (_at, v) =>
      `${String(v["page"])} was initialized by a Leaf at page protocol ${String(v["recorded"])},` +
      ` and this Leaf (${String(v["leaf"])}) speaks protocol ${String(v["protocol"])},` +
      ` so it cannot serve the page or write its log. Update the page's Leaf runtime` +
      ` with \`leaf page init ${String(v["page"])}\`.`,
  },
  "newer-layer": {
    keeps: GUARANTEES.readAsWritten,
    say: (_at, v) =>
      `${String(v["page"])} was initialized by a Leaf newer than this one (${String(v["leaf"])},` +
      ` at page protocol ${String(v["protocol"])}), so this Leaf can neither serve nor` +
      " write the page. Use a newer Leaf; in Claude Code, /reload-plugins loads" +
      " the installed copy.",
  },
  "unknown-kind": {
    keeps: GUARANTEES.admits,
    say: (_at, v) => `kind must be one of ${jsonValue(v["kinds"])}`,
  },
  "invalid-event": {
    keeps: GUARANTEES.admits,
    say: (_at, v) => `${String(v["kind"])} event is invalid: ${String(v["error"])}`,
  },
  "unknown-revision": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${String(v["kind"])} revision must be one of ${jsonValue(v["revisions"])}`,
  },
  "activation-owner": {
    keeps: GUARANTEES.activated,
    say: () => "only Leaf's activation of a checked source writes `activation`",
  },
  "unknown-sender": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      v["kind"] === "report"
        ? `unknown report widget ${quotePy(String(v["widget"]))} in revision r${String(v["revision"])}; reports name page widgets only`
        : `unknown action widget ${quotePy(String(v["widget"]))} in revision r${String(v["revision"])} or agent-authored thread markup`,
  },
  "foreign-verb": {
    keeps: GUARANTEES.ownVoice,
    say: (_at, v) =>
      `<${String(v["tag"])}> ${quotePy(String(v["verb"]))} is a verb the ${String(v["writer"])} writes; this ${String(v["kind"])} came from the ${String(v["sender"])}`,
  },
  "undeclared-verb": {
    keeps: GUARANTEES.admits,
    say: (_at, v) => {
      const declared = v["declared"] as ReadonlyArray<string> | undefined;
      const suffix =
        v["kind"] === "report" && declared !== undefined && declared.length > 0
          ? `; it declares ${jsonValue(declared)}`
          : "";
      return `<${String(v["tag"])}> does not declare ${String(v["kind"])} verb ${quotePy(String(v["verb"]))}${suffix}`;
    },
  },
  "invalid-detail": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `<${String(v["tag"])}> ${String(v["kind"])} ${quotePy(String(v["verb"]))} detail is invalid: ${String(v["error"])}`,
  },
  "quoted-widget": {
    keeps: GUARANTEES.live,
    say: (_at, v) =>
      `<${String(v["tag"])}> ${quotePy(String(v["widget"]))} stands inside an exhibit (\`exhibit\`)`,
  },
  "answered-missing": {
    keeps: GUARANTEES.decides,
    say: (_at, v) =>
      `<${String(v["tag"])}> declares \`awaits\`, so each act and undo of it says whether its question is answered; send \`answered\``,
  },
  "answered-unasked": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `<${String(v["tag"])}> declares no \`awaits\`, so its actions say nothing of an answer; send no \`answered\``,
  },
  "foreign-destination": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${invalidRecordPrefix(v)}position record destination ${quotePy(String(v["destination"]))} names no <${String(v["within"])}>`,
  },
  "foreign-unit": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${invalidRecordPrefix(v)}position record unit ${quotePy(String(v["unit"]))} is not owned by action widget ${quotePy(String(v["widget"]))}`,
  },
  "nested-unit": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${invalidRecordPrefix(v)}position record cannot put ${quotePy(String(v["unit"]))} inside itself or its descendant ${quotePy(String(v["destination"]))}`,
  },
  "outside-destination": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${invalidRecordPrefix(v)}position record destination ${quotePy(String(v["destination"]))} is outside action widget ${quotePy(String(v["widget"]))}`,
  },
  "unowned-placement": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${invalidRecordPrefix(v)}position record cannot put <${String(v["unit_tag"])}> ${quotePy(String(v["unit"]))} within <${String(v["within"])}> ${quotePy(String(v["destination"]))}`,
  },
  "member-record-slot": {
    keeps: GUARANTEES.decides,
    say: (at, v) =>
      `${lineAt(at, v)}: scalar verb \`${String(v["value_verb"])}\` and \`${String(v["owner"])}\`'s selection verb \`${String(v["owner_verb"])}\` both write attribute \`${String(v["attr"])}\``,
  },
  "unknown-members": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${invalidRecordPrefix(v)}${(v["strangers"] as ReadonlyArray<string>).join(", ")} name no member of ${quotePy(String(v["widget"]))}`,
  },
  "stale-move": {
    keeps: GUARANTEES.asSeen,
    say: (_at, v) =>
      `${String(v["kind"])} ${quotePy(String(v["verb"]))} on ${quotePy(String(v["widget"]))} was made on r${String(v["revision"])}, and r${String(v["newest"])} authors ${quotePy(String(v["container"]))} differently`,
  },
  "stale-decision": {
    keeps: GUARANTEES.asSeen,
    say: (_at, v) =>
      `${String(v["kind"])} ${quotePy(String(v["verb"]))} on ${quotePy(String(v["widget"]))} was made on r${String(v["revision"])}, and a revision since restated ${(v["restated"] as ReadonlyArray<string>).join(", ")}`,
  },
  "left-out-widget": {
    keeps: GUARANTEES.asSeen,
    say: (_at, v) =>
      `${String(v["kind"])} ${quotePy(String(v["verb"]))} on ${quotePy(String(v["widget"]))} was made on r${String(v["revision"])}, and r${String(v["newest"])} holds no such widget`,
  },
  "datum-unbound-source": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `datum anchor source ${quotePy(String(v["source"]))} is not bound by element ${quotePy(String(v["element"]))}`,
  },
  "datum-unsupplied-source": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `datum anchor source ${quotePy(String(v["source"]))} has never been supplied to this page`,
  },
  "datum-undrawn-source": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `datum anchor names what source ${quotePy(String(v["source"]))} holds now, an error rather than a value #${String(v["element"])} could draw: ${String(v["why"])}`,
  },
  "hold-target": {
    keeps: GUARANTEES.admits,
    say: () =>
      "comment holds must name the widget on the page that its anchor names, with no passage, datum or part",
  },
  "part-with-passage": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `visual part ${quotePy(String(v["part"]))} names a box rather than a passage, so its anchor cannot also carry a quote or a datum`,
  },
  "undeclared-part": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `visual part ${quotePy(String(v["part"]))} is not declared on element ${quotePy(String(v["element"]))}; ${admittedParts(v["prefixes"] as ReadonlyArray<string>)}`,
  },
  "unknown-parent": {
    keeps: GUARANTEES.admits,
    say: (_at, v) => `unknown parent ${quotePy(String(v["parent"]))}`,
  },
  "withdrawn-parent": {
    keeps: GUARANTEES.withdrawn,
    say: (_at, v) => `parent ${quotePy(String(v["parent"]))} has been withdrawn`,
  },
  "unknown-message": {
    keeps: GUARANTEES.admits,
    say: (_at, v) => `unknown message ${quotePy(String(v["message"]))}`,
  },
  "foreign-message": {
    keeps: GUARANTEES.ownVoice,
    say: (_at, v) =>
      `message ${quotePy(String(v["message"]))} is not ${String(v["author"])}-authored`,
  },
  "wordless-message": {
    keeps: GUARANTEES.admits,
    say: (_at, v) => `message ${quotePy(String(v["message"]))} has no words to revise`,
  },
  "withdrawn-message": {
    keeps: GUARANTEES.withdrawn,
    say: (_at, v) => `message ${quotePy(String(v["message"]))} has been withdrawn`,
  },
  "stale-edit": {
    keeps: GUARANTEES.asSeen,
    say: (_at, v) =>
      `edit of ${quotePy(String(v["message"]))} was written over ${quotePy(String(v["base"]))}, and ${quotePy(String(v["latest"]))} has since revised it`,
  },
  "unchanged-edit": {
    keeps: GUARANTEES.edited,
    say: (_at, v) =>
      `edit of ${quotePy(String(v["message"]))} says what the message already says`,
  },
  "missing-thread": {
    keeps: GUARANTEES.admits,
    say: (_at, v) => `unknown thread ${quotePy(String(v["thread"]))}`,
  },
  "summary-endpoints": {
    keeps: GUARANTEES.admits,
    say: () => "summary endpoints must name spoken messages in one thread",
  },
  "summary-order": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `summary's \`from\` ${quotePy(String(v["from"]))} comes after its \`through\` ${quotePy(String(v["through"]))} in thread order`,
  },
  "unknown-content-version": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      `${quotePy(String(v["version"]))} is not a content version of agent message ${quotePy(String(v["message"]))}`,
  },
  "unknown-undo": {
    keeps: GUARANTEES.names,
    say: (_at, v) => `unknown undoes ${quotePy(String(v["undoes"]))}`,
  },
  "foreign-event": {
    keeps: GUARANTEES.ownVoice,
    say: (_at, v) =>
      `${String(v["target"])} ${String(v["undoes"])} is not the user's own event`,
  },
  "withdrawn-event": {
    keeps: GUARANTEES.once,
    say: (_at, v) => `${String(v["undoes"])} has already been withdrawn`,
  },
  unundoable: {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${String(v["target"])} events cannot be withdrawn (the kinds that can are ${(v["undoable"] as ReadonlyArray<string>).join(", ")})`,
  },
  "unknown-parent-task": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      `${quotePy(String(v["parent"]))} is not a task you opened on this page; --parent takes the \`id\` that \`leaf task create\` or \`leaf thread reply --task\` printed`,
  },
  "unowed-start": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      `${quotePy(String(v["item"]))} is not an open task of yours; pass the id a delivered update or \`leaf task create\` gave you. To show work that goes on after you have answered, open a task: \`leaf task create <page> <thread> --title "<the task>" --status running --text "<what you are doing>"\``,
  },
  "update-status": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      v["settle"] !== undefined && v["settle"] !== null
        ? `${quotePy(String(v["item"]))} is a press on a page widget, whose task only \`done\` ends; settle it with \`leaf task status <page> ${String(v["settle"])} done\` or mark it running with \`leaf task status <page> ${String(v["item"])} running --text "<what you are doing>"\``
        : `${quotePy(String(v["item"]))} is a user update, whose task its answer ends; the reply that takes it in settles it, as its \`answer\` under \`activity.answers\` in \`leaf page state <page>\` says where it owes one. Or mark it running with \`leaf task status <page> ${String(v["item"])} running --text "<what you are doing>"\``,
  },
  "unowed-update": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      `${quotePy(String(v["item"]))} is not a press on a page widget you owe an answer (it was already settled, superseded, withdrawn, or needs no answer); check \`leaf page state <page>\` for what is owed now`,
  },
  "unasked-question": {
    keeps: GUARANTEES.askedAgain,
    say: (_at, v) =>
      `no message in this thread asks the question ${quotePy(String(v["question"]))}; --question takes an id from the delivery's \`settled\` or \`leaf page state\`, and without an id it asks a new question`,
  },
  "ended-task": {
    keeps: GUARANTEES.ended,
    say: (_at, v) =>
      `task ${quotePy(String(v["task"]))} has already ended (${String(v["state"])})`,
  },
  "unknown-task": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      `no task ${quotePy(String(v["task"]))} on this page; an update you have answered is settled and needs nothing more, a question ends with its thread or widget, and \`leaf page state <page>\` lists the open tasks`,
  },
  "unknown-gate-target": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      `${quotePy(String(v["target"]))} is not a widget question on this page; pass a widget question id (\`widget:<id>\`) from \`leaf page state\``,
  },
} satisfies Record<string, FindingTemplate>;

export type AdmissionFindingCode = keyof typeof ADMISSION_TEMPLATES;

export interface AdmissionFinding {
  readonly code: AdmissionFindingCode;
  readonly severity: "error";
  readonly at?: string;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly said: string;
  readonly text: string;
}

export const makeFinding = (
  code: AdmissionFindingCode,
  values: Readonly<Record<string, unknown>> = {},
  at = "",
): AdmissionFinding => {
  const template = ADMISSION_TEMPLATES[code];
  const said = template.say(at, values);
  const text = `${said} (refused so that ${template.keeps})`;
  return {
    code,
    severity: "error",
    ...(at.length > 0 ? { at } : {}),
    ...(Object.keys(values).length > 0 ? { values: { ...values } } : {}),
    said,
    text,
  };
};

export const withFindingValues = (
  finding: AdmissionFinding,
  extra: Readonly<Record<string, unknown>>,
): AdmissionFinding =>
  makeFinding(finding.code, { ...(finding.values ?? {}), ...extra }, finding.at ?? "");

export const findingToJson = (
  finding: AdmissionFinding,
): Readonly<Record<string, unknown>> => ({
  code: finding.code,
  severity: finding.severity,
  ...(finding.at !== undefined ? { at: finding.at } : {}),
  ...(finding.values !== undefined ? { values: finding.values } : {}),
  text: finding.text,
});

export class EventRefusedError extends Schema.TaggedError<
  EventRefusedError,
  { readonly brand: unique symbol }
>()("EventRefusedError", {
  finding: Schema.Unknown,
  reason: Schema.String,
  final: Schema.Literal(true),
}) {
  get typedFinding(): AdmissionFinding {
    return this.finding as AdmissionFinding;
  }

  override get message(): string {
    return this.reason;
  }

  toRefusedError(): RefusedError {
    return new RefusedError({
      reason: this.reason,
      findings: [findingToJson(this.typedFinding)],
    });
  }
}

export class AttemptConflictError extends Schema.TaggedError<
  AttemptConflictError,
  { readonly brand: unique symbol }
>()("AttemptConflictError", {
  finding: Schema.Unknown,
  reason: Schema.String,
  final: Schema.Literal(true),
}) {
  get typedFinding(): AdmissionFinding {
    return this.finding as AdmissionFinding;
  }

  override get message(): string {
    return this.reason;
  }

  toRefusedError(): RefusedError {
    return new RefusedError({
      reason: this.reason,
      findings: [findingToJson(this.typedFinding)],
    });
  }
}

export const eventRefused = (
  finding: AdmissionFinding,
  event: Readonly<Record<string, unknown>>,
): EventRefusedError => {
  const stamped = withFindingValues(finding, { kind: event["kind"] });
  return new EventRefusedError({
    finding: stamped,
    reason: stamped.text,
    final: true,
  });
};

export const attemptConflict = (
  attempt: string,
  event: Readonly<Record<string, unknown>>,
): AttemptConflictError => {
  const stamped = withFindingValues(makeFinding("attempt-conflict", { attempt }), {
    kind: event["kind"],
  });
  return new AttemptConflictError({
    finding: stamped,
    reason: stamped.text,
    final: true,
  });
};
