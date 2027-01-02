import { Focus } from "/runtime/leaf.js";

// [group, name, shortcut, other words that find it]
const COMMANDS = [
  ["Create", "New document", "Mod+N", "add page"],
  ["Create", "New folder", "Mod+Shift+N", "add"],
  ["Create", "New from template…", "", "add"],
  ["Create", "Import a file…", "Mod+O", "upload open"],
  ["Create", "Record a voice note", "", "audio microphone"],
  ["This document", "Rename document", "F2", "title"],
  ["This document", "Duplicate document", "Mod+D", "copy"],
  ["This document", "Move to folder…", "Mod+Shift+M", "file"],
  ["This document", "Share document…", "Mod+Shift+S", "send"],
  ["This document", "Copy link", "Mod+Shift+C", "url"],
  ["This document", "Export as PDF", "Mod+E", "download save"],
  ["This document", "Print", "Mod+P", "paper"],
  ["This document", "See version history", "", "restore changes"],
  ["This document", "Lock editing", "", "protect"],
  ["This document", "Move to trash", "Mod+Backspace", "delete remove bin"],
  ["Go to", "Go to home", "Mod+1", "start"],
  ["Go to", "Go to inbox", "Mod+2", "messages notifications"],
  ["Go to", "Go to drafts", "Mod+3", "unfinished"],
  ["Go to", "Go to starred", "Mod+4", "favorites favourites"],
  ["Go to", "Go to shared with me", "Mod+5", "team"],
  ["Go to", "Go to trash", "", "deleted bin"],
  ["View", "Find in document", "Mod+F", "search"],
  ["View", "Hide sidebar", "Mod+\\", "toggle panel"],
  ["View", "Focus mode", "Mod+.", "full screen distraction"],
  ["View", "Zoom in", "Mod++", "bigger larger"],
  ["View", "Switch to dark theme", "", "night appearance"],
  ["Workspace", "Invite someone…", "Mod+Shift+I", "add people teammate"],
  ["Workspace", "Switch workspace…", "", "change team"],
  ["Workspace", "Open settings", "Mod+,", "preferences options"],
  ["Workspace", "Sign out", "", "log out logout"],
].map(([group, name, keys, other]) => ({
  group, name, keys, other: other.split(" "),
  id: "cmd-" + name.toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, ""),
}));

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
function combo(keys) {
  const parts = keys.replace("++", "+plus").split("+").map((k) => (k === "plus" ? "+" : k));
  if (!MAC) return parts.map((k) => (k === "Mod" ? "Ctrl" : k)).join("+");
  const sign = { Mod: "⌘", Shift: "⇧", Backspace: "⌫" };
  // Macs write Shift before Command.
  return parts.sort((a, b) => (b === "Shift") - (a === "Shift")).map((k) => sign[k] ?? k).join("");
}

const $ = (id) => document.getElementById(id);
const byName = (name) => COMMANDS.find((c) => c.name === name);
let used = ["Export as PDF", "Go to inbox", "Invite someone…", "Duplicate document", "Find in document"].map(byName);
let shown = [];
let active = 0;

function settings() {
  const get = (name) => $("menu").getAttribute("data-lf-playground-field-" + name);
  return {
    grouped: get("grouping") !== "flat",
    keys: get("shortcuts") !== "hidden",
    recent: Number(get("recent") ?? 3),
    rows: Number(get("rows") ?? 8),
  };
}

// Lower is better; null is no match. Every typed word must match.
function match(command, words) {
  const name = command.name.toLowerCase();
  const marks = [];
  let score = 0;
  let alias = "";
  for (const word of words) {
    const starts = [...name.matchAll(/[a-z]+/g)].map((m) => m.index).find((i) => name.startsWith(word, i));
    const at = starts ?? name.indexOf(word);
    if (at >= 0) {
      score += at === 0 ? 0 : starts !== undefined ? 1 : 3;
      marks.push([at, at + word.length]);
      continue;
    }
    const other = command.other.find((o) => o.startsWith(word));
    if (!other) return null;
    score += 2;
    alias = other;
  }
  return { command, score, marks, alias };
}

const byGroup = (items) => [...Map.groupBy(items, (i) => i.command.group)].map(([title, rows]) => ({ title, rows }));

function sections(query, { grouped, recent }) {
  const last = used.slice(0, recent);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const rank = (c) => (last.includes(c) ? last.indexOf(c) : last.length);
    const hits = COMMANDS.map((c) => match(c, words)).filter(Boolean)
      .sort((a, b) => a.score - b.score || rank(a.command) - rank(b.command));
    return grouped ? byGroup(hits) : [{ rows: hits }];
  }
  const plain = (c) => ({ command: c, marks: [], alias: "" });
  const rest = COMMANDS.filter((c) => !last.includes(c));
  const top = last.length ? [{ title: "Last used", recent: true, rows: last.map(plain) }] : [];
  if (grouped) return [...top, ...byGroup(rest.map(plain))];
  return [...top, { rows: rest.sort((a, b) => a.name.localeCompare(b.name)).map(plain) }];
}

