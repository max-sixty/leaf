"""Which sentences a page's controls leave as they are: stays.py [CODE...], in the worktree the pages were written in.

The script of 22 December (`dev/trial/stays-true/stays.py`), with its serving and its files changed for these pages, no more: it opens each page
afresh for every other value of every control, moves that one alone (or after the pick that brings it onto the page), and reads the page's text with
its folds open and the words in its boxes. Writes .tmp/false/<set>/moves/CODE.json: every setting tried and what it changed, and each sentence with a figure, a date, an
option's name or a verdict in it that no setting changed. No model. It doesn't press the one button that sends a form, edit words, or try two settings at once."""

import json
import re
import sys
from concurrent.futures import ProcessPoolExecutor
from contextlib import contextmanager, nullcontext
from pathlib import Path

import common
from desk import PHONES

from leaf_dev import ROOT
from leaf_dev.browser import WINDOWS, headless_shell, load, tab
from leaf_dev.serving import live_copies

LIKE = 4  # controls of one kind in a row of likes, such as a list of ticks, that are tried
window = lambda request: WINDOWS["phone" if request in PHONES else "desktop"]


@contextmanager
def served(row):
    with live_copies([row], ROOT, plain=False) as [copy]:
        yield copy.address, copy.directory


LIB = r"""
window.__s = (() => {
  const leafs = e => !!e.closest('.lf-chrome, [data-lf-runtime]');
  const drawn = e => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
  const face = e => drawn(e) || [...(e.labels || [])].some(drawn);
  const tidy = t => (t || '').replace(/\s+/g, ' ').trim();
  const label = e => tidy(e.getAttribute('aria-label') || e.labels?.[0]?.innerText || (e.tagName === 'BUTTON' ? e.innerText : '') || e.name || e.id).slice(0, 60);
  const open = () => document.querySelectorAll('details').forEach(d => { d.open = true; });
  // Every control in the order it stands, whose place finds it again on a fresh copy.
  const all = () => [...document.querySelectorAll('input:not([type=hidden]), select, button, [role=tab], [role=radio], [role=slider]')].filter(e => !leafs(e));
  const sends = e => e.tagName === 'BUTTON' && e.type !== 'button' && !!e.form && !e.closest('lf-playground-preset') && e.type !== 'reset';
  // A form with several buttons that send it asks which: each is an answer.
  const answers = e => sends(e) && [...e.form.elements].filter(sends).length > 1;
  function settings() {
    open();
    const out = [], likes = {};
    all().forEach((e, at) => {
      if (e.disabled || e.readOnly || !face(e) || (sends(e) && !answers(e)) || e.type === 'reset') return;
      const kind = e.tagName === 'SELECT' ? 'select' : e.tagName === 'INPUT' ? e.type : answers(e) ? 'answer' : 'button';
      const add = (to, says) => out.push({at, kind, label: label(e), name: e.tagName + label(e).replace(/\d+/g, '0'), to, says: tidy(says).slice(0, 60)});
      const group = e.closest('fieldset, ul, ol, table, section')?.outerHTML.length + kind + (e.className || '');
      if (kind === 'radio') { if (!e.checked) add(true, label(e)); }
      else if (kind === 'answer') add(true, 'pressed');
      else if (kind === 'checkbox') { likes[group] = (likes[group] || 0) + 1; if (likes[group] <= LIKE) add(!e.checked, e.checked ? 'off' : 'on'); }
      else if (kind === 'button') {
        if (/copy|print|download|reset|undo|remove|delete|clear/i.test(label(e)) || e.getAttribute('aria-selected') === 'true' || e.getAttribute('aria-pressed') === 'true') return;
        likes[group] = (likes[group] || 0) + 1; if (likes[group] <= 2 * LIKE) add(true, 'pressed'); }
      else if (kind === 'select') [...e.options].forEach(o => { if (!o.selected && !o.disabled) add(o.value, o.text); });
      else if (kind === 'range' || kind === 'number' || (kind === 'text' && /^[£$]?\d+(\.\d+)?$/.test(e.value))) {
        const was = parseFloat(e.value.replace(/[£$]/, '')), step = parseFloat(e.step) || (Number.isInteger(was) ? 1 : 0.1);
        const min = e.min === '' ? -Infinity : +e.min, max = e.max === '' ? Infinity : +e.max;
        const near = v => Math.min(max, Math.max(min, +(Math.round(v / step) * step).toFixed(4)));
        const to = Number.isNaN(was) || was === 0 ? [near(Number.isFinite(max) && max < 1000 ? max : kind === 'range' ? max : 60), near(520)] : [near(was * 1.3 + step), near(was * 0.7 - (was > step ? 0 : -step))];
        [...new Set(to)].filter(v => v !== was).forEach(v => add(String(v), String(v))); }
      else if (kind === 'date') [21, -21].forEach(n => { if (!e.value) return; const d = new Date(e.value + 'T12:00Z'); d.setUTCDate(d.getUTCDate() + n); const v = d.toISOString().slice(0, 10); if ((!e.min || v >= e.min) && (!e.max || v <= e.max)) add(v, v); });
      else if (kind === 'time') ['06:00', '20:00'].forEach(v => { if (v !== e.value) add(v, v); });
      else if (kind === 'datetime-local') [2, -1].forEach(n => { if (!e.value) return; const d = new Date(e.value + 'Z'); d.setUTCDate(d.getUTCDate() + n); const v = d.toISOString().slice(0, 16); add(v, v); });
    });
    return out;
  }
  function move(s) {
    open();
    const e = all()[s.at];
    if (!e) return 'gone';
    if (['radio', 'checkbox', 'button', 'answer'].includes(s.kind)) { e.click(); return 'pressed'; }
    e.focus(); e.value = s.to;
    e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})); e.blur();
    return e.value === s.to ? 'set' : 'took ' + e.value;
  }
  function text() {
    open();
    const said = [...document.body.children].filter(e => !e.matches('.lf-chrome, script, style')).map(e => e.innerText || '');
    document.querySelectorAll('textarea, input[type=text], input:not([type])').forEach(e => { if (!leafs(e) && drawn(e) && e.value.length > 25) said.push(e.value); });
    // A figure drawn in a picture is read by its own words.
    document.querySelectorAll('svg text').forEach(t => { if (drawn(t)) said.push(t.textContent); });
    return said.join('\n');
  }
  const names = () => [...new Set(all().filter(e => face(e)).flatMap(e => e.tagName === 'SELECT' ? [...e.options].map(o => tidy(o.text)) : e.type === 'radio' ? [label(e)] : []))].filter(n => n.length > 3);
  const known = () => all().filter(face).map(e => e.tagName + label(e).replace(/\d+/g, '0'));
  return {settings, move, text, names, known};
})();
""".replace("LIKE", str(LIKE))

