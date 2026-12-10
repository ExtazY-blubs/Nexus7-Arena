/* v8.23 Court Tab motion renderer, from the owner's N7 Court Tab kit. Paints the active tab's outline, exterior glow and
   rear-shoulder light strands for the phone bottom bar; app.js mounts it. Links own navigation.
   v8.26 (owner): the outline stays solid like the "7" of the logo (it no longer fades out down the shoulders); the faint
   light trail follows behind the move: moving right it trails on the left, moving left it trails on the right. */
/* Flat Court Tab motion. This layer only paints; the site's links own navigation.
   Usage: const fx = N7CourtMotion.mount(layer, fiveLinks, activeIndex);
          fx.select(nextIndex); fx.refresh(); fx.destroy(); */
(() => {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  let serial = 0;
  const clamp = (v, lo=0, hi=1) => Math.max(lo, Math.min(hi, v));
  const ease = value => {const t=clamp(value);return t*t*t*(t*(t*6-15)+10)};
  const blend = (a,b,t) => a+(b-a)*t;
  const n = v => Math.round(v*100)/100;
  function mount(layer, targets, initial=0, options={}) {
    const tabs=Array.from(targets);
    if(!layer||!tabs.length||!tabs[initial])throw new Error('Pass an overlay, ordered destination tabs and a valid initial index.');
    const id='n7court'+(++serial);
    const svg=document.createElementNS(NS,'svg');
    svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
    Object.assign(svg.style,{width:'100%',height:'100%',display:'block',overflow:'visible',pointerEvents:'none'});
    svg.innerHTML=`
    <defs>
      <linearGradient id="${id}ink" x2="0" y2="1"><stop stop-color="currentColor"/><stop offset=".62" stop-color="currentColor"/><stop offset=".9" stop-color="currentColor" stop-opacity=".78"/><stop offset="1" stop-color="currentColor" stop-opacity=".45"/></linearGradient>
      <linearGradient id="${id}trail" gradientUnits="userSpaceOnUse"><stop stop-color="currentColor" stop-opacity="0"/><stop offset=".37" stop-color="currentColor" stop-opacity=".21"/><stop offset=".76" stop-color="currentColor" stop-opacity=".67"/><stop offset="1" stop-color="currentColor" stop-opacity=".94"/></linearGradient>
      
      <filter id="${id}blur" x="-35%" y="-45%" width="170%" height="190%"><feGaussianBlur/></filter>
      <mask id="${id}outer" maskUnits="userSpaceOnUse" x="-30%" y="-50%" width="160%" height="200%"><path class="band" fill="none" stroke="white"/><path id="${id}silhouette" class="interior" fill="black"/></mask>
      <mask id="${id}exterior" maskUnits="userSpaceOnUse" x="-20%" y="-35%" width="140%" height="160%">
        <rect x="-20%" y="-35%" width="140%" height="160%" fill="white"/>
        <use href="#${id}silhouette" fill="black"/>
      </mask>
    </defs>
      <g class="streaks" mask="url(#${id}exterior)" fill="none" stroke-linecap="round" stroke="url(#${id}trail)">
        <path class="thread"/><path class="thread"/><path class="thread"/>
      </g>
    <g mask="url(#${id}outer)" opacity=".20"><path class="halo" filter="url(#${id}blur)" fill="none" stroke="url(#${id}ink)"/></g>
    <path class="crown" fill="none" stroke="url(#${id}ink)" stroke-linecap="round" stroke-linejoin="round"/>`;
    layer.prepend(svg);
    const get=s=>svg.querySelector(s),crown=get('.crown'),halo=get('.halo'),band=get('.band'),interior=get('.interior'),streaks=get('.streaks'),threads=Array.from(streaks.children),fade=get('#'+id+'trail'),blur=get('#'+id+'blur feGaussianBlur');
    const fades=threads.map((thread,i)=>{
      const gradient=fade.cloneNode(true);
      gradient.id=id+'streak'+i;
      fade.parentNode.append(gradient);
      thread.setAttribute('stroke','url(#'+gradient.id+')');
      return gradient;
    });
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    let ix=initial,w,h,centres=[],step,half,frame=0,run=null,current=null,disposed=false;
    function measure(){
      const box=layer.getBoundingClientRect();w=box.width;h=box.height;
      if(!w||!h)return false;
      centres=tabs.map(tab=>{const r=tab.getBoundingClientRect();return r.left+r.width/2-box.left});
      const gaps=centres.slice(1).map((v,i)=>Math.abs(v-centres[i])).sort((a,b)=>a-b);
      step=gaps.length?gaps[Math.floor(gaps.length/2)]:h*1.45;
      half=Math.min(h*.98,step*.71);
      svg.setAttribute('viewBox','0 0 '+w+' '+h);
      band.setAttribute('stroke-width',h*.4); // 0.2h outward, with the inside removed by the mask.
      halo.setAttribute('stroke-width',h*.105);
      blur.setAttribute('stdDeviation',h*.046);
      crown.setAttribute('stroke-width',Math.max(2,h*.03));
      return true;
    }
    // Three horizontal filaments start at points ON the trailing shoulder.
    // Each point is evaluated on the actual cubic, so no strand can start inside the tab.
    const strands=[
      {u:.075, length:1, width:.038, alpha:.55},
      {u:.163, length:.77, width:.023, alpha:.35},
      {u:.25, length:.54, width:.014, alpha:.24}
    ];
    function cubic(a,b,c,d,t){
      const v=1-t;return v*v*v*a+3*v*v*t*b+3*v*t*t*c+t*t*t*d;
    }
    function paint(leftCentre,rightCentre,wakeLength,dir,strength){
      current={leftCentre,rightCentre};
      const top=.055*h,bottom=.965*h;
      // Shorten the outer shoulder at the final tab so the arc stays within the rounded rail.
      const lo=clamp(leftCentre-half,h*.14,w-h*.14),hi=clamp(rightCentre+half,h*.14,w-h*.14);
      // v8.26.6 the top of the outline stays centred on the tab: only the side cut short by the rail's end gets a steeper
      // shoulder (one shared shoulder pulled the whole top off-centre on the last tab, e.g. "Log in" / "Account").
      const flat=half*.37,minSh=h*.12;
      const a=Math.max(lo+minSh,Math.min(leftCentre-flat,hi-minSh)),b=Math.min(hi-minSh,Math.max(rightCentre+flat,a));
      const sl=Math.min(half*.63,a-lo),sr=Math.min(half*.63,hi-b);
      const path=`M ${n(lo)} ${n(bottom)} C ${n(lo+sl*.36)} ${n(bottom-h*.045)} ${n(lo+sl*.27)} ${n(top)} ${n(a)} ${n(top)} L ${n(b)} ${n(top)} C ${n(hi-sr*.27)} ${n(top)} ${n(hi-sr*.36)} ${n(bottom-h*.045)} ${n(hi)} ${n(bottom)}`;
      for(const p of [crown,halo,band])p.setAttribute('d',path);
      interior.setAttribute('d',path+' Z');
      if(strength<.001||wakeLength<.3){
        streaks.setAttribute('opacity','0');return;
      }
      const root=dir>0?a:b,heel=dir>0?lo:hi;
      const shoulder=dir>0?sl:sr,shoulderCtrl1=heel+dir*shoulder*.27,shoulderCtrl2=heel+dir*shoulder*.36;
      for(const [i,thread] of threads.entries()){
        const f=strands[i],u=f.u;
        const x=cubic(root,shoulderCtrl1,shoulderCtrl2,heel,u);
        const y=cubic(top,top,bottom-h*.045,bottom,u);
        const length=wakeLength*f.length;
        // The endpoint is directly to the rear at the same elevation. A small
        // upward bow fans out the strands; there is no fill or vertical shadow offset.
        const bow=Math.min(h*.025,length*.025);
        const end=x-dir*length,gradient=fades[i];
        gradient.setAttribute('x1',n(end));gradient.setAttribute('x2',n(x));
        gradient.setAttribute('y1','0');gradient.setAttribute('y2','0');
        thread.setAttribute('d',`M ${n(x)} ${n(y)} C ${n(x-dir*.18*length)} ${n(y)} ${n(x-dir*.50*length)} ${n(y-bow)} ${n(end)} ${n(y-bow*.36)}`);
        thread.setAttribute('stroke-width',n(Math.max(.7,h*f.width)));
        thread.setAttribute('opacity',f.alpha);
      }
      streaks.setAttribute('opacity',n(strength));
    }
    function stop(){cancelAnimationFrame(frame);frame=0;run=null}
    function settle(){stop();if(w&&h)paint(centres[ix],centres[ix],0,1,0)}
    // v8.26: the bar can change width while the outline is moving (an in-place page switch changes the page's layout);
    // the move then continues towards the re-measured tab instead of jumping to the end.
    function refresh(){
      if(disposed)return;
      const before=run&&centres?centres.slice():null;
      if(!measure())return;
      if(run&&before&&before.length>1){
        const remap=(x)=>{let i=0;while(i<before.length-2&&x>before[i+1])i++;const a=before[i],b=before[i+1],t=(x-a)/((b-a)||1);return centres[i]+t*(centres[i+1]-centres[i])};
        run.from={...run.from,leftCentre:remap(run.from.leftCentre),rightCentre:remap(run.from.rightCentre)};run.dest=centres[ix];
        return;
      }
      settle();
    }
    function advance(now){
      if(!run||disposed)return;
      const {start,duration,from,dest,dir,lag}=run;
      const p=clamp((now-start)/duration),front=ease(p/(1-lag)),back=ease((p-lag)/(1-lag));
      const left=blend(from.leftCentre,dest,dir>0?back:front),right=blend(from.rightCentre,dest,dir>0?front:back);
      // Trace only the distance the rear shoulder actually traversed in the last
      // 135 ms of this move. Starting a reverse move clears the previous wake.
      const rearStart=dir>0?from.leftCentre:from.rightCentre;
      const rearNow=dir>0?Math.min(left,right):Math.max(left,right);
      const rearThen=blend(rearStart,dest,ease((p-135/duration-lag)/(1-lag)));
      const wakeLength=clamp((rearNow-rearThen)*dir,0,1.5*step);
      const strength=ease(p/.15)*(1-ease((p-.68)/.32));
      paint(Math.min(left,right),Math.max(left,right),wakeLength,dir,strength);
      if(p<1)frame=requestAnimationFrame(advance);else settle();
    }
    function select(next,animate=true){
      if(disposed||!Number.isInteger(next)||!tabs[next])return;
      if(next===ix&&animate)return;
      ix=next;
      if(!w||!h){refresh();return}
      if(!animate||!current||reduced.matches||options.reduceMotion?.()||document.hidden){settle();return}
      const dest=centres[ix],from={...current},delta=dest-(from.leftCentre+from.rightCentre)/2;
      if(Math.abs(delta)<.5){settle();return}
      stop();
      const distance=clamp(Math.abs(delta)/Math.max(step,1),1,4);
      run={start:performance.now(),duration:270+110*distance,from,dest,dir:Math.sign(delta),lag:.07+.015*distance};
      advance(run.start);
    }
    function visibility(){if(document.hidden)settle();else refresh()}
    const ro=new ResizeObserver(refresh);ro.observe(layer);tabs.forEach(tab=>ro.observe(tab));
    reduced.addEventListener('change',refresh);
    document.addEventListener('visibilitychange',visibility);window.addEventListener('pageshow',refresh);refresh();
    return {select,refresh,destroy(){disposed=true;stop();ro.disconnect();reduced.removeEventListener('change',refresh);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pageshow',refresh);svg.remove()}};
  }
  window.N7CourtMotion={mount};
})();