function el(tag, className, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function row({ command, marks, alias }, keys) {
  const node = el("div", "row");
  node.id = command.id;
  node.setAttribute("role", "option");
  const name = el("span", "name");
  let at = 0;
  for (const [from, to] of marks.sort((a, b) => a[0] - b[0])) {
    if (from < at) continue;
    name.append(command.name.slice(at, from), el("b", "", command.name.slice(from, to)));
    at = to;
  }
  name.append(command.name.slice(at));
  node.append(name);
  if (alias) node.append(el("span", "alias", alias));
  if (keys && command.keys) node.append(el("kbd", "", combo(command.keys)));
  return node;
}

function fill(query, set) {
  const list = $("results");
  const parts = sections(query, set);
  shown = parts.flatMap((s) => s.rows.map((r) => r.command));
  list.replaceChildren(...parts.map((s) => {
    const box = el("div", "");
    if (s.title) { box.setAttribute("role", "group"); box.setAttribute("aria-label", s.title); }
    if (s.title && set.grouped) {
      const head = el("div", "head", s.title);
      head.setAttribute("aria-hidden", "true");
      box.append(head);
    }
    box.append(...s.rows.map((r) => row(r, set.keys)));
    if (s.recent && !set.grouped) box.lastElementChild.classList.add("last-recent");
    return box;
  }));
  if (!shown.length) list.append(el("p", "none", `No command matches “${query.trim()}”`));
}

// The menu is as tall as its first N commands when it opens, and keeps that
// height while you type.
function draw() {
  const set = settings();
  const query = $("query").value;
  const list = $("results");
  fill("", set);
  const last = list.querySelectorAll(".row")[set.rows - 1];
  if (last.offsetHeight) list.style.height = last.offsetTop + last.offsetHeight + 4 + "px";
  if (query.trim()) fill(query, set);
  list.scrollTop = 0;
  $("count").textContent = query.trim() ? `${shown.length} of ${COMMANDS.length}` : `${COMMANDS.length} commands`;
  choose(0);
}

function choose(index, reveal = true) {
  active = index;
  const list = $("results");
  const rows = list.querySelectorAll(".row");
  rows.forEach((r, i) => r.setAttribute("aria-selected", i === index));
  const node = rows[index];
  if (!node) return $("query").removeAttribute("aria-activedescendant");
  $("query").setAttribute("aria-activedescendant", node.id);
  if (!reveal) return;
  if (index === 0) list.scrollTop = 0;
  else if (node.offsetTop < list.scrollTop + 26) list.scrollTop = node.offsetTop - 26;
  else if (node.offsetTop + 36 > list.scrollTop + list.clientHeight) list.scrollTop = node.offsetTop + 36 - list.clientHeight;
}

function open(focus) {
  if ($("palette").hidden) {
    $("palette").hidden = false;
    $("query").value = "";
    $("ran").textContent = "";
  }
  draw();
  if (focus) Focus.to($("query"), "move");
}

function close() {
  const inside = $("palette").contains(document.activeElement);
  $("palette").hidden = true;
  if (inside) Focus.to($("opener"), "move");
}

function run(command) {
  if (!command) return;
  used = [command, ...used.filter((c) => c !== command)];
  close();
  $("ran").textContent = `You ran “${command.name.replace("…", "")}”. Press ${combo("Mod+K")} to open the menu again.`;
}

const { body } = document;
body.addEventListener("keydown", (event) => {
  if ((MAC ? event.metaKey : event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (!$("palette").hidden && document.activeElement === $("query")) close();
    else open(true);
    return;
  }
  if (event.target !== $("query") || event.isComposing) return;
  const n = shown.length;
  if (event.key === "ArrowDown" && n) choose((active + 1) % n);
  else if (event.key === "ArrowUp" && n) choose((active - 1 + n) % n);
  else if (event.key === "Enter") run(shown[active]);
  else if (event.key === "Escape") close();
  else if (!event.key.startsWith("Arrow") || !n || /Left|Right/.test(event.key)) return;
  event.preventDefault();
});
body.addEventListener("input", (event) => {
  if (event.target === $("query")) draw();
});
body.addEventListener("click", (event) => {
  const target = event.target;
  if (!target.closest?.("#app")) return;
  const hit = target.closest("#results .row");
  if (hit) run(COMMANDS.find((c) => c.id === hit.id));
  else if (target.closest("#opener")) open(true);
  else if (!target.closest("#palette") && !$("palette").hidden && getSelection().isCollapsed) close();
});
body.addEventListener("mousemove", (event) => {
  const hit = event.target.closest?.("#results .row");
  if (hit && hit.id !== shown[active]?.id) choose(shown.findIndex((c) => c.id === hit.id), false);
});

let drawn = "";
function follow() {
  const now = JSON.stringify(settings());
  if (now === drawn) return;
  drawn = now;
  open(false); // a changed setting shows its result, so the menu opens for it
}
const observer = new MutationObserver(follow);
document.addEventListener("lf-page-interface", () => {
  observer.observe($("menu"), { attributes: true });
  for (const k of document.querySelectorAll("kbd[data-combo]")) k.textContent = combo(k.dataset.combo);
  drawn = "";
  if (!$("palette").hidden) follow();
  else drawn = JSON.stringify(settings());
});
