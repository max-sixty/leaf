(() => { const log=[]; window.__tr=log; const add=(k,x)=>{ log.push([Math.round(performance.now()),k,x,(new Error().stack||'').split('\n').filter(l=>!l.includes('__tr')).slice(1,22).map(l=>l.replace(/https?:\/\/[^/]*\/[^/]*\//,'').replace(/\?[^:]*/,'').trim()).join(' < ')]); if(log.length>60)log.shift(); };
for (const [o,n] of [[window,'scrollTo'],[window,'scrollBy'],[Element.prototype,'scrollIntoView'],[Element.prototype,'scrollTo'],[HTMLElement.prototype,'focus']]) { const f=o[n]; o[n]=function(...a){ add(n, (this.id||this.className||this.localName||'win')+' '+JSON.stringify(a).slice(0,90)); return f.apply(this,a); }; }
for (const o of [Element.prototype]) { const d=Object.getOwnPropertyDescriptor(o,'scrollTop'); Object.defineProperty(o,'scrollTop',{...d,set(v){add('scrollTop',(this.id||this.localName)+' '+v); d.set.call(this,v);}}); }
addEventListener('scroll',()=>log.push([Math.round(performance.now()),'at',Math.round(scrollY)]),true);
for (const k of ['pointerdown','click','blur','focus']) addEventListener(k,(e)=>log.push([Math.round(performance.now()),k,e.target?.id||e.target?.className||e.target?.localName||'win']),true);
})();
