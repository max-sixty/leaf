/* The papers, each as it would be on paper: what is on the sheet is what is sent, and
 * what is only for the two of them stands beside it. */
import { itemMarks } from "/runtime/effect-widget.js";
import { ThreadCards } from "/runtime/threads.js";
import { PLATES, capital, count, list, longDay, shortDay, tableName } from "./plan.js";
import {
  askLetter,
  changedLines,
  doorPlan,
  kitchen,
  kitchenLetter,
  needs,
  guessing,
} from "./papers.js";
import { placeOf } from "./reading.js";
import { press } from "./side.js";

const columns = ["lamb", "trout", "squash", "child"];
const print = (h, Msg) =>
  press(h, "link").key("print").on("click", Msg.Printed()).children("Print here");

export function paper(h, Msg, context) {
  const { model } = context;
  const sheet = {
    kitchen: kitchenSheet,
    cards: cardsSheet,
    door: doorSheet,
    letters: lettersSheet,
  }[model.view];
  return h.div
    .key(model.view)
    .class(`paper ${model.view}`)
    .children(sheet(h, Msg, context));
}

// What was handed over, and what has changed in it since.
function handed(h, Msg, { id, text, reading, did, sendWords, copied, datum = null }) {
  const sent = reading.sent[id];
  const changed = sent ? changedLines(sent.text, text) : [];
  return h.div
    .key("does")
    .class("handing")
    .children(
      sent
        ? h.div
            .key("sent")
            .class("sent")
            .children(
              h.p.children(
                h.b.children(
                  `${sendWords.done} ${shortDay(sent.on ?? reading.value.read)}.`,
                ),
                changed.length
                  ? ` ${capital(count(changed.length, "line"))} ${changed.length > 1 ? "have" : "has"} changed since:`
                  : " Nothing has changed since.",
              ),
              changed.length
                ? h.ul.children(
                    changed
                      .slice(0, 8)
                      .map((line, k) => h.li.key(String(k)).children(line)),
                  )
                : null,
              h.details
                .key("as")
                .attr("data-lf-open-key", `sent-${id}`)
                .children(h.summary.children("As it was"), h.pre.children(sent.text)),
            )
        : null,
      h.div
        .key("row")
        .class("does")
        .children(
          !sent || changed.length
            ? press(h, id === "kitchen" ? "plain" : "do")
                .key("send")
                .on("click", Msg.Sent({ paper: id, text, did }))
                .children(sendWords.act)
            : null,
          press(h, id === "kitchen" ? "do" : "link")
            .key("copy")
            .class(`${id === "kitchen" ? "do" : "link"} copy`)
            .on("click", Msg.Copied({ paper: id, text }))
            .children(copied === id ? "Copied" : "Copy"),
          print(h, Msg),
          datum
            ? press(h, "link")
                .key("comment")
                .on("click", Msg.Commented({ item: datum }))
                .children("Comment")
            : null,
          sent
            ? press(h, "link")
                .key("undo")
                .on("click", Msg.TookBack({ verb: "send", unit: id }))
                .children(sendWords.undo)
            : null,
        ),
    );
}

