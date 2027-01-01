// The letter's paragraphs are fields of the playground. Each holds the wording for the
// settings until the user rewrites it; from then on their words stay.
const form = document.getElementById("choices");
const areas = () => [...document.querySelectorAll("#paper textarea")];

const DATES = "from 12 May to 2 June";

function wording({ opening, apology, blame, length, help }) {
  const reason = {
    none: "",
    fact: " Our coach company is no longer able to take us on 12 May.",
    them: " Unfortunately, our coach company has let us down.",
  }[blame];
  let news;
  if (opening === "date") {
    news = `The Year 4 trip to the coast is moving ${DATES}.${reason}`;
  } else if (opening === "why") {
    news = {
      none: `I’m writing to tell you about a change to the Year 4 trip to the coast. It is moving ${DATES}.`,
      fact: `Our coach company is no longer able to take us on 12 May, so the Year 4 trip to the coast is moving to 2 June.`,
      them: `Our coach company has let us down, so the Year 4 trip to the coast is moving ${DATES}.`,
    }[blame];
  } else {
    const start = apology === "none" ? "Unfortunately," : "I’m sorry to say that";
    const the = "the Year 4 trip to the coast has had to move";
    // "Unfortunately" once per paragraph.
    news = `${start} ${the} ${DATES}.${apology === "none" ? reason.replace(" Unfortunately, our", " Our") : reason}`;
  }
  const sorry = {
    none: "",
    brief: opening === "sorry" ? "" : "I’m sorry for the disruption.",
    full:
      (opening === "sorry" ? "" : "I’m really sorry about this. ") +
      "I know many of you will have planned work or childcare around 12 May, and that the children have been counting on that date.",
  }[apology];
  return {
    greeting: "Dear parents and carers,",
    news,
    sorry,
    cost: "The trip will also cost £6 more per child.",
    support: {
      offer: "If the extra £6 is difficult, we can help. Please speak to me or the school office, and it will be kept private.",
      hint: "If you have any concerns about the cost, please get in touch.",
      asked: "",
    }[help],
    next: length === "short" ? "" : "If your child can’t make 2 June, please let me know as soon as you can.",
    thanks: length === "long"
      ? "The trip is still very much going ahead, and we’re looking forward to a day at the coast with the children. Thank you for your patience and understanding."
      : "",
    signoff: "Kind regards,\n[Your name]\nYear 4",
  };
}

const settings = () => {
  const data = new FormData(form);
  return Object.fromEntries(
    ["opening", "apology", "blame", "length", "help"].map((name) => [name, data.get(name)]),
  );
};

// What the settings last put in each field; a field that differs holds the user's words.
const given = new Map();
// Words the user had before taking the standard ones, so they can have them back.
const replaced = new Map();
// The greeting and sign-off don't depend on the settings, so they get no note.
const FIXED = new Set(["greeting", "signoff"]);

function size(area) {
  area.style.height = "auto";
  area.style.height = `${area.scrollHeight + 2}px`;
}

function put(area, words) {
  area.value = words;
  area.dispatchEvent(new Event("input", { bubbles: true }));
}

function note(area, proposed) {
  const holder = area.parentElement;
  let kept = holder.querySelector(".kept");
  // The offer to undo lasts while the paragraph still holds what replaced the words.
  if (replaced.has(area) && area.value !== replaced.get(area).taken) replaced.delete(area);
  const edited = !FIXED.has(area.name) && area.value !== proposed;
  const mine = replaced.get(area)?.mine;
  if (!edited && mine === undefined) return kept?.remove();
  if (!kept) {
    kept = document.createElement("div");
    kept.className = "kept";
    kept.id = `${holder.id}-kept`;
    holder.append(kept);
  }
  const use = document.createElement("button");
  use.type = "button";
  use.className = "action";
  if (!edited) {
    kept.replaceChildren("Replaced your words. ", use);
    use.textContent = "Put mine back";
    use.addEventListener("click", () => {
      replaced.delete(area);
      put(area, mine);
    });
    return;
  }
  kept.replaceChildren(
    proposed ? "Your words are kept. These settings would say:" : "Your words are kept. These settings would leave this out.",
  );
  if (proposed) {
    const quote = document.createElement("q");
    quote.textContent = proposed;
    kept.append(quote);
  }
  use.textContent = proposed ? "Use that instead" : "Remove it";
  use.addEventListener("click", () => {
    replaced.set(area, { mine: area.value, taken: proposed });
    given.set(area, proposed);
    put(area, proposed);
  });
  kept.append(use);
}

function draw() {
  const next = wording(settings());
  let words = 0;
  for (const area of areas()) {
    const proposed = next[area.name];
    if (!given.has(area) || area.value === given.get(area)) area.value = proposed;
    given.set(area, proposed);
    // An empty field the settings leave out is not part of the letter.
    const out = proposed === "" && area.value === "";
    area.parentElement.hidden = out && !replaced.has(area);
    area.hidden = out;
    area.disabled = out;
    if (!out) {
      size(area);
      words += area.value.split(/\s+/).filter(Boolean).length;
    }
    note(area, proposed);
  }
  const blank = areas().some((area) => !area.disabled && area.value.includes("[Your name]"));
  document.getElementById("count").textContent =
    `${words} words${blank ? " · your name is still to fill in" : ""}`;
}

form.addEventListener("input", draw);
// Textareas stand outside the form's element, so their input doesn't bubble to it.
document.getElementById("paper").addEventListener("input", draw);
new ResizeObserver(() => areas().forEach((area) => area.disabled || size(area))).observe(
  document.getElementById("sheet"),
);
draw();