NUMBER = r"\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|twice|both|dozen|first|second|third|last|every|each|all|none|no)\b"
DAY = r"\b(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b|\b(?:january|february|march|april|june|july|august|september|october|november|december|jan|feb|apr|jun|jul|aug|sept?|oct|nov|dec)\b"
VERDICT = r"\b(?:enough|over|under|spare|short|late|early|earlier|later|too|fits?|cheap(?:er|est)|dear(?:er|est)|sav(?:es?|ing)|covers?|works?|best|safe|tight|leaves?|needs?|still|only|suggest|recommend|won['’]t|can['’]t|doesn['’]t|costs?|more|less|sooner|longer|same)\b"


def sentences(text):
    """The page's lines, and the sentences in each: a table's row stays whole."""
    said = []
    for line in text.replace("\u00a0", " ").split("\n"):
        line = re.sub(r"[ \t]+", " ", line).strip()
        said += [part.strip() for part in re.split(r"(?<=[.!?])\s+(?=[A-Z£$‘“\"'\d])", line) if part.strip()]
    return list(dict.fromkeys(said))


def tells(sentence, names):
    found = [what for what, rx in (("figure", NUMBER), ("date", DAY), ("verdict", VERDICT)) if re.search(rx, sentence, re.I)]
    return found + (["option"] if any(name.lower() in sentence.lower() for name in names) else [])


def read(key, row, folder):
    out = folder / f"{key[2]}.json"
    if out.exists():
        return key, "there"
    with headless_shell() as browser, served(row) as (shared, _):

        def fresh(setting=None):
            # A press that sends a form stays in the page's log, so it has a copy to itself.
            with served(row) if setting and setting['kind'] == 'answer' else nullcontext((shared, None)) as (address, _):
                return at(address, setting)

        def at(address, setting):
            with tab(browser, window(key[0]), motion="reduce") as view:
                view.add_init_script(LIB)
                view.on("dialog", lambda d: d.accept())
                load(view, address)
                view.wait_for_timeout(400)
                if setting is None:
                    return view.evaluate("() => [__s.settings(), __s.names(), __s.text(), __s.known()]")
                if setting.get("after"):
                    view.evaluate("s => __s.move(s)", setting["after"])
                    view.wait_for_timeout(400)
                how = view.evaluate("s => __s.move(s)", setting)
                view.wait_for_timeout(500)
                return how, view.evaluate("() => __s.text()"), view.evaluate("() => __s.settings()")

        settings, names, opening, known = fresh()
        known = set(known)
        first = sentences(opening)
        staying, tried = set(first), []
        for setting in settings:
            try:
                how, text, later = fresh(setting)
            except Exception as error:
                tried.append({**setting, "failed": str(error).splitlines()[0][:200]})
                continue
            if setting["kind"] in ("radio", "checkbox", "select", "button") and "after" not in setting:
                fields = [s for s in later if s["name"] not in known and s["kind"] != "button"]
                known |= {s["name"] for s in fields}
                settings += [{**s, "after": setting} for s in fields]
            now = sentences(text)
            gone, new = [s for s in first if s not in now], [s for s in now if s not in first]
            tried.append({**setting, "how": how, "gone": gone, "new": new})
            # A tab or a page turned hides words without making them untrue: what is gone with nothing new isn't an answer to it.
            if setting["kind"] != "button" or new:
                staying -= set(gone)
    kept = [{"words": s, "tells": tells(s, names)} for s in first if s in staying]
    page = {
        "code": key[2],
        "settings": tried,
        "moved something": sum(bool(t.get("new")) for t in tried),
        "opening": first,
        "never changed": [k for k in kept if k["tells"]],
        "never changed, nothing told": [k["words"] for k in kept if not k["tells"]],
    }
    out.write_text(json.dumps(page, indent=1, ensure_ascii=False) + "\n")
    return key, len(tried), page["moved something"], len(first), len(page["never changed"])


if __name__ == "__main__":
    folder = common.WORK / "moves"
    folder.mkdir(parents=True, exist_ok=True)
    work = [((page.rsplit("-", 1)[0], page[-1], code), common.prepared(side, page)) for code, (side, page) in common.CODES.items() if not sys.argv[1:] or code in sys.argv[1:]]
    with ProcessPoolExecutor(4) as pool:
        for one in [pool.submit(read, key, row, folder) for key, row in work]:
            try:
                print(*one.result(), flush=True)
            except Exception as error:
                print("FAILED", str(error)[:300], flush=True)