function kitchenSheet(h, Msg, { scene, model }) {
  const { reading } = scene;
  const list_ = kitchen(reading);
  const { wedding } = reading.value;
  const text = kitchenLetter(reading);
  const kinds = list_.total.unknown ? [...columns, "unknown"] : columns;
  // How many are certain, and beside it how many more are only a guess.
  const cell = (value, guess, key) =>
    h.td
      .key(key)
      .class("n")
      .children(
        h.span
          .class("sure")
          .children(value - guess ? String(value - guess) : guess ? "0" : ""),
        h.span
          .class("guess")
          .attr("aria-label", guess ? `and ${guess} guessed` : undefined)
          .children(guess ? `+${guess}?` : ""),
      );
  return [
    h.article
      .key("sheet")
      .class("sheet")
      .attrs(
        itemMarks("table:kitchen", null, {
          identity: "table:kitchen",
          label: "The kitchen’s list",
        }),
      )
      .children(
        h.h2.children(`For ${wedding.kitchen}, in the kitchen`),
        h.p.children(
          `${longDay(wedding.on)}, ${wedding.at}. ${list_.plates} plates for ${reading.guests.length} guests${list_.total.baby ? `; ${list(reading.guests.filter(({ plate }) => plate === "baby").map(({ name }) => name))} brings her own food` : ""}. The squash is vegan and has to stay vegan, no butter.`,
          wedding.kitchenNote ? ` ${wedding.kitchenNote}` : null,
          wedding.highChairs && list_.high > wedding.highChairs
            ? [
                " ",
                h.b
                  .class("grave")
                  .children(
                    `${capital(count(list_.high, "high chair"))} needed (${wedding.at} has ${wedding.highChairs}).`,
                  ),
              ]
            : wedding.highChairs && list_.high
              ? ` ${capital(count(list_.high, "barn high chair"))} (of ${wedding.highChairs})${list_.boosterWho?.length ? `, ${count(list_.boosterWho.length, "own booster")}` : ""}.`
              : null,
        ),
        list_.grave.length
          ? h.section
              .key("grave")
              .class("dangers")
              .children(
                h.h3.children("Dangerous for them"),
                h.ul.children(
                  list_.grave.map((guest) =>
                    h.li
                      .key(guest.id)
                      .children(
                        h.b.children(guest.name),
                        ` ${placeOf(reading, guest.id) ?? "no table yet"}, ${needs(guest)}`,
                        h.q.children(guest.care.says ?? guest.care.quote),
                      ),
                  ),
                ),
              )
          : null,
        h.table.children(
          h.thead.children(
            h.tr.children(
              h.th.children("Table"),
              kinds.map((kind) =>
                h.th
                  .key(kind)
                  .class("n")
                  .children(
                    kind === "child"
                      ? "Child’s"
                      : kind === "unknown"
                        ? "Not yet"
                        : capital(kind),
                  ),
              ),
              h.th.class("n plain").children("Plates"),
              h.th.children("Can’t have, and needs"),
            ),
          ),
          h.tbody.children(
            list_.rows.map(
              ({
                table,
                name,
                own,
                plates,
                guessed,
                high,
                highWho,
                boosterWho,
                wheel,
              }) =>
                h.tr
                  .key(table?.id ?? "none")
                  .class(table ? "" : "loose")
                  .children(
                    h.th
                      .attr("scope", "row")
                      .children(
                        table
                          ? table.long
                            ? "Long table"
                            : String(table.number)
                          : name,
                      ),
                    kinds.map((kind) => cell(plates[kind], guessed[kind], kind)),
                    h.td.class("n sum").children(String(own.length - plates.baby)),
                    h.td.class("cant").children(
                      own
                        .filter((guest) => guest.note || guessing(guest))
                        .map((guest) =>
                          h.p
                            .key(guest.id)
                            .class(guest.care?.grave ? "grave" : "")
                            .children(h.b.children(guest.name), ` ${needs(guest)}`),
                        ),
                      high
                        ? h.p
                            .key("high")
                            .children(
                              `${capital(count(high, "high chair"))}: ${list(highWho.map(({ name: who, age }) => `${who} (${age === 0 ? "8 mo" : age})`))}`,
                            )
                        : null,
                      boosterWho?.length
                        ? h.p
                            .key("booster")
                            .children(
                              `Own booster: ${list(boosterWho.map(({ name: who, age }) => `${who} (${age})`))}`,
                            )
                        : null,
                      wheel
                        ? h.p.key("wheel").children(capital(count(wheel, "wheelchair")))
                        : null,
                      plates.baby
                        ? h.p
                            .key("baby")
                            .children(
                              `${list(own.filter(({ plate }) => plate === "baby").map(({ name: who }) => who))} brings her own food`,
                            )
                        : null,
                    ),
                  ),
            ),
          ),
          h.tfoot.children(
            h.tr.children(
              h.th.attr("scope", "row").children("All"),
              kinds.map((kind) => cell(list_.total[kind], list_.guessed[kind], kind)),
              h.td.class("n sum").children(String(list_.plates)),
              h.td.children(
                wedding.highChairs && list_.high > wedding.highChairs
                  ? `${capital(count(list_.high, "high chair"))} (${wedding.at} has ${wedding.highChairs}), ${count(list_.wheel, "wheelchair")}`
                  : `${capital(count(list_.high, "high chair"))}, ${count(list_.wheel, "wheelchair")}`,
              ),
            ),
          ),
        ),
      ),
    h.div
      .key("beside")
      .class("beside")
      .children(
        list_.held.length
          ? h.div
              .key("held")
              .class("held")
              .children(
                h.h3.children(`Kept off this list`),
                h.ul.children(
                  list_.held.map((rule) =>
                    h.li.key(rule.id).children(
                      `One private note, to tell ${wedding.kitchen} yourselves. `,
                      rule.who?.length
                        ? press(h, "link")
                            .on(
                              "click",
                              Msg.Seen({ guest: rule.who[0], rule: rule.id }),
                            )
                            .children("See it")
                        : null,
                    ),
                  ),
                ),
              )
          : null,
        list_.guesses.filter(({ silent }) => !silent).length
          ? h.div
              .key("still-guessing")
              .class("held")
              .children(
                h.h3.children("Answered, plate still guessed"),
                h.ul.children(
                  list_.guesses
                    .filter(({ silent }) => !silent)
                    .map((guest) =>
                      h.li
                        .key(guest.id)
                        .class("guess-row")
                        .children(
                          press(h, "link")
                            .key("who")
                            .on("click", Msg.Picked({ guest: guest.id }))
                            .children(guest.name),
                          PLATES[guest.plate]
                            ? press(h, "link")
                                .key("confirm")
                                .class("link quiet")
                                .on(
                                  "click",
                                  Msg.Corrected({
                                    guest: guest.id,
                                    change: { plate: guest.plate },
                                    did: `${guest.name} eats ${PLATES[guest.plate]}`,
                                  }),
                                )
                                .children(`${PLATES[guest.plate]} is right`)
                            : null,
                        ),
                    ),
                ),
              )
          : null,
        h.p
          .key("by")
          .children(
            `${wedding.kitchen} needs the final numbers by ${shortDay(wedding.final)}.`,
          ),
        handed(h, Msg, {
          id: "kitchen",
          text,
          reading,
          copied: model.copied,
          did: `Sent ${wedding.kitchen} the kitchen’s list`,
          sendWords: {
            act: "I’ve sent this",
            done: "Sent",
            undo: "Not sent after all",
          },
          item: "table:kitchen",
        }),
        h.div
          .key("cards:table:kitchen")
          .class("thread-cards")
          .children(
            ThreadCards(h, { key: "cards:kitchen", props: { item: "table:kitchen" } }),
          ),
      ),
  ];
}

