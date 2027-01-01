/* The last stretch of an rrweb recording, of a fixed length.

   rrweb records a picture of the whole document and then each change to it. To drop what
   is older than some age, its own way is a new picture every so often (`checkoutEveryNms`),
   which on a large page holds the main thread for a fifth of a second each time, in the
   middle of whatever the user is doing. This takes one picture, and as a change passes
   out of the window, makes that change to the picture. So the picture is always the page
   as it stood when the window began, each change costs its own size once, and nothing
   the user typed or removed before the window is in what `take` gives.

   The picture is rrweb's serialized tree, which its replayer rebuilds. What a tree can't
   say stands beside it and is played first: the sheets each root adopts, rules a script
   put in a sheet, a frame's document, and where the pointer last was. */
import {
  EventType,
  IncrementalSource,
  NodeType,
  type eventWithTime,
  type serializedNodeWithId,
} from "/vendor/rrweb-record.esm.js";

type Full = Extract<eventWithTime, { type: EventType.FullSnapshot }>;
type Meta = Extract<eventWithTime, { type: EventType.Meta }>;
type Change = Extract<eventWithTime, { type: EventType.IncrementalSnapshot }>["data"];
type ChangeOf<S extends IncrementalSource> = Extract<Change, { source: S }>;
type Mutation = ChangeOf<IncrementalSource.Mutation>;
type Added = Mutation["adds"][number];
type Sheet = NonNullable<
  ChangeOf<IncrementalSource.AdoptedStyleSheet>["styles"]
>[number];
type Parent = serializedNodeWithId & { childNodes: serializedNodeWithId[] };
type Seat = { readonly node: serializedNodeWithId; readonly parent: Parent | null };

const holdsNodes = (node: serializedNodeWithId): node is Parent => "childNodes" in node;
const attributesOf = (node: serializedNodeWithId | undefined) =>
  node && "attributes" in node
    ? (node.attributes as Record<string, string | number | boolean | null>)
    : null;

// A style attribute after `changes`, rrweb's record of the properties that changed.
function restyled(was: unknown, changes: object): string {
  const { style } = document.createElement("span");
  if (typeof was === "string") style.cssText = was;
  for (const [name, value] of Object.entries(changes))
    if (value === false) style.removeProperty(name);
    else if (Array.isArray(value)) style.setProperty(name, value[0], value[1]);
    else style.setProperty(name, value);
  return style.cssText;
}

// rrweb says what sheets a root adopts in a task of its own, which on a busy page comes
// several frames after it says the root is there. The root was drawn with them from the
// start, so it is played with them from there: where it was added, or `start` for one in
// the picture whose sheets weren't `told` by then.
function sheetsWithRoots(
  events: readonly eventWithTime[],
  start: number,
  told: ReadonlyMap<number, unknown>,
): eventWithTime[] {
  const added = new Map<number, number>();
  const since = new Set<number>();
  return events.map((event) => {
    if (event.type !== EventType.IncrementalSnapshot) return event;
    const { data, timestamp } = event;
    if (data.source === IncrementalSource.Mutation)
      for (const { node } of data.adds)
        if ("isShadowHost" in node) {
          added.set(node.id, timestamp);
          since.delete(node.id);
        }
    if (data.source !== IncrementalSource.AdoptedStyleSheet || since.has(data.id))
      return event;
    since.add(data.id);
    const from = added.get(data.id) ?? (told.has(data.id) ? timestamp : start);
    return { ...event, timestamp: from };
  });
}

export class RecordingWindow {
  #meta: Meta | null = null;
  #full: Full | null = null;
  #seats = new Map<number, Seat>();
  #sheets = new Map<number, Sheet>();
  #adopted = new Map<number, readonly number[]>();
  // Changes to a sheet, and frames' documents, each with the node it stands in.
  #beside: { readonly id: number | undefined; readonly data: Change }[] = [];
  #pointer: Change | null = null;
  #recent: eventWithTime[] = [];
  readonly #length: number;

  /** A window `length` ms long. */
  constructor(length: number) {
    this.#length = length;
  }

  add(event: eventWithTime) {
    if (event.type === EventType.Meta) this.#meta = event;
    else if (event.type === EventType.FullSnapshot) {
      this.#full = event;
      this.#seat(event.data.node, null);
    } else {
      this.#recent.push(event);
      this.#age(event.timestamp);
    }
  }

