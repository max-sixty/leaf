/*! Web Awesome 3.15.0 — MIT — licenses: webawesome.LICENSES.txt */
import{A as Mt,B as se,C as ae,D as le,a as U,b as B,e as Ct,f as Rt,h as Lt,i as $t,j as D,k as a,l as tt,m as p,n as et,o as O,p as te,q as mt,r as gt,s as at,t as ee,u as oe,v as q,w as ie,x as re,y as ne}from"./chunk-LKX23FOP.js";/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var ce=class extends Event{constructor(t){super("wa-copy",{bubbles:!0,cancelable:!1,composed:!0}),this.detail=t}};/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var It=null,Ht=null,po=7e3;function pe(t){let e=document.createElement("div");return e.setAttribute("role","log"),e.setAttribute("aria-live",t),e.setAttribute("aria-relevant","additions"),Object.assign(e.style,{position:"absolute",width:"1px",height:"1px",margin:"-1px",padding:"0",border:"0",overflow:"hidden",clip:"rect(0 0 0 0)",clipPath:"inset(50%)",whiteSpace:"nowrap"}),e}function ho(t){return t==="assertive"?(Ht??(Ht=document.body.appendChild(pe("assertive"))),Ht):(It??(It=document.body.appendChild(pe("polite"))),It)}function he(t,e="polite"){if(!t)return;let i=ho(e),o=document.createElement("div");o.textContent=t,i.appendChild(o),setTimeout(()=>o.remove(),po)}/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var ue=U`
  .wa-visually-hidden:not(:focus-within),
  .wa-visually-hidden-force,
  .wa-visually-hidden-hint::part(hint),
  .wa-visually-hidden-label::part(label),
  .wa-visually-hidden-label::part(form-control-label) {
    top: 0px !important;
    left: 0px !important;
    position: absolute !important;
    width: 1px !important;
    height: 1px !important;
    clip: rect(0 0 0 0) !important;
    clip-path: inset(50%) !important;
    border: none !important;
    overflow: hidden !important;
    white-space: nowrap !important;
    padding: 0 !important;
  }
`;/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var de=U`
  :host {
    display: inline-block;
    color: var(--wa-color-neutral-on-quiet);
  }

  .copy-button__trigger {
    display: inline-flex;
    position: relative;
    vertical-align: middle;
  }

  .button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background-color: transparent;
    border: none;
    border-radius: var(--wa-form-control-border-radius);
    color: inherit;
    font-size: inherit;
    height: calc(var(--wa-form-control-height) * 0.8);
    aspect-ratio: 1;
    cursor: pointer;
    transition-property: background-color, color;
    transition-duration: var(--wa-transition-fast);
    transition-timing-function: var(--wa-transition-easing);
  }

  @media (hover: hover) {
    .button:hover:not([disabled]) {
      background-color: var(--wa-color-neutral-fill-quiet);
      color: color-mix(in oklab, currentColor, var(--wa-color-mix-hover));
    }
  }

  .button:focus-visible:not([disabled]) {
    background-color: var(--wa-color-neutral-fill-quiet);
    color: color-mix(in oklab, currentColor, var(--wa-color-mix-hover));
  }

  .button:active:not([disabled]) {
    color: color-mix(in oklab, currentColor, var(--wa-color-mix-active));
  }

  .button:focus-visible {
    outline: var(--wa-focus-ring);
    outline-offset: var(--wa-focus-ring-offset);
  }

  .button[disabled] {
    opacity: 0.5;
    cursor: not-allowed !important;
  }

  slot {
    display: inline-flex;
  }

  /* Icon swap animation */
  .show {
    animation: copy-button-icon-show var(--wa-transition-fast) var(--wa-transition-easing);
  }

  .hide {
    animation: copy-button-icon-show var(--wa-transition-fast) var(--wa-transition-easing) reverse;
  }

  @keyframes copy-button-icon-show {
    from {
      scale: 0.25;
      opacity: 0.25;
    }
    to {
      scale: 1;
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .show,
    .hide {
      animation-duration: 1ms;
    }
  }
`;/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */async function ot(t,e){t.getAnimations(),t.classList.add(e),await new Promise(o=>requestAnimationFrame(()=>o()));let i=[];for(let o of t.getAnimations())o instanceof CSSAnimation&&o.effect?.getComputedTiming().endTime!==1/0&&i.push(o.finished);await Promise.allSettled(i),t.classList.remove(e)}/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var fe="wa-internal-tooltip",Ut="__waCopyButtonAssignedId",E=class extends mt{constructor(){super(...arguments),this.localize=new gt(this),this.isCopying=!1,this.status="rest",this.hasCustomTrigger=!1,this.customTriggerEl=null,this.lightTooltip=null,this.feedbackTimeout=null,this.value="",this.from="",this.disabled=!1,this.copyLabel="",this.successLabel="",this.errorLabel="",this.feedbackDuration=1e3,this.tooltipPlacement="top",this.tooltip="full",this.handleDefaultSlotChange=()=>{let e=(this.defaultSlot?.assignedElements({flatten:!0})??[]).find(i=>i instanceof HTMLElement)??null;e!==this.customTriggerEl&&(this.releaseAssignedId(this.customTriggerEl),this.customTriggerEl=e),this.hasCustomTrigger=e!==null,e&&this.tooltip!=="none"?(e.id||(e.id=Lt("wa-copy-button-trigger-"),e[Ut]=!0),this.ensureLightTooltip()):this.removeLightTooltip()}}get activeTooltip(){return this.lightTooltip??this.shadowTooltip??null}get currentLabel(){return this.status==="success"?this.successLabel||this.localize.term("copied"):this.status==="error"?this.errorLabel||this.localize.term("error"):this.copyLabel||this.localize.term("copy")}firstUpdated(t){super.firstUpdated(t),this.didSSR?this.updateComplete.then(()=>{this.handleDefaultSlotChange()}):this.handleDefaultSlotChange()}disconnectedCallback(){super.disconnectedCallback(),this.removeLightTooltip()}handleStatusChange(){this.customStates.set("success",this.status==="success"),this.customStates.set("error",this.status==="error"),this.syncTooltipText(),(this.status==="success"||this.status==="error")&&he(this.currentLabel,"polite")}handleLabelChange(){this.syncTooltipText()}handleTooltipOptionsChange(){this.lightTooltip&&(this.lightTooltip.placement=this.tooltipPlacement,this.lightTooltip.disabled=this.disabled)}handleTooltipModeChange(t){this.tooltip==="none"?this.removeLightTooltip():t==="none"?this.handleDefaultSlotChange():this.lightTooltip&&this.lightTooltip.setAttribute("trigger",this.tooltip==="copy"?"manual":"hover focus")}releaseAssignedId(t){t&&t[Ut]&&(t.removeAttribute("id"),delete t[Ut])}ensureLightTooltip(){if(!this.customTriggerEl)return;let t=this.tooltip==="copy"?"manual":"hover focus";if(this.lightTooltip)this.lightTooltip.setAttribute("for",this.customTriggerEl.id),this.lightTooltip.setAttribute("trigger",t),this.lightTooltip.placement=this.tooltipPlacement,this.lightTooltip.disabled=this.disabled,this.lightTooltip.textContent=this.currentLabel;else{let e=document.createElement("wa-tooltip");e.setAttribute("slot",fe),e.setAttribute("part","feedback"),e.setAttribute("trigger",t),e.dataset.copyButtonTooltip="",e.setAttribute("for",this.customTriggerEl.id),e.placement=this.tooltipPlacement,e.disabled=this.disabled,e.textContent=this.currentLabel,this.appendChild(e),this.lightTooltip=e}}removeLightTooltip(){this.lightTooltip&&(this.releaseAssignedId(this.customTriggerEl),this.lightTooltip.remove(),this.lightTooltip=null)}syncTooltipText(){this.lightTooltip&&(this.lightTooltip.textContent=this.currentLabel)}async handleCopy(){if(this.disabled||this.isCopying)return;this.isCopying=!0;let t=this.value;if(this.from){let e=this.getRootNode(),i=this.from.includes("."),o=this.from.includes("[")&&this.from.includes("]"),r=this.from,n="";i?[r,n]=this.from.trim().split("."):o&&([r,n]=this.from.trim().replace(/\]$/,"").split("["));let s="getElementById"in e?e.getElementById(r):null;if(s)o?t=s.getAttribute(n)||"":i?t=s[n]||"":t=s.textContent||"";else{this.showStatus("error"),this.dispatchEvent(new $t);return}}if(!t)this.showStatus("error"),this.dispatchEvent(new $t);else try{await navigator.clipboard.writeText(t),this.showStatus("success"),this.dispatchEvent(new ce({value:t}))}catch{this.showStatus("error"),this.dispatchEvent(new $t)}}async showStatus(t){if(this.status=t,this.copyIcon){let o=t==="success"?this.successIcon:this.errorIcon;await ot(this.copyIcon,"hide"),this.copyIcon.hidden=!0,o.hidden=!1,await ot(o,"show")}await this.updateComplete;let e=this.tooltip==="none"?null:this.activeTooltip,i=null;e&&(e.show(),i=new Promise(o=>{e.addEventListener("wa-after-hide",()=>{this.feedbackTimeout!==null&&(clearTimeout(this.feedbackTimeout),this.feedbackTimeout=null),o()},{once:!0})}),this.feedbackTimeout=window.setTimeout(async()=>{this.feedbackTimeout=null,await e.hide()},this.feedbackDuration)),setTimeout(async()=>{if(i&&await i,this.copyIcon){let o=t==="success"?this.successIcon:this.errorIcon;await ot(o,"hide"),o.hidden=!0,this.copyIcon.hidden=!1,await ot(this.copyIcon,"show")}this.status="rest",this.isCopying=!1},this.feedbackDuration)}render(){let e=!this.hasCustomTrigger&&this.tooltip!=="none",i=this.tooltip==="copy"?"manual":"hover focus";return this.didSSR&&!this.hasUpdated&&(e=!1),B`
      <div class="copy-button__trigger" @click=${this.handleCopy}>
        <slot @slotchange=${this.handleDefaultSlotChange}></slot>
        <button
          class="button"
          part="button"
          type="button"
          id="copy-button"
          aria-label=${this.currentLabel}
          ?disabled=${this.disabled}
          ?hidden=${this.hasCustomTrigger}
        >
          <slot part="copy-icon" name="copy-icon">
            <wa-icon library="system" name="copy" variant="regular"></wa-icon>
          </slot>
          <slot part="success-icon" name="success-icon" variant="solid" hidden>
            <wa-icon library="system" name="check"></wa-icon>
          </slot>
          <slot part="error-icon" name="error-icon" variant="solid" hidden>
            <wa-icon library="system" name="xmark"></wa-icon>
          </slot>
        </button>

        ${e?B`
              <wa-tooltip
                part="feedback"
                for="copy-button"
                placement=${this.tooltipPlacement}
                trigger=${i}
                class=${q({"copy-button-tooltip":!0,"copy-button-tooltip-success":this.status==="success","copy-button-tooltip-error":this.status==="error"})}
                ?disabled=${this.disabled}
                >${this.currentLabel}</wa-tooltip
              >
            `:""}
        <slot name="${fe}"></slot>
      </div>
    `}};E.css=[te,ue,de];a([O('slot[name="copy-icon"]')],E.prototype,"copyIcon",2);a([O('slot[name="success-icon"]')],E.prototype,"successIcon",2);a([O('slot[name="error-icon"]')],E.prototype,"errorIcon",2);a([O("slot:not([name])")],E.prototype,"defaultSlot",2);a([O('wa-tooltip[part="feedback"]')],E.prototype,"shadowTooltip",2);a([et()],E.prototype,"isCopying",2);a([et()],E.prototype,"status",2);a([et()],E.prototype,"hasCustomTrigger",2);a([p()],E.prototype,"value",2);a([p()],E.prototype,"from",2);a([p({type:Boolean,reflect:!0})],E.prototype,"disabled",2);a([p({attribute:"copy-label"})],E.prototype,"copyLabel",2);a([p({attribute:"success-label"})],E.prototype,"successLabel",2);a([p({attribute:"error-label"})],E.prototype,"errorLabel",2);a([p({attribute:"feedback-duration",type:Number})],E.prototype,"feedbackDuration",2);a([p({attribute:"tooltip-placement",reflect:!0})],E.prototype,"tooltipPlacement",2);a([p({reflect:!0})],E.prototype,"tooltip",2);a([D("status")],E.prototype,"handleStatusChange",1);a([D(["copyLabel","successLabel","errorLabel"])],E.prototype,"handleLabelChange",1);a([D(["tooltipPlacement","disabled"],{waitUntilFirstUpdate:!0})],E.prototype,"handleTooltipOptionsChange",1);a([D("tooltip",{waitUntilFirstUpdate:!0})],E.prototype,"handleTooltipModeChange",1);E=a([tt("wa-copy-button")],E);/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var me=U`
  :host {
    --max-width: 30ch;

    /** These styles are added so we don't interfere in the DOM. */
    display: inline-block;
    position: absolute;

    /** Defaults for inherited CSS properties */
    color: var(--wa-tooltip-content-color);
    font-size: var(--wa-tooltip-font-size);
    line-height: var(--wa-tooltip-line-height);
    text-align: start;
    white-space: normal;
  }

  .tooltip {
    --arrow-size: var(--wa-tooltip-arrow-size);
    --arrow-color: var(--wa-tooltip-background-color);
  }

  .tooltip::part(popup) {
    z-index: 1000;
  }

  .tooltip[placement^='top']::part(popup) {
    transform-origin: bottom;
  }

  .tooltip[placement^='bottom']::part(popup) {
    transform-origin: top;
  }

  .tooltip[placement^='left']::part(popup) {
    transform-origin: right;
  }

  .tooltip[placement^='right']::part(popup) {
    transform-origin: left;
  }

  .body {
    display: block;
    width: max-content;
    max-width: var(--max-width);
    border-radius: var(--wa-tooltip-border-radius);
    background-color: var(--wa-tooltip-background-color);
    border: var(--wa-tooltip-border-width) var(--wa-tooltip-border-style) var(--wa-tooltip-border-color);
    padding: 0.25em 0.5em;
    user-select: none;
    -webkit-user-select: none;
  }

  .tooltip {
    --popup-border-width: var(--wa-tooltip-border-width);

    /* Inset box-shadow, not a border: Safari seams a clip-path edge that runs along a border. */
    &::part(arrow) {
      box-shadow: inset calc(-1 * var(--wa-tooltip-border-width)) calc(-1 * var(--wa-tooltip-border-width)) 0 0
        var(--wa-tooltip-border-color);
    }
  }
`;/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var ge=class extends Event{constructor(){super("wa-show",{bubbles:!0,cancelable:!0,composed:!0})}};/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var be=class extends Event{constructor(t){super("wa-hide",{bubbles:!0,cancelable:!0,composed:!0}),this.detail=t}};/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var we=class extends Event{constructor(){super("wa-after-hide",{bubbles:!0,cancelable:!1,composed:!0})}};/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var ye=class extends Event{constructor(){super("wa-after-show",{bubbles:!0,cancelable:!1,composed:!0})}};/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var ve=class extends Event{constructor(){super("wa-reposition",{bubbles:!0,cancelable:!1,composed:!0})}};/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var xe=U`
  :host {
    --arrow-color: black;
    --arrow-size: var(--wa-tooltip-arrow-size);
    --popup-border-width: 0px;
    --show-duration: var(--wa-transition-fast);
    --hide-duration: var(--wa-transition-fast);

    /*
     * These properties are computed to account for the arrow's dimensions after being rotated 45º. The constant
     * 0.7071 is derived from sin(45) to calculate the length of the arrow after rotation.
     *
     * The diamond will be translated inward by --arrow-base-offset, the border thickness, to centralise it on
     * the inner edge of the popup border. This also means we need to increase the size of the arrow by the
     * same amount to compensate.
     *
     * A diamond shaped clipping mask is used to avoid overlap of popup content. This extends slightly inward so
     * the popup border is covered with no sub-pixel rounding artifacts. The diamond corners are mitred at 22.5º
     * to properly merge any arrow border with the popup border. The constant 1.4142 is derived from 1 + tan(22.5).
     *
     */
    --arrow-base-offset: var(--popup-border-width);
    --arrow-size-diagonal: calc((var(--arrow-size) + var(--arrow-base-offset)) * 0.7071);
    --arrow-padding-offset: calc(var(--arrow-size-diagonal) - var(--arrow-size));
    --arrow-size-div: calc(var(--arrow-size-diagonal) * 2);
    --arrow-clipping-corner: calc(var(--arrow-base-offset) * 1.4142);

    display: contents;
  }

  .popup {
    position: absolute;
    isolation: isolate;
    max-width: var(--auto-size-available-width, none);
    max-height: var(--auto-size-available-height, none);

    /* Clear UA styles for [popover] */
    :where(&) {
      inset: unset;
      padding: unset;
      margin: unset;
      width: unset;
      height: unset;
      color: unset;
      background: unset;
      border: unset;
      overflow: unset;
    }
  }

  .popup-fixed {
    position: fixed;
  }

  .popup:not(.popup-active) {
    display: none;
  }

  .arrow {
    position: absolute;
    width: var(--arrow-size-div);
    height: var(--arrow-size-div);
    background: var(--arrow-color);
    z-index: 3;
    clip-path: polygon(
      var(--arrow-clipping-corner) 100%,
      var(--arrow-base-offset) calc(100% - var(--arrow-base-offset)),
      calc(var(--arrow-base-offset) - 2px) calc(100% - var(--arrow-base-offset)),
      calc(100% - var(--arrow-base-offset)) calc(var(--arrow-base-offset) - 2px),
      calc(100% - var(--arrow-base-offset)) var(--arrow-base-offset),
      100% var(--arrow-clipping-corner),
      100% 100%
    );
    rotate: 45deg;
  }

  :host([data-current-placement|='left']) .arrow {
    rotate: -45deg;
  }

  :host([data-current-placement|='right']) .arrow {
    rotate: 135deg;
  }

  :host([data-current-placement|='bottom']) .arrow {
    rotate: 225deg;
  }

  /* Hover bridge */
  .popup-hover-bridge:not(.popup-hover-bridge-visible) {
    display: none;
  }

  .popup-hover-bridge {
    position: fixed;
    z-index: 899;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    clip-path: polygon(
      var(--hover-bridge-top-left-x, 0) var(--hover-bridge-top-left-y, 0),
      var(--hover-bridge-top-right-x, 0) var(--hover-bridge-top-right-y, 0),
      var(--hover-bridge-bottom-right-x, 0) var(--hover-bridge-bottom-right-y, 0),
      var(--hover-bridge-bottom-left-x, 0) var(--hover-bridge-bottom-left-y, 0)
    );
  }

  /* Built-in animations */
  .show {
    animation: show var(--show-duration) ease;
  }

  .hide {
    animation: show var(--hide-duration) ease reverse;
  }

  @keyframes show {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  .show-with-scale {
    animation: show-with-scale var(--show-duration) ease;
  }

  .hide-with-scale {
    animation: show-with-scale var(--hide-duration) ease reverse;
  }

  @keyframes show-with-scale {
    from {
      opacity: 0;
      scale: 0.8;
    }
    to {
      opacity: 1;
      scale: 1;
    }
  }
`;var j=Math.min,V=Math.max,Et=Math.round,Pt=Math.floor,K=t=>({x:t,y:t}),uo={left:"right",right:"left",bottom:"top",top:"bottom"};function qt(t,e,i){return V(t,j(e,i))}function lt(t,e){return typeof t=="function"?t(e):t}function it(t){return t.split("-")[0]}function ct(t){return t.split("-")[1]}function jt(t){return t==="x"?"y":"x"}function Dt(t){return t==="y"?"height":"width"}function Y(t){let e=t[0];return e==="t"||e==="b"?"y":"x"}function _t(t){return jt(Y(t))}function Ee(t,e,i){i===void 0&&(i=!1);let o=ct(t),r=_t(t),n=Dt(r),s=r==="x"?o===(i?"end":"start")?"right":"left":o==="start"?"bottom":"top";return e.reference[n]>e.floating[n]&&(s=Tt(s)),[s,Tt(s)]}function Pe(t){let e=Tt(t);return[Bt(t),e,Bt(e)]}function Bt(t){return t.includes("start")?t.replace("start","end"):t.replace("end","start")}var Ce=["left","right"],Te=["right","left"],fo=["top","bottom"],mo=["bottom","top"];function go(t,e,i){switch(t){case"top":case"bottom":return i?e?Te:Ce:e?Ce:Te;case"left":case"right":return e?fo:mo;default:return[]}}function Ae(t,e,i,o){let r=ct(t),n=go(it(t),i==="start",o);return r&&(n=n.map(s=>s+"-"+r),e&&(n=n.concat(n.map(Bt)))),n}function Tt(t){let e=it(t);return uo[e]+t.slice(e.length)}function bo(t){var e,i,o,r;return{top:(e=t.top)!=null?e:0,right:(i=t.right)!=null?i:0,bottom:(o=t.bottom)!=null?o:0,left:(r=t.left)!=null?r:0}}function Kt(t){return typeof t!="number"?bo(t):{top:t,right:t,bottom:t,left:t}}function pt(t){let{x:e,y:i,width:o,height:r}=t;return{width:o,height:r,top:i,left:e,right:e+o,bottom:i+r,x:e,y:i}}function Se(t,e,i){let{reference:o,floating:r}=t,n=Y(e),s=_t(e),l=Dt(s),c=it(e),h=n==="y",d=o.x+o.width/2-r.width/2,f=o.y+o.height/2-r.height/2,m=o[l]/2-r[l]/2,u;switch(c){case"top":u={x:d,y:o.y-r.height};break;case"bottom":u={x:d,y:o.y+o.height};break;case"right":u={x:o.x+o.width,y:f};break;case"left":u={x:o.x-r.width,y:f};break;default:u={x:o.x,y:o.y}}let g=ct(e);return g&&(u[s]+=m*(g==="end"?1:-1)*(i&&h?-1:1)),u}async function ke(t,e){var i;e===void 0&&(e={});let{x:o,y:r,platform:n,rects:s,elements:l,strategy:c}=t,{boundary:h="clippingAncestors",rootBoundary:d="viewport",elementContext:f="floating",altBoundary:m=!1,padding:u=0}=lt(e,t),g=Kt(u),v=l[m?f==="floating"?"reference":"floating":f],y=pt(await n.getClippingRect({element:(i=await(n.isElement==null?void 0:n.isElement(v)))==null||i?v:v.contextElement||await(n.getDocumentElement==null?void 0:n.getDocumentElement(l.floating)),boundary:h,rootBoundary:d,strategy:c})),C=f==="floating"?{x:o,y:r,width:s.floating.width,height:s.floating.height}:s.reference,T=await(n.getOffsetParent==null?void 0:n.getOffsetParent(l.floating)),P=await(n.isElement==null?void 0:n.isElement(T))&&await(n.getScale==null?void 0:n.getScale(T))||{x:1,y:1},L=pt(n.convertOffsetParentRelativeRectToViewportRelativeRect?await n.convertOffsetParentRelativeRectToViewportRelativeRect({elements:l,rect:C,offsetParent:T,strategy:c}):C);return{top:(y.top-L.top+g.top)/P.y,bottom:(L.bottom-y.bottom+g.bottom)/P.y,left:(y.left-L.left+g.left)/P.x,right:(L.right-y.right+g.right)/P.x}}var wo=50,Oe=async(t,e,i)=>{let{placement:o="bottom",strategy:r="absolute",middleware:n=[],platform:s}=i,l=s.detectOverflow?s:{...s,detectOverflow:ke},c=await(s.isRTL==null?void 0:s.isRTL(e)),h=await s.getElementRects({reference:t,floating:e,strategy:r}),{x:d,y:f}=Se(h,o,c),m=o,u=0,g={};for(let b=0;b<n.length;b++){let v=n[b];if(!v)continue;let{name:y,fn:C}=v,{x:T,y:P,data:L,reset:S}=await C({x:d,y:f,initialPlacement:o,placement:m,strategy:r,middlewareData:g,rects:h,platform:l,elements:{reference:t,floating:e}});d=T??d,f=P??f,g[y]={...g[y],...L},S&&u<wo&&(u++,typeof S=="object"&&(S.placement&&(m=S.placement),S.rects&&(h=S.rects===!0?await s.getElementRects({reference:t,floating:e,strategy:r}):S.rects),{x:d,y:f}=Se(h,m,c)),b=-1)}return{x:d,y:f,placement:m,strategy:r,middlewareData:g}},Re=t=>({name:"arrow",options:t,async fn(e){let{x:i,y:o,placement:r,rects:n,platform:s,elements:l,middlewareData:c}=e,{element:h,padding:d=0}=lt(t,e)||{};if(h==null)return{};let f=Kt(d),m={x:i,y:o},u=_t(r),g=Dt(u),b=await s.getDimensions(h),v=u==="y",y=v?"top":"left",C=v?"bottom":"right",T=v?"clientHeight":"clientWidth",P=n.reference[g]+n.reference[u]-m[u]-n.floating[g],L=m[u]-n.reference[u],S=await(s.getOffsetParent==null?void 0:s.getOffsetParent(h)),$=S?S[T]:0;(!$||!await(s.isElement==null?void 0:s.isElement(S)))&&($=l.floating[T]||n.floating[g]);let z=P/2-L/2,I=$/2-b[g]/2-1,k=j(f[y],I),vt=j(f[C],I),xt=$-b[g]-vt,H=$/2-b[g]/2+z,F=qt(k,H,xt),nt=!c.arrow&&ct(r)!=null&&H!==F&&n.reference[g]/2-(H<k?k:vt)-b[g]/2<0,G=nt?H<k?H-k:H-xt:0;return{[u]:m[u]+G,data:{[u]:F,centerOffset:H-F-G,...nt&&{alignmentOffset:G}},reset:nt}}});var Le=function(t){return t===void 0&&(t={}),{name:"flip",options:t,async fn(e){var i,o;let{placement:r,middlewareData:n,rects:s,initialPlacement:l,platform:c,elements:h}=e,{mainAxis:d=!0,crossAxis:f=!0,fallbackPlacements:m,fallbackStrategy:u="bestFit",fallbackAxisSideDirection:g="none",flipAlignment:b=!0,...v}=lt(t,e);if((i=n.arrow)!=null&&i.alignmentOffset)return{};let y=it(r),C=Y(l),T=it(l)===l,P=await(c.isRTL==null?void 0:c.isRTL(h.floating)),L=m||(T||!b?[Tt(l)]:Pe(l)),S=g!=="none";!m&&S&&L.push(...Ae(l,b,g,P));let $=[l,...L],z=await c.detectOverflow(e,v),I=[],k=((o=n.flip)==null?void 0:o.overflows)||[];if(d&&I.push(z[y]),f){let F=Ee(r,s,P);I.push(z[F[0]],z[F[1]])}if(k=[...k,{placement:r,overflows:I}],!I.every(F=>F<=0)){var vt,xt;let F=(((vt=n.flip)==null?void 0:vt.index)||0)+1,nt=$[F];if(nt&&(!(f==="alignment"?C!==Y(nt):!1)||k.every(N=>Y(N.placement)===C?N.overflows[0]>0:!0)))return{data:{index:F,overflows:k},reset:{placement:nt}};let G=(xt=k.filter(st=>st.overflows[0]<=0).sort((st,N)=>st.overflows[1]-N.overflows[1])[0])==null?void 0:xt.placement;if(!G)switch(u){case"bestFit":{var H;let st=(H=k.filter(N=>{if(S){let Z=Y(N.placement);return Z===C||Z==="y"}return!0}).map(N=>[N.placement,N.overflows.filter(Z=>Z>0).reduce((Z,co)=>Z+co,0)]).sort((N,Z)=>N[1]-Z[1])[0])==null?void 0:H[0];st&&(G=st);break}case"initialPlacement":G=l;break}if(r!==G)return{reset:{placement:G}}}return{}}}};var yo=new Set(["left","top"]);async function vo(t,e){let{placement:i,platform:o,elements:r}=t,n=await(o.isRTL==null?void 0:o.isRTL(r.floating)),s=it(i),l=ct(i),c=Y(i)==="y",h=yo.has(s)?-1:1,d=n&&c?-1:1,f=lt(e,t),{mainAxis:m,crossAxis:u,alignmentAxis:g}=typeof f=="number"?{mainAxis:f,crossAxis:0,alignmentAxis:null}:{mainAxis:f.mainAxis||0,crossAxis:f.crossAxis||0,alignmentAxis:f.alignmentAxis};return l&&typeof g=="number"&&(u=l==="end"?g*-1:g),c?{x:u*d,y:m*h}:{x:m*h,y:u*d}}var $e=function(t){return t===void 0&&(t=0),{name:"offset",options:t,async fn(e){var i,o;let{x:r,y:n,placement:s,middlewareData:l}=e,c=await vo(e,t);return s===((i=l.offset)==null?void 0:i.placement)&&(o=l.arrow)!=null&&o.alignmentOffset?{}:{x:r+c.x,y:n+c.y,data:{...c,placement:s}}}}},Be=function(t){return t===void 0&&(t={}),{name:"shift",options:t,async fn(e){let{x:i,y:o,placement:r,platform:n}=e,{mainAxis:s=!0,crossAxis:l=!1,limiter:c={fn:C=>{let{x:T,y:P}=C;return{x:T,y:P}}},...h}=lt(t,e),d={x:i,y:o},f=await n.detectOverflow(e,h),m=Y(r),u=jt(m),g=d[u],b=d[m],v=(C,T)=>qt(T+f[C==="y"?"top":"left"],T,T-f[C==="y"?"bottom":"right"]);s&&(g=v(u,g)),l&&(b=v(m,b));let y=c.fn({...e,[u]:g,[m]:b});return{...y,data:{x:y.x-i,y:y.y-o,enabled:{[u]:s,[m]:l}}}}}};var De=function(t){return t===void 0&&(t={}),{name:"size",options:t,async fn(e){let{placement:i,rects:o,platform:r,elements:n}=e,{apply:s=()=>{},...l}=lt(t,e),c=await r.detectOverflow(e,l),h=it(i),d=ct(i),f=Y(i)==="y",{width:m,height:u}=o.floating,g,b;h==="top"||h==="bottom"?(g=h,b=d===(await(r.isRTL==null?void 0:r.isRTL(n.floating))?"start":"end")?"left":"right"):(b=h,g=d==="end"?"top":"bottom");let v=u-c.top-c.bottom,y=m-c.left-c.right,C=j(u-c[g],v),T=j(m-c[b],y),P=e.middlewareData.shift,L=!P,S=C,$=T;P!=null&&P.enabled.x&&($=y),P!=null&&P.enabled.y&&(S=v),L&&!d&&(f?$=m-2*V(c.left,c.right):S=u-2*V(c.top,c.bottom)),await s({...e,availableWidth:$,availableHeight:S});let z=await r.getDimensions(n.floating);return m!==z.width||u!==z.height?{reset:{rects:!0}}:{}}}};function zt(){return typeof window<"u"}function ut(t){return ze(t)?(t.nodeName||"").toLowerCase():"#document"}function R(t){var e;return(t==null||(e=t.ownerDocument)==null?void 0:e.defaultView)||window}function X(t){var e;return(e=(ze(t)?t.ownerDocument:t.document)||window.document)==null?void 0:e.documentElement}function ze(t){return zt()?t instanceof Node||t instanceof R(t).Node:!1}function W(t){return zt()?t instanceof Element||t instanceof R(t).Element:!1}function Q(t){return zt()?t instanceof HTMLElement||t instanceof R(t).HTMLElement:!1}function _e(t){return!zt()||typeof ShadowRoot>"u"?!1:t instanceof ShadowRoot||t instanceof R(t).ShadowRoot}function At(t){let{overflow:e,overflowX:i,overflowY:o,display:r}=M(t);return/auto|scroll|overlay|hidden|clip/.test(e+o+i)&&r!=="inline"&&r!=="contents"}function Fe(t){return/^(table|td|th)$/.test(ut(t))}function St(t){try{if(t.matches(":popover-open"))return!0}catch{}try{return t.matches(":modal")}catch{return!1}}var xo=/transform|translate|scale|rotate|perspective|filter/,Co=/paint|layout|strict|content/,ht=t=>!!t&&t!=="none",Yt;function bt(t){let e=W(t)?M(t):t;return ht(e.transform)||ht(e.translate)||ht(e.scale)||ht(e.rotate)||ht(e.perspective)||!Ft()&&(ht(e.backdropFilter)||ht(e.filter))||xo.test(e.willChange||"")||Co.test(e.contain||"")}function Ne(t){let e=rt(t);for(;Q(e)&&!wt(e);){if(bt(e))return e;if(St(e))return null;e=rt(e)}return null}function Ft(){return Yt==null&&(Yt=typeof CSS<"u"&&CSS.supports&&CSS.supports("-webkit-backdrop-filter","none")),Yt}function wt(t){return/^(html|body|#document)$/.test(ut(t))}function M(t){return R(t).getComputedStyle(t)}function kt(t){return W(t)?{scrollLeft:t.scrollLeft,scrollTop:t.scrollTop}:{scrollLeft:t.scrollX,scrollTop:t.scrollY}}function rt(t){if(ut(t)==="html")return t;let e=t.assignedSlot||t.parentNode||_e(t)&&t.host||X(t);return _e(e)?e.host:e}function Ve(t){let e=rt(t);return wt(e)?(t.ownerDocument||t).body:Q(e)&&At(e)?e:Ve(e)}function J(t,e,i){var o;e===void 0&&(e=[]),i===void 0&&(i=!0);let r=Ve(t),n=r===((o=t.ownerDocument)==null?void 0:o.body),s=R(r);if(n){let l=Nt(s);return e.concat(s,s.visualViewport||[],At(r)?r:[],l&&i?J(l):[])}else return e.concat(r,J(r,[],i))}function Nt(t){return t.parent&&Object.getPrototypeOf(t.parent)?t.frameElement:null}function Ie(t){let e=M(t),i=parseFloat(e.width)||0,o=parseFloat(e.height)||0,r=Q(t),n=r?t.offsetWidth:i,s=r?t.offsetHeight:o,l=Et(i)!==n||Et(o)!==s;return l&&(i=n,o=s),{width:i,height:o,$:l}}function Gt(t){return W(t)?t:t.contextElement}function yt(t){let e=Gt(t);if(!Q(e))return K(1);let i=e.getBoundingClientRect(),{width:o,height:r,$:n}=Ie(e),s=(n?Et(i.width):i.width)/o,l=(n?Et(i.height):i.height)/r;return(!s||!Number.isFinite(s))&&(s=1),(!l||!Number.isFinite(l))&&(l=1),{x:s,y:l}}var To=K(0);function He(t){let e=R(t);return!Ft()||!e.visualViewport?To:{x:e.visualViewport.offsetLeft,y:e.visualViewport.offsetTop}}function Eo(t,e,i){return e===void 0&&(e=!1),!!i&&e&&i===R(t)}function dt(t,e,i,o){e===void 0&&(e=!1),i===void 0&&(i=!1);let r=t.getBoundingClientRect(),n=Gt(t),s=K(1);e&&(o?W(o)&&(s=yt(o)):s=yt(t));let l=Eo(n,i,o)?He(n):K(0),c=(r.left+l.x)/s.x,h=(r.top+l.y)/s.y,d=r.width/s.x,f=r.height/s.y;if(n&&o){let m=R(n),u=W(o)?R(o):o,g=m,b=Nt(g);for(;b&&u!==g;){let v=yt(b),y=b.getBoundingClientRect(),C=M(b),T=y.left+(b.clientLeft+parseFloat(C.paddingLeft))*v.x,P=y.top+(b.clientTop+parseFloat(C.paddingTop))*v.y;c*=v.x,h*=v.y,d*=v.x,f*=v.y,c+=T,h+=P,g=R(b),b=Nt(g)}}return pt({width:d,height:f,x:c,y:h})}function Vt(t,e){let i=kt(t).scrollLeft;return e?e.left+i:dt(X(t)).left+i}function Ue(t,e){let i=t.getBoundingClientRect(),o=i.left+e.scrollLeft-Vt(t,i),r=i.top+e.scrollTop;return{x:o,y:r}}function Po(t){let{elements:e,rect:i,offsetParent:o,strategy:r}=t,n=r==="fixed",s=X(o),l=e?St(e.floating):!1;if(o===s||l&&n)return i;let c={scrollLeft:0,scrollTop:0},h=K(1),d=K(0),f=Q(o);if((f||!n)&&((ut(o)!=="body"||At(s))&&(c=kt(o)),f)){let u=dt(o);h=yt(o),d.x=u.x+o.clientLeft,d.y=u.y+o.clientTop}let m=s&&!f&&!n?Ue(s,c):K(0);return{width:i.width*h.x,height:i.height*h.y,x:i.x*h.x-c.scrollLeft*h.x+d.x+m.x,y:i.y*h.y-c.scrollTop*h.y+d.y+m.y}}function Ao(t){return t.getClientRects?Array.from(t.getClientRects()):[]}function So(t){let e=kt(t),i=t.ownerDocument.body,o=V(t.scrollWidth,t.clientWidth,i.scrollWidth,i.clientWidth),r=V(t.scrollHeight,t.clientHeight,i.scrollHeight,i.clientHeight),n=-e.scrollLeft+Vt(t),s=-e.scrollTop;return M(i).direction==="rtl"&&(n+=V(t.clientWidth,i.clientWidth)-o),{width:o,height:r,x:n,y:s}}var ko=25;function Oo(t,e,i){i===void 0&&(i="viewport");let o=i==="layoutViewport",r=R(t),n=X(t),s=r.visualViewport,l=n.clientWidth,c=n.clientHeight,h=0,d=0;if(s){let m=!Ft()||e==="fixed";o?m||(h=-s.offsetLeft,d=-s.offsetTop):(l=s.width,c=s.height,m&&(h=s.offsetLeft,d=s.offsetTop))}if(Vt(n)<=0){let m=n.ownerDocument,u=m.body,g=getComputedStyle(u),b=m.compatMode==="CSS1Compat"&&parseFloat(g.marginLeft)+parseFloat(g.marginRight)||0,v=Math.abs(n.clientWidth-u.clientWidth-b),y=getComputedStyle(n).scrollbarGutter==="stable both-edges"?v/2:v;y<=ko&&(l-=y)}return{width:l,height:c,x:h,y:d}}function Ro(t,e){let i=dt(t,!0,e==="fixed"),o=i.top+t.clientTop,r=i.left+t.clientLeft,n=yt(t),s=t.clientWidth*n.x,l=t.clientHeight*n.y,c=r*n.x,h=o*n.y;return{width:s,height:l,x:c,y:h}}function We(t,e,i){let o;if(e==="viewport"||e==="layoutViewport")o=Oo(t,i,e);else if(e==="document")o=So(X(t));else if(W(e))o=Ro(e,i);else{let r=He(t);o={x:e.x-r.x,y:e.y-r.y,width:e.width,height:e.height}}return pt(o)}function Lo(t,e){let i=e.get(t);if(i)return i;let o=J(t,[],!1).filter(l=>W(l)&&ut(l)!=="body"),r=null,n=M(t).position==="fixed",s=n?rt(t):t;for(;W(s)&&!wt(s);){let l=M(s),c=bt(s),h=r?r.position:n?"fixed":"";!c&&(h==="fixed"||h==="absolute"&&l.position==="static")?o=o.filter(f=>f!==s):r=l,s=rt(s)}return e.set(t,o),o}function $o(t){let{element:e,boundary:i,rootBoundary:o,strategy:r}=t,s=[...i==="clippingAncestors"?St(e)?[]:Lo(e,this._c):[].concat(i),o],l=We(e,s[0],r),c=l.top,h=l.right,d=l.bottom,f=l.left;for(let m=1;m<s.length;m++){let u=We(e,s[m],r);c=V(u.top,c),h=j(u.right,h),d=j(u.bottom,d),f=V(u.left,f)}return{width:h-f,height:d-c,x:f,y:c}}function Bo(t){let{width:e,height:i}=Ie(t);return{width:e,height:i}}function Do(t,e,i){let o=Q(e),r=X(e),n=i==="fixed",s=dt(t,!0,n,e),l={scrollLeft:0,scrollTop:0},c=K(0);if((o||!n)&&((ut(e)!=="body"||At(r))&&(l=kt(e)),o)){let m=dt(e,!0,n,e);c.x=m.x+e.clientLeft,c.y=m.y+e.clientTop}!o&&r&&(c.x=Vt(r));let h=r&&!o&&!n?Ue(r,l):K(0),d=s.left+l.scrollLeft-c.x-h.x,f=s.top+l.scrollTop-c.y-h.y;return{x:d,y:f,width:s.width,height:s.height}}function Xt(t){return M(t).position==="static"}function Me(t,e){if(!Q(t)||M(t).position==="fixed")return null;if(e)return e(t);let i=t.offsetParent;return X(t)===i&&(i=i.ownerDocument.body),i}function qe(t,e){let i=R(t);if(St(t))return i;if(!Q(t)){let r=rt(t);for(;r&&!wt(r);){if(W(r)&&!Xt(r))return r;r=rt(r)}return i}let o=Me(t,e);for(;o&&Fe(o)&&Xt(o);)o=Me(o,e);return o&&wt(o)&&Xt(o)&&!bt(o)?i:o||Ne(t)||i}var _o=async function(t){let e=this.getOffsetParent||qe,i=this.getDimensions,o=await i(t.floating);return{reference:Do(t.reference,await e(t.floating),t.strategy),floating:{x:0,y:0,width:o.width,height:o.height}}};function zo(t){return M(t).direction==="rtl"}var Ot={convertOffsetParentRelativeRectToViewportRelativeRect:Po,getDocumentElement:X,getClippingRect:$o,getOffsetParent:qe,getElementRects:_o,getClientRects:Ao,getDimensions:Bo,getScale:yt,isElement:W,isRTL:zo};function je(t,e){return t.x===e.x&&t.y===e.y&&t.width===e.width&&t.height===e.height}function Fo(t,e,i){let o=null,r,n=X(t);function s(){var d;clearTimeout(r),(d=o)==null||d.disconnect(),o=null}function l(d,f){d===void 0&&(d=!1),f===void 0&&(f=1),s();let m=t.getBoundingClientRect(),{left:u,top:g,width:b,height:v}=m;if(d||e(),!b||!v)return;let y=Pt(g),C=Pt(n.clientWidth-(u+b)),T=Pt(n.clientHeight-(g+v)),P=Pt(u),S={rootMargin:-y+"px "+-C+"px "+-T+"px "+-P+"px",threshold:V(0,j(1,f))||1},$=!0;function z(I){let k=I[0].intersectionRatio;if(!je(m,t.getBoundingClientRect()))return l();if(k!==f){if(!$)return l();k?l(!1,k):r=setTimeout(()=>{l(!1,1e-7)},1e3)}$=!1}try{o=new IntersectionObserver(z,{...S,root:n.ownerDocument})}catch{o=new IntersectionObserver(z,S)}o.observe(t)}let c=R(t),h=()=>l(i);return c.addEventListener("resize",h),l(!0),()=>{c.removeEventListener("resize",h),s()}}function Ke(t,e,i,o){o===void 0&&(o={});let{ancestorScroll:r=!0,ancestorResize:n=!0,elementResize:s=typeof ResizeObserver=="function",layoutShift:l=typeof IntersectionObserver=="function",animationFrame:c=!1}=o,h=Gt(t),d=r||n?[...h?J(h):[],...e?J(e):[]]:[];d.forEach(y=>{r&&y.addEventListener("scroll",i),n&&y.addEventListener("resize",i)});let f=h&&l?Fo(h,i,n):null,m=-1,u=null;s&&(u=new ResizeObserver(y=>{let[C]=y;C&&C.target===h&&u&&e&&(u.unobserve(e),cancelAnimationFrame(m),m=requestAnimationFrame(()=>{var T;(T=u)==null||T.observe(e)})),i()}),h&&!c&&u.observe(h),e&&u.observe(e));let g,b=c?dt(t):null;c&&v();function v(){let y=dt(t);b&&!je(b,y)&&i(),b=y,g=requestAnimationFrame(v)}return i(),()=>{var y;d.forEach(C=>{r&&C.removeEventListener("scroll",i),n&&C.removeEventListener("resize",i)}),f?.(),(y=u)==null||y.disconnect(),u=null,c&&cancelAnimationFrame(g)}}var Ye=$e;var Xe=Be,Ge=Le,Jt=De;var Je=Re;var Qe=(t,e,i)=>{let o=new Map,r=i??{},n={...Ot,...r.platform,_c:o};return Oe(t,e,{...r,platform:n})};function Ze(t){return No(t)}function Qt(t){return t.assignedSlot?t.assignedSlot:t.parentNode instanceof ShadowRoot?t.parentNode.host:t.parentNode}function No(t){for(let e=t;e;e=Qt(e))if(e instanceof Element&&getComputedStyle(e).display==="none")return null;for(let e=Qt(t);e;e=Qt(e)){if(!(e instanceof Element))continue;let i=getComputedStyle(e);if(i.display!=="contents"&&(i.position!=="static"||bt(i)||e.tagName==="BODY"))return e}return null}/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */function to(t){return t!==null&&typeof t=="object"&&"getBoundingClientRect"in t&&("contextElement"in t?t instanceof Element:!0)}var Vo=!!globalThis?.HTMLElement?.prototype.hasOwnProperty("popover"),x=class extends mt{constructor(){super(...arguments),this.localize=new gt(this),this.SUPPORTS_POPOVER=!1,this.active=!1,this.placement="top",this.boundary="viewport",this.distance=0,this.skidding=0,this.arrow=!1,this.arrowPlacement="anchor",this.arrowPadding=10,this.flip=!1,this.flipFallbackPlacements="",this.flipFallbackStrategy="best-fit",this.flipPadding=0,this.shift=!1,this.shiftPadding=0,this.autoSizePadding=0,this.hoverBridge=!1,this.updateHoverBridge=()=>{if(this.hoverBridge&&this.anchorEl&&this.popup){let t=this.anchorEl.getBoundingClientRect(),e=this.popup.getBoundingClientRect(),i=this.placement.includes("top")||this.placement.includes("bottom"),o=0,r=0,n=0,s=0,l=0,c=0,h=0,d=0;i?t.top<e.top?(o=t.left,r=t.bottom,n=t.right,s=t.bottom,l=e.left,c=e.top,h=e.right,d=e.top):(o=e.left,r=e.bottom,n=e.right,s=e.bottom,l=t.left,c=t.top,h=t.right,d=t.top):t.left<e.left?(o=t.right,r=t.top,n=e.left,s=e.top,l=t.right,c=t.bottom,h=e.left,d=e.bottom):(o=e.right,r=e.top,n=t.left,s=t.top,l=e.right,c=e.bottom,h=t.left,d=t.bottom),this.style.setProperty("--hover-bridge-top-left-x",`${o}px`),this.style.setProperty("--hover-bridge-top-left-y",`${r}px`),this.style.setProperty("--hover-bridge-top-right-x",`${n}px`),this.style.setProperty("--hover-bridge-top-right-y",`${s}px`),this.style.setProperty("--hover-bridge-bottom-left-x",`${l}px`),this.style.setProperty("--hover-bridge-bottom-left-y",`${c}px`),this.style.setProperty("--hover-bridge-bottom-right-x",`${h}px`),this.style.setProperty("--hover-bridge-bottom-right-y",`${d}px`)}}}async connectedCallback(){super.connectedCallback(),await this.updateComplete,this.SUPPORTS_POPOVER=Vo,this.start()}disconnectedCallback(){super.disconnectedCallback(),this.stop()}async updated(t){super.updated(t),t.has("active")&&(this.active?this.start():this.stop()),t.has("anchor")&&this.handleAnchorChange(),this.active&&(await this.updateComplete,this.reposition())}async handleAnchorChange(){if(await this.stop(),this.anchor&&typeof this.anchor=="string"){let t=this.getRootNode();this.anchorEl=t.getElementById(this.anchor)}else this.anchor instanceof Element||to(this.anchor)?this.anchorEl=this.anchor:this.anchorEl=this.querySelector('[slot="anchor"]');this.anchorEl instanceof HTMLSlotElement&&(this.anchorEl=this.anchorEl.assignedElements({flatten:!0})[0]),this.anchorEl&&this.start()}start(){if(!this.anchorEl||!this.active||!this.isConnected)return;this.cleanup?.(),this.cleanup=void 0,this.popup?.showPopover?.();let t=Ke(this.anchorEl,this.popup,()=>{this.reposition()});if(!this.active||!this.isConnected){t();return}this.cleanup=t}async stop(){return new Promise(t=>{this.popup?.hidePopover?.(),this.cleanup?(this.cleanup(),this.cleanup=void 0,this.removeAttribute("data-current-placement"),this.style.removeProperty("--auto-size-available-width"),this.style.removeProperty("--auto-size-available-height"),requestAnimationFrame(()=>t())):t()})}reposition(){if(!this.active||!this.anchorEl||!this.popup)return;let t=[Ye({mainAxis:this.distance,crossAxis:this.skidding})];this.sync?t.push(Jt({apply:({rects:o})=>{let r=this.sync==="width"||this.sync==="both",n=this.sync==="height"||this.sync==="both";this.popup.style.width=r?`${o.reference.width}px`:"",this.popup.style.height=n?`${o.reference.height}px`:""}})):(this.popup.style.width="",this.popup.style.height="");let e;this.SUPPORTS_POPOVER&&!to(this.anchor)&&this.boundary==="scroll"&&(e=J(this.anchorEl).filter(o=>o instanceof Element)),this.flip&&t.push(Ge({boundary:this.flipBoundary||e,fallbackPlacements:this.flipFallbackPlacements,fallbackStrategy:this.flipFallbackStrategy==="best-fit"?"bestFit":"initialPlacement",padding:this.flipPadding})),this.shift&&t.push(Xe({boundary:this.shiftBoundary||e,padding:this.shiftPadding})),this.autoSize?t.push(Jt({boundary:this.autoSizeBoundary||e,padding:this.autoSizePadding,apply:({availableWidth:o,availableHeight:r})=>{this.autoSize==="vertical"||this.autoSize==="both"?this.style.setProperty("--auto-size-available-height",`${r}px`):this.style.removeProperty("--auto-size-available-height"),this.autoSize==="horizontal"||this.autoSize==="both"?this.style.setProperty("--auto-size-available-width",`${o}px`):this.style.removeProperty("--auto-size-available-width")}})):(this.style.removeProperty("--auto-size-available-width"),this.style.removeProperty("--auto-size-available-height")),this.arrow&&t.push(Je({element:this.arrowEl,padding:this.arrowPadding}));let i=this.SUPPORTS_POPOVER?o=>Ot.getOffsetParent(o,Ze):Ot.getOffsetParent;Qe(this.anchorEl,this.popup,{placement:this.placement,middleware:t,strategy:this.SUPPORTS_POPOVER?"absolute":"fixed",platform:{...Ot,getOffsetParent:i}}).then(({x:o,y:r,middlewareData:n,placement:s})=>{let l=this.localize.dir()==="rtl",c={top:"bottom",right:"left",bottom:"top",left:"right"}[s.split("-")[0]];if(this.setAttribute("data-current-placement",s),Object.assign(this.popup.style,{left:`${o}px`,top:`${r}px`}),this.arrow){let h=n.arrow.x,d=n.arrow.y,f="",m="",u="",g="";if(this.arrowPlacement==="start"){let b=typeof h=="number"?`calc(${this.arrowPadding}px - var(--arrow-padding-offset))`:"";f=typeof d=="number"?`calc(${this.arrowPadding}px - var(--arrow-padding-offset))`:"",m=l?b:"",g=l?"":b}else if(this.arrowPlacement==="end"){let b=typeof h=="number"?`calc(${this.arrowPadding}px - var(--arrow-padding-offset))`:"";m=l?"":b,g=l?b:"",u=typeof d=="number"?`calc(${this.arrowPadding}px - var(--arrow-padding-offset))`:""}else this.arrowPlacement==="center"?(g=typeof h=="number"?"calc(50% - var(--arrow-size-diagonal))":"",f=typeof d=="number"?"calc(50% - var(--arrow-size-diagonal))":""):(g=typeof h=="number"?`${h}px`:"",f=typeof d=="number"?`${d}px`:"");Object.assign(this.arrowEl.style,{top:f,right:m,bottom:u,left:g,[c]:"calc(var(--arrow-base-offset) - var(--arrow-size-diagonal))"})}}),requestAnimationFrame(()=>this.updateHoverBridge()),this.dispatchEvent(new ve)}render(){return B`
      <slot name="anchor" @slotchange=${this.handleAnchorChange}></slot>

      <span
        part="hover-bridge"
        class=${q({"popup-hover-bridge":!0,"popup-hover-bridge-visible":this.hoverBridge&&this.active})}
      ></span>

      <div
        popover="manual"
        part="popup"
        class=${q({popup:!0,"popup-active":this.active,"popup-fixed":!this.SUPPORTS_POPOVER,"popup-has-arrow":this.arrow})}
      >
        <slot></slot>
        ${this.arrow?B`<div part="arrow" class="arrow" role="presentation"></div>`:""}
      </div>
    `}};x.css=xe;a([O(".popup")],x.prototype,"popup",2);a([O(".arrow")],x.prototype,"arrowEl",2);a([p({attribute:!1,type:Boolean})],x.prototype,"SUPPORTS_POPOVER",2);a([p()],x.prototype,"anchor",2);a([p({type:Boolean,reflect:!0})],x.prototype,"active",2);a([p({reflect:!0})],x.prototype,"placement",2);a([p()],x.prototype,"boundary",2);a([p({type:Number})],x.prototype,"distance",2);a([p({type:Number})],x.prototype,"skidding",2);a([p({type:Boolean})],x.prototype,"arrow",2);a([p({attribute:"arrow-placement"})],x.prototype,"arrowPlacement",2);a([p({attribute:"arrow-padding",type:Number})],x.prototype,"arrowPadding",2);a([p({type:Boolean})],x.prototype,"flip",2);a([p({attribute:"flip-fallback-placements",converter:{fromAttribute:t=>t.split(" ").map(e=>e.trim()).filter(e=>e!==""),toAttribute:t=>t.join(" ")}})],x.prototype,"flipFallbackPlacements",2);a([p({attribute:"flip-fallback-strategy"})],x.prototype,"flipFallbackStrategy",2);a([p({type:Object})],x.prototype,"flipBoundary",2);a([p({attribute:"flip-padding",type:Number})],x.prototype,"flipPadding",2);a([p({type:Boolean})],x.prototype,"shift",2);a([p({type:Object})],x.prototype,"shiftBoundary",2);a([p({attribute:"shift-padding",type:Number})],x.prototype,"shiftPadding",2);a([p({attribute:"auto-size"})],x.prototype,"autoSize",2);a([p()],x.prototype,"sync",2);a([p({type:Object})],x.prototype,"autoSizeBoundary",2);a([p({attribute:"auto-size-padding",type:Number})],x.prototype,"autoSizePadding",2);a([p({attribute:"hover-bridge",type:Boolean})],x.prototype,"hoverBridge",2);x=a([tt("wa-popup")],x);/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var ft=[];function eo(t){Wt(t),ft.push(t)}function Wt(t){for(let e=ft.length-1;e>=0;e--)if(ft[e]===t){ft.splice(e,1);break}}function oo(t){return ft.length>0&&ft[ft.length-1]===t}/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */function Zt(t,e){return new Promise(i=>{function o(r){r.target===t&&(t.removeEventListener(e,o),i())}t.addEventListener(e,o)})}/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */function io(t,e){for(;e;){if(e===t)return!0;e instanceof Element&&e.assignedSlot?e=e.assignedSlot:e.parentNode?e=e.parentNode:e instanceof ShadowRoot?e=e.host:e=null}return!1}var A=class extends mt{constructor(){super(...arguments),this.dismissedByPress=!1,this.placement="top",this.disabled=!1,this.distance=8,this.open=!1,this.skidding=0,this.showDelay=150,this.hideDelay=0,this.trigger="hover focus",this.withoutArrow=!1,this.for=null,this.anchor=null,this.eventController=new AbortController,this.handleBlur=()=>{this.dismissedByPress=!1,this.hasTrigger("focus")&&this.hide()},this.handleClick=t=>{if(this.hasTrigger("click")){this.open?this.hide():this.show();return}this.hasTrigger("manual")||t.detail===0&&this.lightDismiss()},this.handleFocus=()=>{this.dismissedByPress||this.hasTrigger("focus")&&this.show()},this.handlePointerDown=t=>{t.pointerType==="touch"||this.hasTrigger("click")||this.hasTrigger("manual")||this.lightDismiss()},this.handleDocumentKeyDown=t=>{this.hasTrigger("manual")||t.key==="Escape"&&this.open&&oo(this)&&(t.preventDefault(),t.stopPropagation(),this.hide())},this.handleDocumentClick=t=>{this.hasTrigger("manual")||this.anchor&&t.composedPath().includes(this.anchor)||this.hide()},this.handleMouseOver=()=>{this.dismissedByPress||this.hasTrigger("hover")&&(clearTimeout(this.hoverTimeout),this.hoverTimeout=window.setTimeout(()=>this.show(),this.showDelay))},this.handleMouseOut=t=>{let e=t.relatedTarget,i=!!(e&&this.anchor&&io(this.anchor,e)),o=!!(e&&io(this,e));i||o||(this.dismissedByPress=!1,this.hasTrigger("hover")&&(clearTimeout(this.hoverTimeout),this.hoverTimeout=window.setTimeout(()=>{this.hide()},this.hideDelay)))}}connectedCallback(){super.connectedCallback(),typeof document<"u"&&(this.eventController.signal.aborted&&(this.eventController=new AbortController),this.addEventListener("mouseout",this.handleMouseOut),this.dismissedByPress=!1,this.open&&(this.open=!1,this.updateComplete.then(()=>{this.disabled||(this.open=!0)})),this.id||(this.id=Lt("wa-tooltip-")),this.for&&this.anchor?(this.anchor=null,this.handleForChange()):this.for&&this.handleForChange())}disconnectedCallback(){super.disconnectedCallback(),document.removeEventListener("keydown",this.handleDocumentKeyDown),document.removeEventListener("click",this.handleDocumentClick),Wt(this),this.eventController.abort(null),this.anchor&&this.removeFromAriaLabelledBy(this.anchor,this.id)}firstUpdated(t){this.body.hidden=!this.open,this.open&&(this.popup.active=!0,this.popup.reposition()),super.firstUpdated(t)}lightDismiss(){clearTimeout(this.hoverTimeout),this.dismissedByPress=!0,this.hide()}hasTrigger(t){return this.trigger.split(" ").includes(t)}addToAriaLabelledBy(t,e){let o=(t.getAttribute("aria-labelledby")||"").split(/\s+/).filter(Boolean);o.includes(e)||(o.push(e),t.setAttribute("aria-labelledby",o.join(" ")))}removeFromAriaLabelledBy(t,e){let r=(t.getAttribute("aria-labelledby")||"").split(/\s+/).filter(Boolean).filter(n=>n!==e);r.length>0?t.setAttribute("aria-labelledby",r.join(" ")):t.removeAttribute("aria-labelledby")}async handleOpenChange(){if(this.open){if(this.disabled){this.open=!1;return}let t=new ge;if(this.dispatchEvent(t),t.defaultPrevented){this.open=!1;return}this.hasTrigger("manual")||(document.addEventListener("keydown",this.handleDocumentKeyDown,{signal:this.eventController.signal}),document.addEventListener("click",this.handleDocumentClick,{signal:this.eventController.signal}),eo(this)),this.body.hidden=!1,this.popup.active=!0,await ot(this.popup.popup,"show-with-scale"),this.popup.reposition(),this.dispatchEvent(new ye)}else{let t=new be;if(this.dispatchEvent(t),t.defaultPrevented){this.open=!0;return}document.removeEventListener("keydown",this.handleDocumentKeyDown),document.removeEventListener("click",this.handleDocumentClick),Wt(this),await ot(this.popup.popup,"hide-with-scale"),this.popup.active=!1,this.body.hidden=!0,this.dispatchEvent(new we)}}handleForChange(){let t=this.getRootNode?.();if(!t)return;let e=this.for?t.getElementById?.(this.for):null,i=this.anchor;if(e===i)return;this.dismissedByPress=!1;let{signal:o}=this.eventController;e&&(this.addToAriaLabelledBy(e,this.id),e.addEventListener("blur",this.handleBlur,{capture:!0,signal:o}),e.addEventListener("focus",this.handleFocus,{capture:!0,signal:o}),e.addEventListener("click",this.handleClick,{signal:o}),e.addEventListener("pointerdown",this.handlePointerDown,{signal:o}),e.addEventListener("mouseover",this.handleMouseOver,{signal:o}),e.addEventListener("mouseout",this.handleMouseOut,{signal:o})),i&&(this.removeFromAriaLabelledBy(i,this.id),i.removeEventListener("blur",this.handleBlur,{capture:!0}),i.removeEventListener("focus",this.handleFocus,{capture:!0}),i.removeEventListener("click",this.handleClick),i.removeEventListener("pointerdown",this.handlePointerDown),i.removeEventListener("mouseover",this.handleMouseOver),i.removeEventListener("mouseout",this.handleMouseOut)),this.anchor=e}async handleOptionsChange(){this.hasUpdated&&(await this.updateComplete,this.popup.reposition())}handleDisabledChange(){this.disabled&&this.open&&this.hide()}async show(){if(!(this.open||this.disabled))return this.open=!0,Zt(this,"wa-after-show")}async hide(){if(this.open)return this.open=!1,Zt(this,"wa-after-hide")}render(){return B`
      <wa-popup
        part="base tooltip"
        exportparts="
          popup:base__popup,
          arrow:base__arrow,
          popup:tooltip__popup,
          arrow:tooltip__arrow
        "
        class=${q({tooltip:!0,"tooltip-open":this.open})}
        placement=${this.placement}
        distance=${this.distance}
        skidding=${this.skidding}
        flip
        shift
        ?arrow=${!this.withoutArrow}
        hover-bridge
        .anchor=${this.anchor}
      >
        <div part="body" class="body">
          <slot></slot>
        </div>
      </wa-popup>
    `}};A.css=me;A.dependencies={"wa-popup":x};a([O("slot:not([name])")],A.prototype,"defaultSlot",2);a([O(".body")],A.prototype,"body",2);a([O("wa-popup")],A.prototype,"popup",2);a([p()],A.prototype,"placement",2);a([p({type:Boolean,reflect:!0})],A.prototype,"disabled",2);a([p({type:Number})],A.prototype,"distance",2);a([p({type:Boolean,reflect:!0})],A.prototype,"open",2);a([p({type:Number})],A.prototype,"skidding",2);a([p({attribute:"show-delay",type:Number})],A.prototype,"showDelay",2);a([p({attribute:"hide-delay",type:Number})],A.prototype,"hideDelay",2);a([p()],A.prototype,"trigger",2);a([p({attribute:"without-arrow",type:Boolean,reflect:!0})],A.prototype,"withoutArrow",2);a([p()],A.prototype,"for",2);a([et()],A.prototype,"anchor",2);a([D("open",{waitUntilFirstUpdate:!0})],A.prototype,"handleOpenChange",1);a([D("for")],A.prototype,"handleForChange",1);a([D(["distance","placement","skidding"])],A.prototype,"handleOptionsChange",1);a([D("disabled")],A.prototype,"handleDisabledChange",1);A=a([tt("wa-tooltip")],A);/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license *//*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var ro=class extends Event{constructor(){super("wa-clear",{bubbles:!0,cancelable:!1,composed:!0})}};/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */function no(t,e){let i=t.metaKey||t.ctrlKey||t.shiftKey||t.altKey;t.key==="Enter"&&!i&&setTimeout(()=>{!t.defaultPrevented&&!t.isComposing&&Ho(e)})}var Wo=new Map([["input",!0],["wa-input",!0],["wa-tag-input",!0],["wa-number-input",!0],["wa-otp-input",!0],["wa-slider",!0]]),Mo=new Map([["button",!1],["checkbox",!1],["color",!1],["date",!1],["datetime-local",!1],["email",!0],["file",!1],["hidden",!1],["image",!1],["month",!1],["number",!0],["password",!0],["radio",!1],["range",!1],["reset",!0],["search",!0],["submit",!1],["tel",!0],["text",!0],["time",!1],["url",!0],["week",!1]]),Io=t=>{let e=t?.localName;if(!e||!!!Wo.get(e))return!1;if(e!=="input"&&e!=="wa-input")return!0;let o=t.type;return!!Mo.get(o)};function Ho(t){let e=null;if("form"in t&&(e=t.form),!e&&"getForm"in t&&(e=t.getForm()),!e)return;let i=Array.from(e.elements),o=i.find(r=>r.type==="submit");if(o){if(o.matches(":disabled"))return;["input","button"].includes(o.localName)?e.requestSubmit(o):o.click();return}i.filter(Io).length===1&&e.requestSubmit(null)}/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var so=U`
  :host {
    border-width: 0;
  }

  :host(:focus) {
    outline: none;
  }

  .text-field {
    display: flex;
    align-items: stretch;
    justify-content: start;
    position: relative;
    transition: inherit;
    height: var(--wa-form-control-height);
    border-color: var(--wa-form-control-border-color);
    border-radius: var(--wa-form-control-border-radius);
    border-style: var(--wa-form-control-border-style);
    border-width: var(--wa-form-control-border-width);
    cursor: text;
    color: var(--wa-form-control-value-color);
    font-size: var(--wa-form-control-value-font-size);
    font-family: inherit;
    font-weight: var(--wa-form-control-value-font-weight);
    line-height: var(--wa-form-control-value-line-height);
    vertical-align: middle;
    width: 100%;
    transition:
      background-color var(--wa-transition-normal),
      border-color var(--wa-transition-normal),
      outline-color var(--wa-transition-fast);
    transition-timing-function: var(--wa-transition-easing);
    background-color: var(--wa-form-control-background-color);
    box-shadow: var(--box-shadow);
    padding: 0 var(--wa-form-control-padding-inline);
    outline: var(--wa-focus-ring-style) var(--wa-focus-ring-width) transparent;
    outline-offset: var(--wa-focus-ring-offset);

    /* Only ring the field when the text input has focus, not inner buttons */
    &:has(input:focus, textarea:focus) {
      outline-color: var(--wa-color-focus);
    }

    /* Style disabled inputs */
    &:has(:disabled) {
      cursor: not-allowed;
      opacity: 0.5;
    }
  }

  /* Appearance modifiers */
  :host([appearance='outlined']) .text-field {
    background-color: var(--wa-form-control-background-color);
    border-color: var(--wa-form-control-border-color);
  }

  :host([appearance='filled']) .text-field {
    background-color: var(--wa-color-neutral-fill-quiet);
    border-color: var(--wa-color-neutral-fill-quiet);
  }

  :host([appearance='filled-outlined']) .text-field {
    background-color: var(--wa-color-neutral-fill-quiet);
    border-color: var(--wa-form-control-border-color);
  }

  :host([pill]) .text-field {
    border-radius: var(--wa-border-radius-pill) !important;
  }

  .text-field {
    /* Show autofill styles over the entire text field, not just the native <input> */
    &:has(:autofill),
    &:has(:-webkit-autofill) {
      background-color: var(--wa-color-brand-fill-quiet) !important;
    }

    input,
    textarea {
      /*
      Fixes an alignment issue with placeholders.
      https://github.com/shoelace-style/webawesome/issues/342
    */
      height: 100%;

      padding: 0;
      border: none;
      outline: none;
      box-shadow: none;
      margin: 0;
      cursor: inherit;
      -webkit-appearance: none;
      font: inherit;

      /* Turn off Safari's autofill styles */
      &:-webkit-autofill,
      &:-webkit-autofill:hover,
      &:-webkit-autofill:focus,
      &:-webkit-autofill:active {
        -webkit-background-clip: text;
        background-color: transparent;
        -webkit-text-fill-color: inherit;
      }
    }
  }

  input {
    flex: 1 1 auto;
    min-width: 0;
    height: 100%;
    transition: inherit;

    /* prettier-ignore */
    background-color: rgb(118 118 118 / 0); /* ensures proper placeholder styles in webkit's date input */
    height: calc(var(--wa-form-control-height) - var(--border-width) * 2);
    padding-block: 0;
    color: inherit;

    &:autofill {
      &,
      &:hover,
      &:focus,
      &:active {
        box-shadow: none;
        caret-color: var(--wa-form-control-value-color);
      }
    }

    &::placeholder {
      color: var(--wa-form-control-placeholder-color);
      user-select: none;
      -webkit-user-select: none;
    }

    &::-webkit-search-decoration,
    &::-webkit-search-cancel-button,
    &::-webkit-search-results-button,
    &::-webkit-search-results-decoration {
      -webkit-appearance: none;
    }

    &:focus {
      outline: none;
    }
  }

  textarea {
    &:autofill {
      &,
      &:hover,
      &:focus,
      &:active {
        box-shadow: none;
        caret-color: var(--wa-form-control-value-color);
      }
    }

    &::placeholder {
      color: var(--wa-form-control-placeholder-color);
      user-select: none;
      -webkit-user-select: none;
    }
  }

  .start,
  .end {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    cursor: default;

    &::slotted(wa-icon) {
      color: var(--wa-color-neutral-on-quiet);
    }
  }

  .start::slotted(*) {
    margin-inline-end: var(--wa-form-control-padding-inline);
  }

  .end::slotted(*) {
    margin-inline-start: var(--wa-form-control-padding-inline);
  }

  /*
   * Clearable + Password Toggle
   */

  .clear,
  .password-toggle {
    position: relative;
    display: inline-flex;
    align-self: center;
    align-items: center;
    justify-content: center;
    aspect-ratio: 1;
    height: 1.5em;
    font-size: inherit;
    color: var(--wa-color-neutral-on-quiet);
    border: none;
    border-radius: var(--wa-border-radius-s);
    background: none;
    padding: 0;
    transition: var(--wa-transition-normal) color;
    cursor: pointer;
    /* The box is wider than the glyph, so overhang half of that growth on each side. Keeps the
       glyph flush with the field's trailing padding edge, like every other form control. */
    margin-inline-start: calc(var(--wa-form-control-padding-inline) - 0.125em);
    margin-inline-end: -0.125em;

    &::after {
      content: '';
      position: absolute;
      inset-inline: 0;
      height: var(--wa-form-control-height);
    }

    @media (hover: hover) {
      &:hover {
        color: color-mix(in oklab, currentColor, var(--wa-color-mix-hover));
      }
    }

    &:active {
      color: color-mix(in oklab, currentColor, var(--wa-color-mix-active));
    }

    &:focus {
      outline: none;
    }

    &:focus-visible {
      outline: var(--wa-focus-ring);
      outline-offset: var(--wa-focus-ring-offset);
    }
  }

  /* Don't show the browser's password toggle in Edge */
  ::-ms-reveal {
    display: none;
  }

  /* Hide the built-in number spinner */
  :host([without-spin-buttons]) input[type='number'] {
    -moz-appearance: textfield;

    &::-webkit-outer-spin-button,
    &::-webkit-inner-spin-button {
      -webkit-appearance: none;
      display: none;
    }
  }
`;/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var ao=()=>({checkValidity(t){let e=t.input,i={message:"",isValid:!0,invalidKeys:[]};if(!e)return i;let o=!0;if("checkValidity"in e&&(o=e.checkValidity()),o)return i;if(i.isValid=!1,"validationMessage"in e&&(i.message=e.validationMessage),!("validity"in e))return i.invalidKeys.push("customError"),i;for(let r in e.validity){if(r==="valid")continue;let n=r;e.validity[n]&&i.invalidKeys.push(n)}return i}});/**
 * @license
 * Copyright 2018 Google LLC
 * SPDX-License-Identifier: BSD-3-Clause
 */var _=t=>t??Rt;/**
 * @license
 * Copyright 2020 Google LLC
 * SPDX-License-Identifier: BSD-3-Clause
 */var lo=ee(class extends oe{constructor(t){if(super(t),t.type!==at.PROPERTY&&t.type!==at.ATTRIBUTE&&t.type!==at.BOOLEAN_ATTRIBUTE)throw Error("The `live` directive is not allowed on child or event bindings");if(!ie(t))throw Error("`live` bindings can only contain a single expression")}render(t){return t}update(t,[e]){if(e===Ct||e===Rt)return e;let i=t.element,o=t.name;if(t.type===at.PROPERTY){if(e===i[o])return Ct}else if(t.type===at.BOOLEAN_ATTRIBUTE){if(!!e===i.hasAttribute(o))return Ct}else if(t.type===at.ATTRIBUTE&&i.getAttribute(o)===e+"")return Ct;return re(t),e}});/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */var w=class extends Mt{constructor(){super(...arguments),this.assumeInteractionOn=["blur","input"],this.hasSlotController=new ae(this,"hint","label"),this.localize=new gt(this),this.title="",this.type="text",this._value=null,this.defaultValue=this.getAttribute("value")||null,this.size="m",this.appearance="outlined",this.pill=!1,this.label="",this.hint="",this.withClear=!1,this.placeholder="",this.readonly=!1,this.passwordToggle=!1,this.passwordVisible=!1,this.withoutSpinButtons=!1,this.required=!1,this.spellcheck=!0,this.withLabel=!1,this.withHint=!1}static get validators(){return[...super.validators,ao()]}get value(){return this.valueHasChanged?this._value:this._value??this.defaultValue}set value(t){this._value!==t&&(this.valueHasChanged=!0,this._value=t)}updateFormValue(t){if(t==null){this.setValue("",null);return}super.updateFormValue(t)}handleSizeChange(){se(this.localName,this.size)}handleChange(t){this.value=this.input.value,this.relayNativeEvent(t,{bubbles:!0,composed:!0})}handleClearClick(t){t.preventDefault(),this.value!==""&&(this.value="",this.updateComplete.then(()=>{this.dispatchEvent(new ro),this.dispatchEvent(new InputEvent("input",{bubbles:!0,composed:!0})),this.dispatchEvent(new Event("change",{bubbles:!0,composed:!0}))})),this.input.focus()}handleInput(){this.value=this.input.value}handleKeyDown(t){no(t,this)}handlePasswordToggle(){this.passwordVisible=!this.passwordVisible}updated(t){if(super.updated(t),t.has("value")||t.has("defaultValue")||t.has("type")){let i=["number","date","time","datetime-local"];this.input&&i.includes(this.type)&&this.value&&this.input.value!==this.value&&(this._value=this.input.value),this.customStates.set("blank",!this.value),this.updateValidity()}t.size===1&&t.has("validity")||this.updateValidity()}handleStepChange(){this.input.step=String(this.step),this.updateValidity()}focus(t){this.input.focus(t)}blur(){this.input.blur()}select(){this.input.select()}setSelectionRange(t,e,i="none"){this.input.setSelectionRange(t,e,i)}setRangeText(t,e,i,o="preserve"){let r=e??this.input.selectionStart,n=i??this.input.selectionEnd;this.input.setRangeText(t,r,n,o),this.value!==this.input.value&&(this.value=this.input.value)}showPicker(){"showPicker"in HTMLInputElement.prototype&&this.input.showPicker()}stepUp(){this.input.stepUp(),this.value!==this.input.value&&(this.value=this.input.value)}stepDown(){this.input.stepDown(),this.value!==this.input.value&&(this.value=this.input.value)}formResetCallback(){this.value=null,this.input&&(this.input.value=this.value),super.formResetCallback()}render(){let t=this.hasSlotController.test("label","withLabel"),e=this.hasSlotController.test("hint","withHint"),i=this.label?!0:!!t,o=this.hint?!0:!!e,r=this.withClear&&!this.disabled&&!this.readonly,n=(!this.didSSR||this.hasUpdated)&&r&&(typeof this.value=="number"||this.value&&this.value.length>0);return B`
      <label
        part="form-control-label label"
        class=${q({label:!0,"has-label":i})}
        for="input"
        aria-hidden=${i?"false":"true"}
      >
        <slot name="label">${this.label}</slot>
      </label>

      <div part="base input-wrapper" class="text-field">
        <slot name="start" part="start" class="start"></slot>

        <input
          part="input"
          id="input"
          class="control"
          type=${this.type==="password"&&this.passwordVisible?"text":this.type}
          title=${this.title}
          name=${_(this.name)}
          ?disabled=${this.disabled}
          ?readonly=${this.readonly}
          ?required=${this.required}
          placeholder=${_(this.placeholder)}
          minlength=${_(this.minlength)}
          maxlength=${_(this.maxlength)}
          min=${_(this.min)}
          max=${_(this.max)}
          step=${_(this.step)}
          .value=${lo(this.value??"")}
          autocapitalize=${_(this.autocapitalize)}
          autocomplete=${_(this.autocomplete)}
          autocorrect=${this.autocorrect?"on":"off"}
          ?autofocus=${this.autofocus}
          spellcheck=${this.spellcheck}
          pattern=${_(this.pattern)}
          enterkeyhint=${_(this.enterkeyhint)}
          inputmode=${_(this.inputmode)}
          aria-describedby="hint"
          @change=${this.handleChange}
          @input=${this.handleInput}
          @keydown=${this.handleKeyDown}
        />

        ${n?B`
              <button
                part="clear-button"
                class="clear"
                type="button"
                aria-label=${this.localize.term("clearEntry")}
                @click=${this.handleClearClick}
                tabindex="-1"
              >
                <slot name="clear-icon">
                  <wa-icon name="circle-xmark" library="system" variant="regular"></wa-icon>
                </slot>
              </button>
            `:""}
        ${this.passwordToggle&&!this.disabled?B`
              <button
                part="password-toggle-button"
                class="password-toggle"
                type="button"
                aria-label=${this.localize.term(this.passwordVisible?"hidePassword":"showPassword")}
                @click=${this.handlePasswordToggle}
              >
                ${this.passwordVisible?B`
                      <slot name="hide-password-icon">
                        <wa-icon name="eye-slash" library="system" variant="regular"></wa-icon>
                      </slot>
                    `:B`
                      <slot name="show-password-icon">
                        <wa-icon name="eye" library="system" variant="regular"></wa-icon>
                      </slot>
                    `}
              </button>
            `:""}

        <slot name="end" part="end" class="end"></slot>
      </div>

      <slot
        id="hint"
        part="hint"
        name="hint"
        class=${q({"has-slotted":o})}
        aria-hidden=${o?"false":"true"}
        >${this.hint}</slot
      >
    `}};w.css=[le,ne,so];w.shadowRootOptions={...Mt.shadowRootOptions,delegatesFocus:!0};a([O("input")],w.prototype,"input",2);a([p()],w.prototype,"title",2);a([p({reflect:!0})],w.prototype,"type",2);a([et()],w.prototype,"value",1);a([p({attribute:"value",reflect:!0})],w.prototype,"defaultValue",2);a([p({reflect:!0})],w.prototype,"size",2);a([D("size")],w.prototype,"handleSizeChange",1);a([p({reflect:!0})],w.prototype,"appearance",2);a([p({type:Boolean,reflect:!0})],w.prototype,"pill",2);a([p()],w.prototype,"label",2);a([p({attribute:"hint"})],w.prototype,"hint",2);a([p({attribute:"with-clear",type:Boolean})],w.prototype,"withClear",2);a([p()],w.prototype,"placeholder",2);a([p({type:Boolean,reflect:!0})],w.prototype,"readonly",2);a([p({attribute:"password-toggle",type:Boolean})],w.prototype,"passwordToggle",2);a([p({attribute:"password-visible",type:Boolean})],w.prototype,"passwordVisible",2);a([p({attribute:"without-spin-buttons",type:Boolean,reflect:!0})],w.prototype,"withoutSpinButtons",2);a([p({type:Boolean,reflect:!0})],w.prototype,"required",2);a([p()],w.prototype,"pattern",2);a([p({type:Number})],w.prototype,"minlength",2);a([p({type:Number})],w.prototype,"maxlength",2);a([p()],w.prototype,"min",2);a([p()],w.prototype,"max",2);a([p()],w.prototype,"step",2);a([p()],w.prototype,"autocapitalize",2);a([p({type:Boolean,converter:{fromAttribute:t=>!(!t||t==="off"),toAttribute:t=>t?"on":"off"}})],w.prototype,"autocorrect",2);a([p()],w.prototype,"autocomplete",2);a([p({type:Boolean})],w.prototype,"autofocus",2);a([p()],w.prototype,"enterkeyhint",2);a([p({type:Boolean,converter:{fromAttribute:t=>!(!t||t==="false"),toAttribute:t=>t?"true":"false"}})],w.prototype,"spellcheck",2);a([p()],w.prototype,"inputmode",2);a([p({attribute:"with-label",type:Boolean})],w.prototype,"withLabel",2);a([p({attribute:"with-hint",type:Boolean})],w.prototype,"withHint",2);a([D("step",{waitUntilFirstUpdate:!0})],w.prototype,"handleStepChange",1);w=a([tt("wa-input")],w);w.disableWarning?.("change-in-update");/*! Copyright 2026 Fonticons, Inc. - https://webawesome.com/license */export{ot as a,ge as b,be as c,we as d,ye as e,eo as f,Wt as g,oo as h,Zt as i,no as j,ro as k,ao as l,_ as m};
