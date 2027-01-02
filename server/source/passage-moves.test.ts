import { Result } from "effect";
import { describe, expect, it } from "vitest";
import { captureAnchor } from "./anchor-capture";
import { parseSourceDocument } from "./html";
import { passageNow } from "./passage-moves";
import { pagePassages } from "./passages";
import { EMPTY_COMPOSED_REGISTRY } from "./registry";

const source = (body: string) =>
  parseSourceDocument(
    `<!doctype html><html><head><title>T</title></head><body><main id="m">${body}</main></body></html>`,
  );

/** Where a comment on “quote” in `before` stands after it: `own` where it finds its words
 *  itself, the words it is on and those ahead of them, or only its element. */
const follow = (
  before: string,
  after: string,
  quote: string,
  { bare = false, ahead = "" } = {},
) => {
  const wide = Result.getOrThrow(
    captureAnchor(source(before), EMPTY_COMPOSED_REGISTRY, ahead + quote, "m"),
  ).anchor;
  const anchor = {
    element: "m",
    quote,
    ...(bare ? {} : { prefix: `${wide.prefix} ${ahead}`.trim(), suffix: wide.suffix }),
  };
  const [then, now] = [before, after].map((body) => pagePassages(source(body)));
  const place = passageNow(then!, now!, anchor);
  if (place === undefined) return "own";
  return place.quote === undefined ? "element" : [place.quote, place.prefix];
};

