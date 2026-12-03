/* The passes a publication owes elements run once its writes have been heard by every
   listener, host passes in rendered order before widget passes, before it returns
   (base/batched.js). */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { batched, owe } from "/runtime/base/batched.js";

const { registry } = documentRuntime;

// Elements standing in the body in the order given, each with an atom whose listener
// owes the element `pass(index)`, and the order things happen in.
function owers(count, pass, kind = "host") {
  const elements = Array.from({ length: count }, () => document.createElement("p"));
  document.body.append(...elements);
  const atoms = elements.map(() => Atom.make(0));
  /** @type {string[]} */
  const order = [];
  const stops = atoms.map((atom, index) =>
    registry.subscribe(atom, () => {
      order.push(`heard ${index}`);
      owe(elements[index], kind, () => pass(index, { elements, order }));
    }),
  );
  const stop = () => {
    for (const unsubscribe of stops) unsubscribe();
    for (const element of elements) element.remove();
  };
  return { elements, atoms, order, stop };
}

test("a pass a listener owes runs after every listener of its publication, before it returns", () => {
  const { atoms, order, stop } = owers(2, (index, { order }) =>
    order.push(`pass ${index}`),
  );
  try {
    // Each listener owes a pass, so whichever hears the publication first owes one
    // that waits for the other.
    batched(() => {
      for (const atom of atoms) registry.set(atom, 1);
    });
    order.push("returned");
    assert.deepEqual(order, ["heard 0", "heard 1", "pass 0", "pass 1", "returned"]);
  } finally {
    stop();
  }
});

test("the passes a publication owes run in rendered order, a parent before what it holds", () => {
  const { elements, atoms, order, stop } = owers(2, (index, { order }) =>
    order.push(`pass ${index}`),
  );
  // The second element holds the first, so it is set first, though its atom moves last.
  elements[1].append(elements[0]);
  try {
    batched(() => {
      for (const atom of atoms) registry.set(atom, 1);
    });
    assert.deepEqual(order, ["heard 0", "heard 1", "pass 1", "pass 0"]);
  } finally {
    stop();
  }
});

test("a pass that a pass owes runs once that pass returns, before the publication does", () => {
  const { atoms, order, stop } = owers(1, (_index, { elements, order }) => {
    order.push("pass 0");
    owe(elements[0], "host", () => order.push("owed pass"));
    order.push("pass 0 returns");
  });
  try {
    batched(() => registry.set(atoms[0], 1));
    order.push("returned");
    assert.deepEqual(order, [
      "heard 0",
      "pass 0",
      "pass 0 returns",
      "owed pass",
      "returned",
    ]);
  } finally {
    stop();
  }
});

// A widget's pass waits for every host pass, those that host passes' own writes owe
// included, so it gives what the whole publication moved.
test("a widget's pass runs once no host pass is owed, after the host passes a host pass's writes owe", () => {
  const element = document.createElement("p");
  const later = document.createElement("p");
  document.body.append(element, later);
  const moved = Atom.make(0);
  const cascade = Atom.make(0);
  /** @type {string[]} */
  const order = [];
  const stops = [
    registry.subscribe(moved, () => {
      owe(element, "props", () => order.push("props"));
      owe(element, "host", () => {
        order.push("host");
        registry.set(cascade, 1);
      });
    }),
    registry.subscribe(cascade, () =>
      owe(later, "host", () => order.push("cascaded host")),
    ),
  ];
  try {
    batched(() => registry.set(moved, 1));
    assert.deepEqual(order, ["host", "cascaded host", "props"]);
  } finally {
    for (const stop of stops) stop();
    element.remove();
    later.remove();
  }
});

test("a pass owed outside any publication runs at once", () => {
  const element = document.createElement("p");
  /** @type {string[]} */
  const order = [];
  owe(element, "props", () => order.push("pass"));
  order.push("owed");
  assert.deepEqual(order, ["pass", "owed"]);
});

test("a pass that throws leaves the rest of the publication's passes run, and its error thrown after them", () => {
  const first = document.createElement("p");
  const second = document.createElement("p");
  document.body.append(first, second);
  const moved = Atom.make(0);
  /** @type {string[]} */
  const order = [];
  const stop = registry.subscribe(moved, () => {
    owe(first, "host", () => {
      throw new Error("first pass failed");
    });
    owe(second, "host", () => order.push("second host"));
    owe(first, "props", () => order.push("first props"));
  });
  try {
    assert.throws(() => batched(() => registry.set(moved, 1)), /first pass failed/);
    assert.deepEqual(order, ["second host", "first props"]);
  } finally {
    stop();
    first.remove();
    second.remove();
  }
});

test("a publication whose writes throw throws their error, though a pass it owes throws too", () => {
  const element = document.createElement("p");
  document.body.append(element);
  const moved = Atom.make(0);
  const stop = registry.subscribe(moved, () =>
    owe(element, "host", () => {
      throw new Error("pass failed");
    }),
  );
  try {
    assert.throws(
      () =>
        batched(() => {
          registry.set(moved, 1);
          throw new Error("writes failed");
        }),
      /writes failed/,
    );
  } finally {
    stop();
    element.remove();
  }
});