const askPrinter = {
  act: "Have the agent print these",
  done: "Handed over",
  undo: "Take it back",
};
function cardsSheet(h, Msg, { scene, model }) {
  const { reading, out, where } = scene;
  const people = doorPlan(reading).filter(({ table }) => table);
  const tables = reading.tables.map((table) => ({
    table,
    own: out.idsAt
      .get(table.id)
      .map((chair) => reading.guests.find(({ id }) => where.get(id) === chair))
      .filter(Boolean),
  }));
  const loose = reading.guests.length - people.length;
  const text = tables
    .map(
      ({ table, own }) =>
        `${capital(tableName(table))}: ${own.map(({ name }) => name).join(", ")}`,
    )
    .join("\n");
  return [
    h.div
      .key("sheet")
      .class("deck")
      .children(
        tables.flatMap(({ table, own }) =>
          own.map((guest) =>
            h.div
              .key(guest.id)
              .class("place-card")
              .children(
                h.span.class("who").children(guest.name),
                h.span
                  .class("at")
                  .children(table.long ? "Long table" : `Table ${table.number}`),
              ),
          ),
        ),
      ),
    h.div
      .key("beside")
      .class("beside")
      .children(
        h.p
          .key("n")
          .children(
            `${people.length} cards, in the order they’ll be set out.${loose ? ` ${capital(count(loose, "guest"))} without a chair ${loose > 1 ? "have" : "has"} none yet.` : ""}`,
          ),
        handed(h, Msg, {
          id: "cards",
          text,
          reading,
          copied: model.copied,
          did: `Handed over ${people.length} place cards to print`,
          sendWords: askPrinter,
        }),
      ),
  ];
}

