await page.getByText("Diane V.").first().click(); await page.getByText("Nadia O.").first().click(); await page.waitForTimeout(300);
t.send=await dbl(page.locator(".btn-primary[type=submit]")); await shot(tag+"s3");
await page.getByPlaceholder(/Put Table 1/).click();
const p=answer("The plan is with the venue."); await page.keyboard.type("Keep the sun off Gran",{delay:60}); t.ans=(await p).slice(0,60);
const r=revise(h=>h.replace("<title>","<title>Sent: ")); await page.keyboard.type(", please",{delay:80}); await r; await page.waitForTimeout(900);
t.v=JSON.stringify(await vals()).slice(-260); t.focus=await focus(); t.errors=errors; await shot(tag+"s4");
await page.getByText("Undo move").click(); await page.waitForTimeout(300); t.f=await focus(); await shot(tag+"s5"); t.v2=JSON.stringify(await vals()).slice(0,200);
t.resend=await dbl(page.locator(".btn-primary[type=submit]")); t.k=await kinds(); return t;