type Row = readonly [name: string, budget: string, spent: string, over: string];
const table = (...rows: ReadonlyArray<Row>) =>
  `<table><tr><th>Category</th><th>Budget</th><th>Spent</th><th>Over</th></tr>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`)
    .join("")}</table>`;
const EATING: Row = ["Eating out", "£1,440", "£2,120", "£680 over"];
const CAR: Row = ["Car", "£1,920", "£2,302", "£382 over"];
const KIDS: Row = ["Kids", "£1,080", "£761", "£319 under"];

describe("source/passage-moves", () => {
  it("keeps a comment on its cell as the figures, the order and the rows change", () => {
    const before = table(CAR, EATING, KIDS);
    const eating: Row = ["Eating out", "£1,440", "£2,201", "£761 over"];
    const cell = ["£761 over", expect.stringContaining("£1,440 £2,201")];
    const on = (after: string) => follow(before, after, "680", { ahead: "£" });
    // Another row now holds the old figure, whole or inside a longer one.
    expect(on(table(["Car", "£1,920", "£2,600", "£680 over"], eating, KIDS))).toEqual(
      cell,
    );
    expect(on(table(["Car", "£1,920", "£3,600", "£1,680 over"], eating))).toEqual(cell);
    expect(on(table(eating, KIDS, CAR))).toEqual(cell);
    const boxed = (row: Row): Row => [row[0], row[1], row[2], `<p>${row[3]}</p>`];
    const car: Row = ["Car", "£1,920", "£2,600", "£680 over"];
    expect(
      follow(
        table(...[CAR, EATING].map(boxed)),
        table(...[car, eating].map(boxed)),
        "680",
        {
          ahead: "£",
        },
      ),
    ).toEqual(cell);
    // The row moved with its figure, and nothing else says so.
    expect(on(table(EATING, KIDS, CAR))).toBe("own");
    expect(on(table(["Car", "£1,920", "£2,600", "£680 over"], KIDS))).toBe("element");
  });

  it("doesn't take the one copy left for the one of several a comment never named", () => {
    const before = table(["Eating out", "£1,440", "£2,201", "£761 over"], KIDS);
    const after = table(["Eating out", "£1,440", "£2,208", "£768 over"], KIDS);
    expect(follow(before, after, "761", { bare: true })).toBe("element");
  });

  it("names a cell only where its row and column do", () => {
    const sheet = (...rows: ReadonlyArray<ReadonlyArray<string>>) =>
      `<table><tr><th>Customer</th><th>Sent</th><th>Paid</th></tr>${rows
        .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`)
        .join("")}</table>`;
    // The same words stand beside both amounts, and the rows change places.
    const [bell, ash] = [
      ["Bell", "£90 on time", "yes"],
      ["Ash", "£90 on time", "yes"],
    ];
    expect(
      follow(sheet(bell!, ash!), sheet(ash!, bell!), "£90", { ahead: "Bell " }),
    ).toEqual(["£90", expect.stringContaining("Bell")]);
    // One customer in several rows: a row that stands unchanged is itself, and one that
    // changed could be any of them.
    const invoices = [
      ["Bell", "3 March", "£120"],
      ["Ash", "9 March", "£80"],
      ["Bell", "20 March", "£260"],
    ];
    const reversed = sheet(...invoices.toReversed());
    expect(follow(sheet(...invoices), reversed, "£120")).toBe("own");
    const changed = reversed.replace("£120", "£140");
    expect(follow(sheet(...invoices), changed, "£120")).toBe("element");
    // Two columns under one heading.
    const twice = (spent: string) =>
      sheet(["Car", "£10", spent]).replace("Sent", "Paid");
    expect(follow(twice("£20"), twice("£30"), "£20")).toBe("element");
    // Rows that only their numbers name, as one goes, one comes, and they sort again.
    const numbered = (...rows: ReadonlyArray<ReadonlyArray<string>>) =>
      sheet(...rows.map((row, i) => [`${i + 1}`, ...row]));
    const [lidl, aldi, asda] = [
      ["Lidl", "£74"],
      ["Aldi", "£104"],
      ["Asda", "£104"],
    ] as const;
    for (const after of [
      numbered(aldi, asda),
      numbered(lidl, asda, aldi),
      numbered(["Aldi", "£90"], ["Lidl", "£80"]),
    ])
      expect(follow(numbered(lidl, aldi), after, "£104")).toBe("element");
  });

  it("finds the cell of a comment kept on its row's id", () => {
    const rows = (eating: string, car: string) =>
      `<table><tr><th>Category</th><th>Over</th></tr>` +
      `<tr id="eating"><td>Eating out</td><td>${eating}</td></tr>` +
      `<tr id="car"><td>Car</td><td>${car}</td></tr></table>`;
    const [then, now] = [rows("£680", "£382"), rows("£761 or £1,680", "£680")].map(
      (body) => pagePassages(source(body)),
    );
    expect(passageNow(then!, now!, { element: "eating", quote: "£680" })).toMatchObject(
      {
        element: "eating",
        quote: "£761 or £1,680",
      },
    );
  });

  it("keeps a comment on the description its term names", () => {
    const terms = (eating: string, car: string) =>
      `<dl><dt>Eating out</dt><dd>${eating}</dd><dt>Car</dt><dd>${car}</dd></dl>`;
    expect(follow(terms("£680", "£382"), terms("£761", "£680"), "£680")).toEqual([
      "£761",
      "Eating out",
    ]);
  });

  it("lets words follow their paragraph or sentence only where it stands unchanged", () => {
    const paragraph = (...sentences: ReadonlyArray<string>) =>
      `<p>${sentences.join(" ")}</p>`;
    const [ship, gym, jo] = [
      "We ship on Friday at noon.",
      "The gym is still being paid.",
      "Jo pays the council tax.",
    ];
    const before = paragraph(ship, gym) + paragraph(jo);
    const on = (after: string) => follow(before, after, "on Friday");
    expect(on(paragraph(jo) + paragraph(ship, gym))).toBe("own");
    expect(on(paragraph(gym) + paragraph(jo, ship))).toBe("own");
    expect(on(paragraph(ship.replace("noon", "one"), gym) + paragraph(jo))).toBe(
      "element",
    );
    expect(on(paragraph(jo))).toBe("element");
    // A longer sentence, or a longer number, that holds the old one is another.
    const items = (...says: ReadonlyArray<string>) =>
      `<ul>${says.map((item) => `<li>${item}</li>`).join("")}</ul>`;
    const rent = items("Rent £680", "Office Rent £392");
    expect(follow(rent, items("Rent £761", "Office Rent £680"), "Rent £680")).toBe(
      "element",
    );
    expect(follow(items("£680"), items("£6800"), "£680")).toBe("element");
    // The words that are left are another sentence's.
    const deploy = paragraph("Deploy on Friday.", "Roll back on Friday.");
    expect(
      follow(deploy, deploy.replace("Friday", "Monday"), "Friday", {
        ahead: "Deploy on ",
      }),
    ).toBe("element");
    expect(
      follow(
        paragraph("We ship on Friday.") + paragraph("We repair on Monday."),
        paragraph("Nothing ships.") + paragraph("We repair on Friday."),
        "Friday",
      ),
    ).toBe("element");
  });
});
