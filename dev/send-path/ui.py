"""What a user does on the fuzzed page, through the mouse and keyboard, and what a tab
says of itself."""

SNAP = """async () => {
  // A document whose modules are on a dead connection never gets this one.
  const m = await Promise.race([import('/runtime/check-api.js'), new Promise((_, no) =>
    setTimeout(() => no(new Error('the page has not loaded its modules')), 5000))]);
  const a = m.readApplication();
  const auth = a.authoritative;
  const words = (id) => document.getElementById(id);
  const chrome = document.querySelector('.lf-chrome');
  return {
    phase: a.phase,
    reach: a.reach,
    revision: a.document.revision,
    unresolved: a.unresolved.map((e) => ({
      attempt: e.event.attempt, kind: e.event.kind, state: e.state,
      text: e.event.text ?? e.event.emoji ?? e.event.undoes ?? JSON.stringify(e.event.detail ?? null),
      widget: e.event.widget ?? null, verb: e.event.verb ?? null,
    })),
    events: (auth?.events ?? []).filter((e) => e.attempt).map((e) => ({
      attempt: e.attempt, id: e.id, seq: e.seq, kind: e.kind,
      text: e.text ?? e.emoji ?? e.undoes ?? JSON.stringify(e.detail ?? null),
      widget: e.widget ?? null, verb: e.verb ?? null,
    })),
    seq: auth?.browser.basis.through_seq ?? null,
    waiting: m.draftsWaiting(),
    threads: a.effective.thread.collection.threads.map((t) => [
      t.id, Boolean(t.resolved),
      t.msgs.map((x) => [x.text ?? x.emoji ?? '', Boolean(x.pending)]),
    ]),
    options: [...document.querySelectorAll('lf-option')].map((o) => [
      o.id, o.hasAttribute('selected') || o.getAttribute('aria-checked') === 'true'
        || Boolean(o.querySelector('[aria-checked="true"],[aria-pressed="true"],input:checked')),
    ]),
    board: [...document.querySelectorAll('lf-column')].map((c) => [
      c.id, [...c.querySelectorAll('lf-card')].map((x) => x.id)]),
    note: document.querySelector('#note .lf-draft-body')?.textContent ?? null,
    fields: [...document.querySelectorAll('leaf-text')].map((f) => [f.getAttribute('name'), f.value]),
    says: (chrome?.innerText ?? '').replace(/\\s+/g, ' ').slice(0, 600),
    live: [...document.querySelectorAll('.lf-live')].map((x) => x.textContent).join(' | '),
    title: document.title,
  };
}"""

MOD = "ControlOrMeta"
QUICK = 3000


def snap(page):
    # `evaluate` takes no timeout, and waits forever on a document that never arrives.
    return page.wait_for_function(SNAP, timeout=6_000).json_value()


def write(box, text):
    box.wait_for(state="visible", timeout=QUICK)
    box.focus(timeout=QUICK)
    box.evaluate("box => box.select()")
    if box.page.context.browser.browser_type.name == "firefox" and box.evaluate(
        "box => box.value"
    ):
        box.page.keyboard.press("Delete")
    box.page.keyboard.insert_text(text)


def quiet(page):
    """Put away what stands open, as Escape does."""
    for _ in range(2):
        page.keyboard.press("Escape")


def comment_on(page, passage, words, send=True):
    quiet(page)
    page.locator(passage).scroll_into_view_if_needed(timeout=QUICK)
    page.locator(passage).click(
        click_count=3, position={"x": 30, "y": 8}, timeout=QUICK
    )
    page.keyboard.press("c")
    box = page.locator(".lf-response-control:focus")
    box.wait_for(state="visible", timeout=QUICK)
    page.keyboard.insert_text(words)
    if send:
        page.keyboard.press("Enter")


def page_comment(page, words, send=True):
    quiet(page)
    box = page.locator('.lf-fp-field leaf-text[name="comment"]')
    box.click(timeout=QUICK)
    page.keyboard.insert_text(words)
    if send:
        page.keyboard.press("Enter")


def reply_in_view(page, words, send=True):
    """Reply in the thread view a page comment leaves open."""
    box = page.locator('.lf-fp-field leaf-text[name="reply"]')
    box.click(timeout=QUICK)
    page.keyboard.insert_text(words)
    if send:
        page.keyboard.press("Enter")


def resolve_in_view(page):
    page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").first.click(
        timeout=QUICK
    )


def react(page, passage, index=0):
    quiet(page)
    page.locator(passage).scroll_into_view_if_needed(timeout=QUICK)
    page.locator(passage).click(
        click_count=3, position={"x": 30, "y": 8}, timeout=QUICK
    )
    page.keyboard.press("c")
    page.locator(".lf-response-control:focus").wait_for(state="visible", timeout=QUICK)
    page.keyboard.press("Tab")
    page.locator(".lf-anchored-comment-box .lf-react:visible").nth(index).click(
        timeout=QUICK
    )


def pick(page, option):
    page.locator(f"#{option}").click(timeout=QUICK, position={"x": 20, "y": 12})


def move(page, card, direction):
    page.locator(f"#{card} .lf-grip").focus(timeout=QUICK)
    for key in ("Enter", direction, "Enter"):
        page.keyboard.press(key)
        page.wait_for_timeout(120)


def edit_note(page, words, save=True):
    box = page.locator("#note leaf-text")
    if not box.count():
        page.locator("#note").hover(timeout=QUICK)
        page.locator('#note button[aria-label*="dit"]').first.click(timeout=QUICK)
    write(box, words)
    if save:
        page.keyboard.press(f"{MOD}+Enter")


def undo(page):
    page.keyboard.press(f"{MOD}+z")
