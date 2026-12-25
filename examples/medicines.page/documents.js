/* The papers as they are written: the hospital's sheet, the doctor's list, the ward's
 * note and the pharmacy labels, drawn whole, or as the lines round one medicine. */
import { slashDate } from "./meds.js";

/** `text` with the words two papers differ on marked. */
export function marked(h, text, mark) {
  const at = mark ? text.indexOf(mark) : -1;
  if (at < 0) return [text];
  return [
    text.slice(0, at),
    h.mark.key("mark").children(mark),
    text.slice(at + mark.length),
  ];
}

const us = (iso) => {
  const [y, m, d] = iso.split("-");
  return `${m}/${d}/${y}`;
};

function sheetGroup(h, group, { line, mark } = {}, near = null) {
  const lines = near ? group.lines.filter((l) => near.has(l.id)) : group.lines;
  if (!lines.length) return null;
  const here = lines.some((l) => l.id === line);
  return h.div
    .key(group.name)
    .class("sheet-group")
    .children(
      h.h4.children(...marked(h, group.name, here ? mark : null)),
      h.ul.children(
        lines.map((l) =>
          h.li
            .key(l.id)
            .class(line === undefined || l.id === line ? "line" : "line near")
            .children(...marked(h, l.text, l.id === line ? mark : null)),
        ),
      ),
    );
}

/** The hospital's sheet: the group a medicine stands in, with a line either side. */
export function sheetPart(h, sheet, at) {
  if (at.about)
    return h.div.class("paper sheet").children(
      h.div.class("paper-head").children(h.b.children(sheet.from)),
      aboutRows(
        h,
        sheet.about.filter(([name]) => at.about.includes(name)),
        at.marks,
      ),
    );
  const group = sheet.groups.find((g) => g.lines.some((l) => l.id === at.line));
  let body;
  if (group) {
    const i = group.lines.findIndex((l) => l.id === at.line);
    const near = new Set(group.lines.slice(Math.max(0, i - 1), i + 2).map((l) => l.id));
    body = [sheetGroup(h, group, at, near)];
  } else
    body = sheet.groups.map((g) =>
      h.p
        .key(g.name)
        .class("sheet-names")
        .children(
          h.b.children(g.name),
          " ",
          g.lines.map((l) => l.text.split(/ \d|,/)[0].replace(/\.$/, "")).join(", "),
        ),
    );
  return h.div
    .class("paper sheet")
    .children(h.div.class("paper-head").children(h.b.children(sheet.from)), ...body);
}

const aboutRows = (h, rows, marks = []) =>
  h.dl.children(
    rows.flatMap(([name, words]) => [
      h.dt.key(`t-${name}`).children(name),
      h.dd.key(`d-${name}`).children(
        marked(
          h,
          words,
          marks.find((mark) => words.includes(mark)),
        ),
      ),
    ]),
  );

/** A leaflet's own sentence, with its section. */
export const leafletPart = (h, { section, text, quote }) =>
  h.div
    .class("paper leaflet")
    .children(h.p.children(h.b.children(section), " ", ...marked(h, text, quote)));

export function sheetWhole(h, sheet, line) {
  const page = (n) =>
    h.div
      .class("paper-head")
      .children(
        h.b.children(sheet.from),
        h.span.children(`Discharge summary, page ${n} of 2`),
      );
  return h.div.class("whole-pages").children(
    h.div.key("one").class("paper sheet").children(page(1), aboutRows(h, sheet.about)),
    h.div
      .key("two")
      .class("paper sheet")
      .children(
        page(2),
        sheet.groups.map((g) => sheetGroup(h, g, line ? { line, mark: null } : {})),
      ),
  );
}

const COLUMNS = ["Medication", "Sig", "Last filled"];
function record(h, list, lines, { line, mark } = {}) {
  return h.table.class("record-rows").children(
    h.thead.children(
      h.tr.children(COLUMNS.map((c) => h.th.key(c).attr("scope", "col").children(c))),
    ),
    h.tbody.children(
      lines.map((l) => {
        const cell = (words) => marked(h, words, l.id === line ? mark : null);
        return h.tr
          .key(l.id)
          .class(line === undefined || l.id === line ? "line" : "line near")
          .children(
            h.td.children(...cell(l.drug)),
            h.td.children(...cell(l.sig)),
            h.td.children(...cell(l.last)),
          );
      }),
    ),
  );
}
export function recordPart(h, list, at) {
  const i = list.lines.findIndex((l) => l.id === at.line);
  const from = Math.min(Math.max(0, i - 1), list.lines.length - 3);
  const lines = i < 0 ? list.lines : list.lines.slice(from, from + 3);
  return h.div
    .class("paper record")
    .children(
      h.div.class("paper-head").children(h.b.children(list.from)),
      i < 0
        ? h.p.class("record-names").children(lines.map((l) => l.drug).join("; "))
        : record(h, list, lines, at),
    );
}
export const recordWhole = (h, list, line) =>
  h.div
    .class("paper record")
    .children(
      h.div
        .class("paper-head")
        .children(
          h.b.children(list.from),
          h.span.children(
            `Active medications, ${list.lines.length} items, printed ${us(list.printed)}`,
          ),
        ),
      record(h, list, list.lines, line ? { line } : {}),
    );

export function label(h, box, data, mark) {
  const pharmacy = data.contacts.find(({ id }) => id === box.from);
  const m = (words) => marked(h, words, mark);
  if (!pharmacy)
    return h.div
      .class("paper label shop")
      .children(
        h.p.class("drug").children(box.drug),
        h.p.children("Bought off the shelf"),
      );
  return h.div
    .class(`paper label from-${box.from}`)
    .children(
      h.div
        .class("paper-head")
        .children(h.b.children(pharmacy.full), h.span.children(pharmacy.phone)),
      h.p
        .class("rx")
        .children(h.span.children(`Rx ${box.rx}`), h.span.children("KESSLER, LEON")),
      h.p.class("sig").children(...m(box.sig)),
      h.p.class("drug").children(...m(box.drug)),
      box.generic ? h.p.class("generic").children(...m(box.generic)) : null,
      h.p
        .class("fill")
        .children(
          h.span.children(`QTY ${box.qty}`),
          h.span.children(`REFILLS ${box.refills}`),
          h.span.children("FILLED ", ...m(slashDate(box.filled))),
          h.span.children("USE BY ", ...m(slashDate(box.discard))),
        ),
    );
}

export function wardNote(h, note, reading, mark) {
  const [before, after] = note.text.split("{seen}");
  return h.div
    .class("paper note")
    .children(
      h.p.children(
        ...marked(h, before, mark),
        h.span.class("unsure").children(note.read.as),
        after,
      ),
    );
}
