// The estate agent on a phone: reads down the page, then tries settings with a thumb.
await shot(tag+"p0"); t.y=[]; const y=()=>page.evaluate(()=>Math.round(scrollY));
const tap=async(l)=>{const b=await l.boundingBox(); const s=await y(); await page.touchscreen.tap(b.x+Math.min(40,b.width/2),b.y+b.height/2); await page.waitForTimeout(900); const c=await l.boundingBox(); t.y.push([await l.innerText().catch(()=>""),s,await y(),c?Math.round(c.y-b.y):"gone"].join(" | "));};
await page.evaluate(()=>scrollTo({top:700,behavior:"instant"})); await page.waitForTimeout(600); await shot(tag+"p1");
await page.locator("#opening-place").scrollIntoViewIfNeeded(); await tap(page.locator("#opening-place")); await shot(tag+"p2");
await page.locator("#tone-warm").scrollIntoViewIfNeeded(); await page.waitForTimeout(500); await tap(page.locator("#tone-warm")); await shot(tag+"p3");
await page.locator("#road-none").scrollIntoViewIfNeeded(); await page.waitForTimeout(500); await tap(page.locator("#road-none")); await shot(tag+"p4");
const send=page.getByRole("button",{name:"Send this version",exact:true}); await tap(send); await shot(tag+"p5");
await page.locator("#tone-plain").scrollIntoViewIfNeeded(); await page.waitForTimeout(400); await tap(page.locator("#tone-plain")); await tap(send); await shot(tag+"p6"); t.k=await kinds(); t.v=(await sent()).values; return t;