  /** The recording of the window that ends at `now`, or null before there is one. */
  take(now: number): eventWithTime[] | null {
    this.#age(now);
    const meta = this.#meta;
    const full = this.#full;
    if (!meta || !full) return null;
    const timestamp = Math.max(full.timestamp, now - this.#length);
    const change = (data: Change): eventWithTime => ({
      type: EventType.IncrementalSnapshot,
      data,
      timestamp,
    });
    // The document tells every sheet, as a root added since can adopt one told before.
    const page = full.data.node.id;
    const adopted = new Map<number, readonly number[]>([[page, []], ...this.#adopted]);
    return [
      { ...meta, timestamp },
      { ...full, timestamp },
      ...this.#beside.map(({ data }) => change(data)),
      ...[...adopted].map(([id, styleIds]) =>
        change({
          source: IncrementalSource.AdoptedStyleSheet,
          id,
          styleIds: [...styleIds],
          ...(id === page && { styles: [...this.#sheets.values()] }),
        }),
      ),
      ...(this.#pointer ? [change(this.#pointer)] : []),
      ...sheetsWithRoots(this.#recent, timestamp, this.#adopted),
      // The window ends now, whenever its last change was.
      { type: EventType.Custom, data: { tag: "end", payload: null }, timestamp: now },
    ];
  }

  #age(now: number) {
    const from = now - this.#length;
    let old = 0;
    for (const event of this.#recent) {
      if (event.timestamp >= from) break;
      if (event.type === EventType.IncrementalSnapshot) this.#make(event.data);
      old++;
    }
    if (old) this.#recent.splice(0, old);
  }

  #seat(node: serializedNodeWithId, parent: Parent | null) {
    this.#seats.set(node.id, { node, parent });
    if (holdsNodes(node)) for (const child of node.childNodes) this.#seat(child, node);
  }

  #unseat(node: serializedNodeWithId) {
    this.#seats.delete(node.id);
    this.#adopted.delete(node.id);
    if (holdsNodes(node)) for (const child of node.childNodes) this.#unseat(child);
  }

  #make(data: Change) {
    const nodeAt = (id: number) => this.#seats.get(id)?.node;
    switch (data.source) {
      case IncrementalSource.Mutation:
        return this.#mutate(data);
      case IncrementalSource.Scroll: {
        if (data.id === this.#full?.data.node.id) {
          this.#full.data.initialOffset = { left: data.x, top: data.y };
          return;
        }
        const attributes = attributesOf(nodeAt(data.id));
        if (attributes)
          Object.assign(attributes, { rr_scrollLeft: data.x, rr_scrollTop: data.y });
        return;
      }
      case IncrementalSource.ViewportResize:
        if (this.#meta)
          Object.assign(this.#meta.data, { width: data.width, height: data.height });
        return;
      case IncrementalSource.Input:
        return this.#input(data);
      case IncrementalSource.MouseMove:
      case IncrementalSource.TouchMove:
      case IncrementalSource.Drag: {
        const last = data.positions.at(-1);
        if (last)
          this.#pointer = {
            source: IncrementalSource.MouseMove,
            positions: [{ ...last, id: this.#full?.data.node.id ?? 0, timeOffset: 0 }],
          };
        return;
      }
      case IncrementalSource.AdoptedStyleSheet:
        for (const sheet of data.styles ?? []) this.#sheets.set(sheet.styleId, sheet);
        this.#adopted.set(data.id, data.styleIds);
        return;
      case IncrementalSource.StyleSheetRule:
      case IncrementalSource.StyleDeclaration:
        this.#beside.push({ id: data.id, data });
    }
  }

  #input({ id, text, isChecked }: ChangeOf<IncrementalSource.Input>) {
    const node = this.#seats.get(id)?.node;
    const attributes = attributesOf(node);
    if (!node || !attributes || !("tagName" in node)) return;
    if (attributes["type"] === "checkbox" || attributes["type"] === "radio") {
      if (isChecked) attributes["checked"] = true;
      else delete attributes["checked"];
      return;
    }
    attributes["value"] = text;
    if (node.tagName !== "select") return;
    const options = (parent: Parent): void => {
      for (const child of parent.childNodes) {
        if (!holdsNodes(child)) continue;
        const own = attributesOf(child);
        if (own && "tagName" in child && child.tagName === "option") {
          if (own["value"] === text) own["selected"] = true;
          else delete own["selected"];
        } else options(child);
      }
    };
    options(node);
  }

  #mutate(data: Mutation) {
    const { removes, adds, texts, attributes } = data;
    for (const { id } of removes) {
      const seat = this.#seats.get(id);
      if (!seat) continue;
      const among = seat.parent?.childNodes;
      among?.splice(among.indexOf(seat.node), 1);
      this.#unseat(seat.node);
    }
    if (removes.length)
      this.#beside = this.#beside.filter(
        ({ id }) => id === undefined || this.#seats.has(id),
      );
    // An addition can name a parent or a next sibling that a later one adds.
    for (let left = adds; left.length;) {
      const waiting = left.filter((added) => !this.#insert(added, data));
      if (waiting.length === left.length) break;
      left = waiting;
    }
    for (const { id, value } of texts) {
      const seat = this.#seats.get(id);
      if (seat?.node.type !== NodeType.Text) continue;
      seat.node.textContent = value ?? "";
      this.#dropCompiled(seat.parent);
    }
    for (const change of attributes) {
      const attributes = attributesOf(this.#seats.get(change.id)?.node);
      if (!attributes) continue;
      for (const [name, value] of Object.entries(change.attributes))
        if (value === null) {
          delete attributes[name];
          if (name === "open") delete attributes["rr_open_mode"];
        } else
          attributes[name] =
            name === "style" && typeof value === "object"
              ? restyled(attributes["style"], value)
              : (value as string);
    }
  }

  #insert({ parentId, nextId, node }: Added, whole: Mutation): boolean {
    const parent = this.#seats.get(parentId)?.node;
    if (!parent || !holdsNodes(parent)) return false;
    // A frame's document is its own tree, which the replayer takes only as a change.
    if (node.type === NodeType.Document) {
      this.#seat(node, null);
      this.#beside = this.#beside.filter(
        ({ id, data }) => id !== parentId || data.source !== IncrementalSource.Mutation,
      );
      this.#beside.push({ id: parentId, data: whole });
      return true;
    }
    const among = parent.childNodes;
    if (nextId === null) among.push(node);
    else {
      const next = this.#seats.get(nextId);
      if (next?.parent !== parent) return false;
      among.splice(among.indexOf(next.node), 0, node);
    }
    this.#seat(node, parent);
    if (node.type === NodeType.Text) this.#dropCompiled(parent);
    return true;
  }

  // A style element's words as rrweb read them from its sheet stand over its text, until
  // the text changes.
  #dropCompiled(parent: Parent | null) {
    const attributes = attributesOf(parent ?? undefined);
    if (attributes) delete attributes["_cssText"];
  }
}
