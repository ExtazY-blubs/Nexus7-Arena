/* Nexus7 Arena • Arena Chrono. Load once, then render <n7-arena-clock>.
   v8.24: supplied kit file (N7-Arena-Chrono-Kit), unchanged. app.js mounts it in the shared site header and wires the
   saved colour (nx7_clock), the Reduce-animations switch and the n7-clock-accent event. */
(() => {
  'use strict';
  if (customElements.get('n7-arena-clock')) return;

  const zone = 'Asia/Dhaka';
  const clockFormat = new Intl.DateTimeFormat('en-US', {
    timeZone:zone, hourCycle:'h12', hour:'2-digit', minute:'2-digit', second:'2-digit'
  });
  const dates = Object.fromEntries(['en','bn'].map(lang => [lang, new Intl.DateTimeFormat(
    lang === 'bn' ? 'bn-BD' : 'en-GB',
    {timeZone:zone, weekday:'short', day:'numeric', month:'short', year:'numeric'}
  )]));
  const colors = {
    orange:['#b43c0a','#ff8148'], green:['#0d6853','#5ed7a3'], red:['#ad263f','#ff7b84'],
    blue:['#245aab','#7bb9ff'], purple:['#77439b','#cea4ff'], white:['#45474a','#fff8ec']
  };
  // Drawn as continuous strokes so every Latin numeral has the same advance width.
  const digits = [
    'M8.8 1.7H4.4Q1.7 1.7 1.7 4.8v8.6q0 3 2.7 3h4.4q2.8 0 2.8-3V4.8q0-3.1-2.8-3.1Z',
    'M2.8 5.8 7.8 1.7v14.8',
    'M1.9 5.3V4.6q0-2.9 3.2-2.9h3q3.4 0 3.4 3.1v1.1q0 1.8-2.1 3.3L2 14.3v2.1h9.6',
    'M2 1.8h9.3v1L5.7 8.4h2.5q3.3 0 3.3 3v2q0 3-3.2 3H4.9q-2.9 0-3-2.8',
    'M9.2 16.5V1.8H7.7L1.6 11v1h10.3',
    'M11.4 1.8h-9v6.8h5.7q3.3 0 3.3 3.2v1.7q0 2.9-3 2.9h-4q-2.6 0-2.6-2.5',
    'M10.9 2.1q-1.1-.5-3.2-.5-6 0-6 6.1v5.6q0 3.1 3.1 3.1h3.4q3.3 0 3.3-3.1v-2.1q0-2.9-3.1-2.9H2',
    'M1.5 1.8h10v1.5L5.3 16.4',
    'M4.8 1.7H8q3 0 3 2.7v1.4q0 2.6-3 2.6H4.8q-2.8 0-2.8-2.6V4.4q0-2.7 2.8-2.7ZM4.7 8.5H8q3.4 0 3.4 3v1.9q0 3-3.3 3H4.8q-3 0-3-3v-1.9q0-3 2.9-3Z',
    'M2.1 16q1 .5 3 .5 6.3 0 6.3-6.1V4.8q0-3.1-3.1-3.1H5q-3.3 0-3.3 3v2q0 3.2 3.2 3.2h6.2'
  ];
  const localize = (s,bn) => bn ? s.replace(/\d/g, n=>'০১২৩৪৫৬৭৮৯'[n]) : s;
  function timeParts(now) {
    const parts = Object.fromEntries(clockFormat.formatToParts(now).map(p => [p.type,p.value]));
    return {hour:parts.hour, minute:parts.minute, second:parts.second, period:parts.dayPeriod};
  }
  function face(compact) {
    const w=compact?100:152, h=compact?32:34, cx=compact?84:133, cy=h/2;
    const inkX=compact?6.8:10, inkY=compact?9:6.6, scale=compact?.78:1.15;
    const labelX=compact?63:99, radius=compact?12:13.2;
    const outline='M8 .7H'+(w-8)+'Q'+(w-.7)+' .7 '+(w-.7)+' 8V'+(h-8)+'Q'+(w-.7)+' '+(h-.7)+' '+(w-8)+' '+(h-.7)+'H6L.7 '+(h-6)+'V8Q.7 .7 8 .7Z';
    const ticks = Array.from({length:60},(_,i)=>{
      const major=i%5===0, outer=radius, inner=outer-(major?1.65:.72);
      return '<path transform="rotate('+i*6+')" d="M0 '+(-inner)+'V'+(-outer)+'" stroke="var(--marks)" stroke-width="'+(major?.7:.36)+'"/>';
    }).join('');
    return `<svg class="plate" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">
      <defs><linearGradient id="enamel" x2=".25" y2="1" gradientUnits="objectBoundingBox">
        <stop stop-color="var(--top)"/><stop offset="1" stop-color="var(--bottom)"/></linearGradient></defs>
      <path d="${outline}" fill="url(#enamel)" stroke="var(--edge)" stroke-width="1"/>
      <path d="M8 2.1H${w-8}" stroke="var(--highlight)" stroke-width=".65"/>
      <path d="M2.5 ${h-6.8}l4.2 4.2h${compact?8:13}" fill="none" stroke="var(--accent)" stroke-width="1.1"/>
      <g transform="translate(${inkX} ${inkY}) scale(${scale})">
        ${[0,15,35,50].map((x,i)=>`<g transform="translate(${x} 0)"><g class="num" data-digit="${i}">
          <path fill="none" stroke="var(--ink)" stroke-width="2.7" stroke-linejoin="round" stroke-linecap="square"/>
          <text x="6.3" y="15.4" text-anchor="middle" font-size="19" fill="var(--ink)" font-family="'Hind Siliguri','Noto Sans Bengali',sans-serif" font-weight="700"></text></g></g>`).join('')}
        <g fill="var(--accent)"><circle cx="30.7" cy="6" r="1.35"/><circle cx="30.7" cy="12" r="1.35"/></g>
      </g>
      <g font-family="Arial,sans-serif" text-anchor="middle">
        <text class="period" x="${labelX}" y="${compact?18.7:15.2}" fill="var(--ink)" font-weight="700" font-size="${compact?8.1:8.7}" letter-spacing=".3"></text>
        ${compact?'':`<text class="city" x="${labelX}" y="24.1" fill="var(--sub)" font-size="6" font-weight="700" letter-spacing=".7"></text>`}
      </g>
      <g transform="translate(${cx} ${cy})">
        <circle r="${radius+1.35}" fill="var(--well)" stroke="var(--edge)" stroke-width=".55"/>
        ${ticks}
        <circle r="${radius-3.2}" fill="none" stroke="var(--track)" stroke-width="1.12"/>
        <circle class="arc" r="${radius-3.2}" fill="none" stroke="var(--accent)" stroke-width="1.12" pathLength="60" stroke-dasharray="0 60" transform="rotate(-90)"/>
        <g class="needle"><circle cy="${-(radius-3.2)}" r="1.28" fill="var(--accent)"/></g>
        <text class="seconds" y=".45" fill="var(--ink)" text-anchor="middle" dominant-baseline="central" font-family="Arial,'Noto Sans Bengali',sans-serif" font-size="${compact?9.1:10.7}" font-weight="700" style="font-variant-numeric:tabular-nums"></text>
      </g></svg>`;
  }
  const css = `
    :host{display:inline-block;vertical-align:middle;width:var(--n7-clock-width,152px);max-width:100%;min-width:0;flex:0 1 var(--n7-clock-width,152px);line-height:1}
    @media(max-width:700px){:host{width:var(--n7-clock-width,100px);flex-basis:var(--n7-clock-width,100px)}}
    :host([hidden]){display:none}
    .shell{--top:#fffdf8;--bottom:#e5e3d9;--ink:#20221f;--edge:#b7b7aa;--sub:#54584f;--well:#f6f3e9;--track:#d3cfc0;--marks:#687064;--highlight:#fff;--accent:var(--day-accent);position:relative}
    .shell.dark{--top:#292e30;--bottom:#161b1e;--ink:#fff8ea;--edge:#575d59;--sub:#c4c5b8;--well:#151a1c;--track:#3e4340;--marks:#abb2a6;--highlight:#687069;--accent:var(--night-accent)}
    .face,.trigger{position:relative;display:block;width:100%;line-height:0}.trigger{position:absolute;inset:0;min-height:44px;top:50%;height:100%;transform:translateY(-50%);padding:0;background:transparent;color:inherit;border:0;border-radius:6px;cursor:pointer;z-index:1}.trigger:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
    .plate{display:block;width:100%;height:auto;overflow:visible}
    .num.turn{animation:turn .32s cubic-bezier(.16,.74,.29,1)}.num{transform-origin:6px 9px;transform-box:view-box}
    .needle{transition:transform .20s cubic-bezier(.2,.78,.29,1)}.arc{transition:stroke-dasharray .2s ease-out}
    .still .needle,.still .arc{transition:none}.still .num{animation:none}
    @keyframes turn{from{transform:translateY(-2px) scaleY(.55);opacity:.45}to{transform:none;opacity:1}}
    @media(prefers-reduced-motion:reduce){.needle,.arc{transition:none}.num.turn{animation:none}}
    .card{position:fixed;z-index:2147483646;inset:auto;max-width:calc(100vw - 20px);box-sizing:border-box;width:212px;margin:0;padding:14px;background:var(--top);color:var(--ink);border:1px solid var(--edge);border-radius:10px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px #0002}
    .card[hidden],.trigger[hidden]{display:none}.card strong{display:block;font-size:15px}.card p{margin:3px 0 12px}.swatches{display:flex;justify-content:space-between}.swatches button{box-sizing:border-box;width:29px;height:32px;border:0;display:grid;place-content:center;padding:0;background:transparent;cursor:pointer;border-radius:5px}
    .swatches button::before{content:"";width:16px;height:16px;border-radius:50%;background:var(--swatch);box-shadow:0 0 0 1px var(--edge)}
    .swatches button[aria-pressed=true]::before{outline:1.5px solid var(--ink);outline-offset:3px}
    .swatches button:focus-visible{outline:2px solid var(--ink)}
  `;
  class ArenaClock extends HTMLElement {
    static get observedAttributes(){return ['accent','theme','lang','reduced-motion','display-only']}
    constructor() {
      super();
      const root=this.attachShadow({mode:'open'});
      root.innerHTML=`<style>${css}</style><div class="shell"><div class="face"></div><button type="button" class="trigger" aria-expanded="false" aria-controls="info"></button><div class="card" popover="manual" id="info" hidden><strong></strong><p></p><div class="swatches" role="group"></div></div></div>`;
      const get=s=>root.querySelector(s);
      this.shell=get('.shell');this.face=get('.face');this.trigger=get('.trigger');this.card=get('.card');
      this.swatches=get('.swatches');this.date=get('.card p');this.titleEl=get('.card strong');
      this.system=matchMedia('(prefers-color-scheme: dark)');
      this.motion=matchMedia('(prefers-reduced-motion: reduce)');
      this.tick=()=>this.draw(false);
      this.configure=()=>this.setup();
      this.closeOutside=e=>{if(!e.composedPath().includes(this))this.closeCard()};
      this.keys=e=>{if(e.key==='Escape'&&!this.card.hidden){this.closeCard();this.trigger.focus()}};
      this.position=()=>{if(!this.card.hidden)this.positionCard()};
      this.ro=new ResizeObserver(()=>this.setup());
      this.observer=new MutationObserver(this.configure);
      this.trigger.onclick=()=>this.card.hidden?this.openCard():this.closeCard();
      for (const [key,pair] of Object.entries(colors)) {
        const b=document.createElement('button');b.type='button';b.dataset.key=key;b.style.setProperty('--swatch',pair[1]);
        b.onclick=()=>{this.setAttribute('accent',key);this.dispatchEvent(new CustomEvent('n7-clock-accent',{detail:{accent:key},bubbles:true,composed:true}))};
        this.swatches.append(b);
      }
    }
    connectedCallback(){
      this.observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','lang','class']});
      this.ro.observe(this);this.system.addEventListener('change',this.configure);this.motion.addEventListener('change',this.configure);
      document.addEventListener('visibilitychange',this.configure);this.setup();
    }
    disconnectedCallback(){
      clearTimeout(this.timer);this.closeCard();this.observer.disconnect();this.ro.disconnect();
      this.system.removeEventListener('change',this.configure);this.motion.removeEventListener('change',this.configure);
      document.removeEventListener('visibilitychange',this.configure);
    }
    attributeChangedCallback(){if(this.isConnected)this.setup()}
    setup(){
      const html=document.documentElement;
      const theme=[this.getAttribute('theme'),html.dataset.theme,html.classList.contains('dark')?'dark':html.classList.contains('light')?'light':''].find(v=>v==='light'||v==='dark');
      const dark=theme?theme==='dark':this.system.matches;
      this.bn=(this.lang||html.lang||'en').toLowerCase().startsWith('bn');
      const key=Object.hasOwn(colors,this.getAttribute('accent'))?this.getAttribute('accent'):'orange';
      this.shell.style.setProperty('--day-accent',colors[key][0]);this.shell.style.setProperty('--night-accent',colors[key][1]);
      this.shell.classList.toggle('dark',dark);this.still=this.motion.matches||this.hasAttribute('reduced-motion');
      this.shell.classList.toggle('still',this.still);
      const compact=this.offsetWidth<131;
      if(this.compact!==compact){this.compact=compact;this.face.innerHTML=face(compact);this.last='';this.nodes=[...this.face.querySelectorAll('.num')]}
      this.trigger.hidden=this.hasAttribute('display-only');
      if(this.trigger.hidden)this.closeCard();
      this.trigger.setAttribute('aria-label',this.bn?'ঢাকার সময়, তারিখ ও ঘড়ির রং':'Dhaka time, date and clock colour');
      this.face.setAttribute('role','timer');this.face.setAttribute('aria-live','off');
      this.swatches.setAttribute('aria-label',this.bn?'ঘড়ির রং':'Clock colour');
      const names=['কমলা','সবুজ','লাল','নীল','বেগুনি','সাদা'];
      [...this.swatches.children].forEach((b,i)=>{b.setAttribute('aria-pressed',String(b.dataset.key===key));b.setAttribute('aria-label',this.bn?names[i]:b.dataset.key)});
      this.draw(true);this.position();
    }
    draw(reset){
      clearTimeout(this.timer);
      if(!this.isConnected||document.hidden)return;
      const now=new Date(),p=timeParts(now),v=p.hour+p.minute,lang=this.bn?'bn':'en';
      const s=Number(p.second);
      this.nodes.forEach((g,i)=>{
        const value=v[i];
        if(!reset&&value===this.last[i])return;
        g.firstElementChild.setAttribute('d',this.bn?'':digits[Number(value)]);
        g.lastElementChild.textContent=this.bn?localize(value,true):'';
        g.classList.remove('turn');
        if(!reset&&!this.still&&this.last){g.getBoundingClientRect();g.classList.add('turn')}
      });
      this.last=v;
      const txt=(sel,val)=>{const el=this.face.querySelector(sel);if(el&&el.textContent!==val)el.textContent=val};
      txt('.period',p.period);txt('.city',this.bn?'ঢাকা':'DHAKA');txt('.seconds',localize(p.second,this.bn));
      const needle=this.face.querySelector('.needle'),arc=this.face.querySelector('.arc');
      if(reset||this.prevS===undefined||s!==(this.prevS+1)%60){this.angle=s*6;needle.style.transition='none'}
      else{this.angle+=6;needle.style.removeProperty('transition')}
      needle.style.transform='rotate('+this.angle+'deg)';
      arc.style.transition=(s===0||reset)?'none':'';
      arc.setAttribute('stroke-dasharray',s+' '+(60-s));this.prevS=s;
      const date=dates[lang].format(now),time=localize(p.hour+':'+p.minute+':'+p.second,this.bn)+' '+p.period;
      const caption=(this.bn?'ঢাকা':'Dhaka')+' · '+time;
      this.face.setAttribute('aria-label',caption+', '+date);
      this.titleEl.textContent=caption;if(this.date.textContent!==date)this.date.textContent=date;
      this.timer=setTimeout(this.tick,1000-Date.now()%1000+8);
    }
    positionCard(){
      const box=this.getBoundingClientRect(),panel=this.card.getBoundingClientRect();
      this.card.style.left=Math.max(8,Math.min(innerWidth-panel.width-8,box.right-panel.width))+'px';
      const y=box.bottom+9+panel.height<=innerHeight?box.bottom+9:Math.max(8,box.top-panel.height-9);
      this.card.style.top=y+'px';
    }
    openCard(){
      this.card.hidden=false;if(this.card.showPopover)this.card.showPopover();
      this.trigger.setAttribute('aria-expanded','true');this.positionCard();
      document.addEventListener('pointerdown',this.closeOutside,true);document.addEventListener('keydown',this.keys);
      window.addEventListener('resize',this.position);window.addEventListener('scroll',this.position,true);
    }
    closeCard(){
      if(this.card.hidden)return;
      if(this.card.hidePopover)this.card.hidePopover();
      this.card.hidden=true;this.trigger.setAttribute('aria-expanded','false');
      document.removeEventListener('pointerdown',this.closeOutside,true);document.removeEventListener('keydown',this.keys);
      window.removeEventListener('resize',this.position);window.removeEventListener('scroll',this.position,true);
    }
  }
  customElements.define('n7-arena-clock',ArenaClock);
})();
