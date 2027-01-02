// The retry page: each ⓘ held for 700 ms, and the line under its setting before, during and after.
t.rows=[]; const line=()=>page.evaluate(()=>{const on=[...document.querySelectorAll("#policy-form fieldset > *")].filter(e=>/words/.test(e.className)).map(e=>e.innerText.trim());return on.join(" || ").slice(0,160)});
const small=()=>page.evaluate(()=>[...document.querySelectorAll("#policy-form small, #policy-form .lf-playground-words")].filter(e=>e.checkVisibility({visibilityProperty:true,opacityProperty:true})&&e.getBoundingClientRect().height>2).map(e=>e.innerText.trim().slice(0,38)));
const infos=page.locator(".lf-playground-info");
for(let i=0;i<await infos.count();i++){ const el=infos.nth(i); if(!(await el.isVisible())) continue; await el.scrollIntoViewIfNeeded(); await page.mouse.move(700,60); await page.waitForTimeout(500);
 const name=await el.getAttribute("aria-label"); const b=await el.boundingBox(); const rest=await small(); await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:3}); await page.waitForTimeout(900); const point=await small(); await page.mouse.down(); const held=[]; for(let k=0;k<7;k++){await page.waitForTimeout(100); held.push((await small()).join("+"));} if(i<2) await shot(tag+"held"+i); await page.mouse.up(); await page.waitForTimeout(600); const after=await small();
 t.rows.push({name,rest:rest.join("+"),point:point.join("+"),held:[...new Set(held)],after:after.join("+")}); await page.keyboard.press("Escape"); await page.waitForTimeout(300);}
return t;
