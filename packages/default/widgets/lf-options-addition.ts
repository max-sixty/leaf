/* The option the author did not list: its draft, the `add` and `choose` bound to that
 * draft generation, and the inline-Markdown markup of each `add` in force.
 *
 * The field is an editor Leaf hosts (`wireInput`) on the draft Leaf keeps for `add`
 * (`draft`), which builds its own nodes around the box, so a Mount builds it inside
 * the cell the group's view draws (`AddField`), and records the add, as the draft's
 * generation, and its pick through `RecordAction` itself: the draft hears how the send
 * went, and gives the words back to the box if the log refuses it or the user takes the
 * option back. */
import { Component, Effect, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import { draft, pageLinks, wireInput } from "/runtime/widget-api.js";
import { RecordAction } from "/runtime/effect-widget.js";
import { offer } from "/runtime/lib/controls.js";
import { renderInlineMarkdown } from "/runtime/lib/markdown.js";

const ANOTHER = "Another option";

type AdditionArgs = {
  readonly digit: string | null;
  readonly picked: readonly string[];
  readonly chose: readonly string[] | null;
  readonly added: readonly string[];
  readonly authoredIds: readonly string[];
  readonly multiple: boolean;
  readonly canChoose: boolean;
  readonly canAdd: boolean;
};

type RecordActionFn = (args: {
  readonly verb: string;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly says?: string;
  readonly attempt?: string;
}) => Effect.Effect<"admitted" | "refused" | "unrecorded">;

class OptionAddition {
  host: HTMLElement;
  args: AdditionArgs;
  record: RecordActionFn;
  draft: ReturnType<typeof draft>;
  input: HTMLElementTagNameMap["leaf-text"];
  digit: HTMLElement;
  sync: ReturnType<typeof wireInput>;
  readonly close: () => void;

  constructor(
    host: HTMLElement,
    form: HTMLFormElement,
    args: AdditionArgs,
    record: RecordActionFn,
  ) {
    this.host = host;
    this.args = args;
    this.record = record;
    this.draft = draft(host.id, "add");
    const input = (this.input = offer("leaf-text"));
    input.name = "option";
    input.setAttribute("aria-label", ANOTHER);
    // Its hint is Leaf's words, as every empty box's is (base/voice.js).
    input.setAttribute("data-lf-voice", "leaf");
    // An option's title is one line, so Return adds it from a phone's keyboard too.
    input.toggleAttribute("one-line", true);
    // The field's digit, which the group's keys fill (`show`).
    const digit = (this.digit = offer("span", "lf-key-badge lf-binding-seat"));
    digit.setAttribute("aria-hidden", "true");
    // Which answer's key it shows, as `withKeys`' `badge` names its own
    // (`data-lf-key-for`, effect-widget.ts).
    digit.dataset.lfKeyFor = "option.write";
    digit.textContent = args.digit ?? "";
    input.value = this.draft.read()?.text ?? "";
    // Wire `input` while detached so `wireInput` places its seat in `box` and leaves
    // `input` out of the tree until `CompositionFrame` adopts it into `.lf-compose-field`,
    // avoiding a connected move per group on load.
    const box = document.createDocumentFragment();
    box.append(digit, input);
    const sync = (this.sync = wireInput(input, {
      hint: "Add another option…",
      sendClass: "lf-option-add",
      sends: "add and select option",
      action: "add",
      allowsMedia: () => "Images can be added to comments, not options",
      busy: () => !this.args.canChoose,
      hasContent: (raw) => Boolean(raw.trim()),
      save: () => this.remember(),
      send: (text) => this.#submit(text),
    }));
    form.append(box);
    sync();
    this.close = this.draft.watch((value) => sync.load(value ?? ""), {
      input,
      box: () => sync.composition().frame,
    });
  }

  show(args: AdditionArgs) {
    const chose =
      args.chose !== null && args.chose.join(" ") !== this.args.chose?.join(" ");
    if (args.digit !== this.args.digit) this.digit.textContent = args.digit ?? "";
    this.args = args;
    if (chose && args.chose !== null) this.remember(args.chose);
    this.sync();
  }

  // The words being written keep the pick they were written beside, so a resend after
  // a reload picks what the user had picked. The user's own pick is remembered as they
  // make it (`chose`); a pick another tab makes arrives as the state's, which the
  // words keep only once they are written again.
  remember(picked: readonly string[] = this.args.picked) {
    const { input } = this;
    if (!input.value && this.draft.read() === null) return;
    this.draft.save(input.value, { value: [...picked] });
  }

  /* The choice the generation recorded, less any option the group no longer holds:
   * an undo since then may have taken back an added option the draft still names, and
   * the door refuses a pick of an option the group lacks. Membership is the authored
   * options and the adds in force of the latest reading, not whatever this tab last
   * painted. */
  #draftChoice(payload: unknown): string[] {
    if (
      !payload ||
      typeof payload !== "object" ||
      !("value" in payload) ||
      !Array.isArray(payload.value) ||
      !payload.value.every((id): id is string => typeof id === "string")
    )
      return [...this.args.picked];
    return payload.value.filter(
      (id) => this.args.added.includes(id) || this.args.authoredIds.includes(id),
    );
  }

  /* The generation of the draft holding the words names the option, so a resend after
   * reload names the same one and the log answers it as the same `add`, which sends
   * that generation: words written since stay in the box. The pick is absolute state
   * and needs no such identity. A refused `add` answers the draft at once: its words go
   * back to the box while the pick behind it is still in the wire, and the door refuses
   * that pick too, since it names no option the group holds. */
  async #submit(text: string) {
    const generation = this.draft.read();
    if (!generation || !this.args.canAdd || !this.args.canChoose) return;
    const { attempt, payload } = generation;
    const option = `${this.host.id}-option-${attempt}`;
    const picked = new Set(this.args.multiple ? this.#draftChoice(payload) : []);
    picked.add(option);
    const add = Effect.runPromise(
      this.record({
        verb: "add",
        detail: { option, text },
        says: `Added “${text}”`,
        attempt,
      }),
    );
    // The add claims its generation in this task, as `runPromise` runs it, and the
    // claim takes the generation out of the draft's reading. One it didn't claim, as
    // during a delivery reload, still stands there, and a pick sent then would name an
    // option the group never gets.
    const sent = this.draft.read()?.attempt !== attempt;
    const pick = sent
      ? Effect.runPromise(
          this.record({
            verb: "choose",
            detail: { value: [...picked] },
            says: `Chose “${text}”`,
          }),
        )
      : null;
    await Promise.all([add, pick]);
  }
}

export const AddField = Mount.make(
  "AddField",
  {
    args: {
      // The key that reaches the field, which its digit shows.
      digit: Schema.NullOr(Schema.String),
      picked: Schema.Array(Schema.String),
      chose: Schema.NullOr(Schema.Array(Schema.String)),
      added: Schema.Array(Schema.String),
      authoredIds: Schema.Array(Schema.String),
      multiple: Schema.Boolean,
      canChoose: Schema.Boolean,
      canAdd: Schema.Boolean,
    },
  },
  (form: HTMLFormElement, args, changes) =>
    Effect.gen(function* () {
      const record = (yield* RecordAction) as RecordActionFn;
      const host = form.closest("lf-options") as HTMLElement;
      const addition = new OptionAddition(host, form, args, record);
      yield* Effect.addFinalizer(() => Effect.sync(() => addition.close()));
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => addition.show(next)),
      );
      return Component.noop;
    }),
);

/** Inline Markdown for one user-added option's words. */
export const addedWordsHtml = (text: string): string =>
  renderInlineMarkdown(text, pageLinks);
