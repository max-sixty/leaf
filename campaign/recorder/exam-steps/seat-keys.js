// The wedding couple by keyboard: pick a guest with Space, and where the keyboard is then.
const g=page.getByText("Diane V.").first(); const b=await g.evaluateHandle(e=>e.closest("button,[tabindex],[role=button]")); await b.asElement().focus(); t.before=await focus(); await page.keyboard.press("Space"); await page.waitForTimeout(500); t.after=await focus(); await page.keyboard.press("Tab"); await page.waitForTimeout(200); t.tab=await focus();
const s=page.locator("#plan-note"); return t;