function doorSheet(h, Msg, { scene, model }) {
  const { reading } = scene;
  const all = doorPlan(reading);
  const letters = [
    ...Map.groupBy(all, ({ last }) => last.normalize("NFD").charAt(0).toUpperCase()),
  ];
  const place = ({ table }) =>
    table ? (table.long ? "Long table" : String(table.number)) : "";
  const text = all
    .filter(({ table }) => table)
    .map((one) => `${one.plain}: ${place(one)}`)
    .join("\n");
  return [
    h.article
      .key("sheet")
      .class("sheet door-board")
      .children(
        h.h2.children(reading.value.wedding.of),
        h.div
          .class("columns")
          .children(
            letters.map(([letter, some]) =>
              h.section
                .key(letter)
                .children(
                  h.h3.children(letter),
                  h.ul.children(
                    some.map((one) =>
                      h.li
                        .key(one.id)
                        .children(
                          h.span.children(
                            one.last === one.plain
                              ? one.plain
                              : `${one.last}, ${one.first}`,
                          ),
                          h.b.children(place(one)),
                        ),
                    ),
                  ),
                ),
            ),
          ),
      ),
    h.div
      .key("beside")
      .class("beside")
      .children(
        handed(h, Msg, {
          id: "door",
          text,
          reading,
          copied: model.copied,
          did: "Handed over the plan for the door",
          sendWords: askPrinter,
        }),
      ),
  ];
}

