// The retry page's Jitter: what has focus as the ⓘ beside Equal is pointed at and held for 700 ms.
t.rows=[]; const line=()=>page.evaluate(()=>[...document.querySelectorAll("#jitter-group small, #jitter-group .lf-playground-words")].filter(e=>e.checkVisibility({visibilityProperty:true,opacityProperty:true})&&e.getBoundingClientRect().height>2).map(e=>e.innerText.trim().slice(0,30)).join("+"));
const pic=()=>page.evaluate(()=>[...document.querySelectorAll(".lf-playground-pictures")].some(e=>e.checkVisibility({visibilityProperty:true,opacityProperty:true})));
for(const how of ["nothing focused","option picked first","another ⓘ pressed first","same ⓘ pressed first","slider moved first"]) for (let n=0;n<2;n++){
 await page.evaluate(()=>document.activeElement.blur()); await page.keyboard.press("Escape"); await page.locator("#jitter-group").scrollIntoViewIfNeeded(); await page.mouse.move(700,60);await page.waitForTimeout(700);
 const el=page.locator("#jitter-equal").locator("xpath=following::button[contains(@class,'lf-playground-info')][1]"); t.label??=await el.getAttribute("aria-label");
 if(how.startsWith("option")){await page.locator("#jitter-full").click();}
 if(how.startsWith("slider")){await page.locator("#deadline_s").click();}
 const info=page.getByRole("button",{name:"Preview Equal"}); const other=page.getByRole("button",{name:"Preview Decorrelated"});
 if(how.startsWith("another")){await other.click();await page.waitForTimeout(400);}
 if(how.startsWith("same")){await info.click();await page.waitForTimeout(400);await info.click();await page.waitForTimeout(300);await page.mouse.move(700,60);}
 await page.waitForTimeout(700);
 const b=await info.boundingBox(); await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:3}); await page.waitForTimeout(900); const a=[await line(),await pic()]; if(n===0&&how.startsWith("option"))await shot(tag+"point");
 await page.mouse.down(); await page.waitForTimeout(350); const h=[await line(),await pic()]; if(n===0&&how.startsWith("option"))await shot(tag+"hold"); await page.waitForTimeout(350); await page.mouse.up(); await page.waitForTimeout(600); const z=[await line(),await pic()]; if(n===0&&how.startsWith("option"))await shot(tag+"release");
 t.rows.push([how,"pointing",...a,"held",...h,"after",...z].join("  "));}
return t;