function lettersSheet(h, Msg, { scene, model }) {
  const { reading } = scene;
  const waiting = reading.value.guests.filter(({ silent }) => silent);
  const open = waiting.filter(
    ({ id }) => reading.byId.get(id).silent && !reading.byId.get(id).gone,
  );
  const drafts = reading.value.drafts ?? [];
  return [
    ...open.map((guest) => {
      const id = `letter-${guest.id}`;
      const live = reading.byId.get(guest.id);
      const text = model.letters[guest.id] ?? askLetter(guest, reading.value);
      const sent = reading.sent[id];
      const datum = `guest:${guest.id}`;
      return h.article
        .key(guest.id)
        .class("sheet letter")
        .attrs(
          itemMarks(datum, null, {
            identity: datum,
            label: `The letter to ${guest.name}`,
          }),
        )
        .children(
          h.div.class("letter-head").children(
            h.h2.children(guest.name),
            h.label.class("letter-plate").children(
              h.span.children("Plate"),
              h.select
                .attrs({
                  name: `plate-${guest.id}`,
                  "aria-label": `Plate for ${guest.name}`,
                })
                .value(live.plate ?? "lamb")
                .on("change", ({ value }) =>
                  Msg.Corrected({
                    guest: guest.id,
                    change: { plate: value },
                    did: `${guest.name} eats ${PLATES[value]}`,
                  }),
                )
                .children(
                  ["lamb", "trout", "squash"].map((kind) =>
                    h.option
                      .key(kind)
                      .attrs({
                        value: kind,
                        ...(live.plate === kind && { selected: "" }),
                      })
                      .children(PLATES[kind]),
                  ),
                ),
            ),
          ),
          sent
            ? h.pre.key("sent").children(sent.text)
            : h.textarea
                .key("text")
                .attrs({
                  name: id,
                  "aria-label": `Letter to ${guest.name}`,
                  rows: "11",
                })
                .value(text)
                .on("input", ({ value }) =>
                  Msg.Lettered({ letter: guest.id, text: value }),
                ),
          h.div
            .key("does")
            .class("does")
            .children(
              sent
                ? [
                    h.span
                      .key("done")
                      .class("done")
                      .children(`Sent ${shortDay(sent.on ?? reading.value.read)}`),
                    press(h, "link")
                      .key("undo")
                      .on("click", Msg.TookBack({ verb: "send", unit: id }))
                      .children("Not sent after all"),
                  ]
                : [
                    press(h, "do")
                      .key("send")
                      .on(
                        "click",
                        Msg.Sent({
                          paper: id,
                          text,
                          did: `Sent the letter to ${guest.name}`,
                        }),
                      )
                      .children("I’ve sent this"),
                    press(h, "do")
                      .key("copy")
                      .class("do copy")
                      .on("click", Msg.Copied({ paper: id, text }))
                      .children(model.copied === id ? "Copied" : "Copy"),
                  ],
              press(h, "link")
                .key("yes")
                .on(
                  "click",
                  Msg.Corrected({
                    guest: guest.id,
                    change: { coming: true, plate: live.plate },
                    did: `${guest.name} is coming, eats ${PLATES[live.plate]}`,
                  }),
                )
                .children(`Coming (${PLATES[live.plate]})`),
              press(h, "link")
                .key("no")
                .on(
                  "click",
                  Msg.Corrected({
                    guest: guest.id,
                    change: { coming: false },
                    did: `${guest.name} isn’t coming`,
                  }),
                )
                .children("Isn’t coming"),
              press(h, "link")
                .key("comment")
                .on("click", Msg.Commented({ item: datum }))
                .children("Comment"),
            ),
          h.div
            .key(`cards:${datum}`)
            .class("thread-cards")
            .children(
              ThreadCards(h, {
                key: `cards:letter:${guest.id}`,
                props: { item: datum },
              }),
            ),
        );
    }),
    ...drafts.map((draft) => {
      const id = `draft-${draft.id}`;
      const text = model.letters[id] ?? draft.text;
      const sent = reading.sent[id];
      const datum = `draft:${draft.id}`;
      return h.article
        .key(id)
        .class("sheet letter")
        .attrs(
          itemMarks(datum, null, {
            identity: datum,
            label: draft.to,
          }),
        )
        .children(
          h.div
            .class("letter-head")
            .children(
              h.h2.children(draft.to),
              draft.why ? h.span.class("draft-why").children(draft.why) : null,
            ),
          sent
            ? h.pre.key("sent").children(sent.text)
            : h.textarea
                .key("text")
                .attrs({
                  name: id,
                  "aria-label": `Note to ${draft.to}`,
                  rows: "8",
                })
                .value(text)
                .on("input", ({ value }) => Msg.Lettered({ letter: id, text: value })),
          h.div
            .key("does")
            .class("does")
            .children(
              sent
                ? [
                    h.span
                      .key("done")
                      .class("done")
                      .children(`Sent ${shortDay(sent.on ?? reading.value.read)}`),
                    press(h, "link")
                      .key("undo")
                      .on("click", Msg.TookBack({ verb: "send", unit: id }))
                      .children("Not sent after all"),
                  ]
                : [
                    press(h, "do")
                      .key("send")
                      .on(
                        "click",
                        Msg.Sent({
                          paper: id,
                          text,
                          did: `Sent the note to ${draft.to}`,
                        }),
                      )
                      .children("I’ve sent this"),
                    press(h, "do")
                      .key("copy")
                      .class("do copy")
                      .on("click", Msg.Copied({ paper: id, text }))
                      .children(model.copied === id ? "Copied" : "Copy"),
                  ],
              press(h, "link")
                .key("comment")
                .on("click", Msg.Commented({ item: datum }))
                .children("Comment"),
            ),
          h.div
            .key(`cards:${id}`)
            .class("thread-cards")
            .children(
              ThreadCards(h, {
                key: `cards:draft:${draft.id}`,
                props: { item: datum },
              }),
            ),
        );
    }),
    open.length || drafts.length
      ? null
      : h.p.key("none").class("all").children("Everybody has answered."),
  ];
}
