(() => {
  'use strict';
  const el=id=>document.getElementById(id), canvas=el('map'), ctx=canvas.getContext('2d');
  const map={towns:new Map(),units:new Map(),camps:new Map()};
  const relief=new Image();relief.src='assets/hedong_v5_base_relief.webp';
  const cam={x:0,y:0,z:1};let fit=1,w=1,h=1,current,selected=null,drag=null,seq=0,ready=false,dirty=true;
  const frames=[],days=[]; let last=performance.now(), prevRender=0;
  const params=new URLSearchParams(location.search), smoke=params.has('smoke');
  let worker;
  const buttons=[...document.querySelectorAll('[data-speed]')];
  const fail=(msg)=>{el('clock').textContent='后台观战未能启动';el('status').textContent=msg;document.body.dataset.test='failed';
    [...buttons,el('step')].forEach(b=>b.disabled=true);worker?.terminate();};
  [...buttons,el('step')].forEach(b=>b.disabled=true);
  try{worker=new Worker('js/spectator_worker.js');}
  catch{fail('此打开方式不允许后台线程。请通过游戏的本地 HTTP 启动方式打开实验页，或返回原观战。');return;}
  let startup=setTimeout(()=>fail('后台初始化超时。可返回原观战。'),20000);
  worker.onerror=()=>fail('后台脚本无法加载。请通过本地 HTTP 打开实验页，或返回原观战。');
  function setButtons(speed,blocked){for(const b of buttons){b.setAttribute('aria-pressed',String(Number(b.dataset.speed)===speed));b.disabled=blocked;}el('step').disabled=speed!==0||blocked;}
  for(const b of buttons)b.onclick=()=>worker.postMessage({type:'speed',value:Number(b.dataset.speed)});
  el('step').onclick=()=>worker.postMessage({type:'step'});
  worker.onmessage=({data:m})=>{
    if(m.type==='failure'){fail('后台结算中断：'+m.message);return;}
    if(m.type==='speed'){setButtons(m.speed,m.blocked);return;}
    if(m.type!=='snapshot'||m.seq<=seq)return;
    clearTimeout(startup);seq=m.seq;
    if(!ready){ready=true;cam.x=m.width/2;cam.y=m.height/2;document.body.dataset.test='ready';}
    for(const k of Object.keys(map)){for(const id of m[k].removed)map[k].delete(id);for(const row of m[k].adds)map[k].set(row[0],row);}
    current=m;dirty=true;
    const now=performance.now();days.push([now,m.totalDays]);while(days.length>2&&days[1][0]<now-3000)days.shift();
    setButtons(m.speed,m.blocked);
    el('clock').textContent='第 '+m.year+' 年 · '+'春夏秋冬'[m.season]+' · 第 '+m.day+' 日';
    el('status').textContent=m.blocked?'碰到需要人工处理的事件，推演已停；正式存档未动。':
      '战斗 '+m.battles+' 场'+(m.flood?' · 汛期':'')+' · 滚轮缩放、拖动地图、点选查看';
    el('events').replaceChildren(...m.events.map(s=>{const p=document.createElement('p');p.textContent=s;return p;}));
    if(smoke){if(seq<14)worker.postMessage({type:'step'});else document.body.dataset.test='14-ticks-ok';}
  };
  worker.postMessage({type:'init',seed:Number(params.get('seed'))||20261206});
  relief.onload=()=>{dirty=true;};
  window.addEventListener('pagehide',()=>worker.terminate(),{once:true});
  function resize(){w=canvas.clientWidth||1;h=canvas.clientHeight||1;const d=Math.min(devicePixelRatio||1,2);
    canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);ctx.setTransform(d,0,0,d,0,0);dirty=true;
  }
  new ResizeObserver(resize).observe(canvas);resize();
  function draw(){
    ctx.clearRect(0,0,w,h);if(!current)return;
    fit=Math.min(w/current.width,h/current.height)*cam.z;
    const left=w/2-cam.x*fit,top=h/2-cam.y*fit;
    if(relief.complete&&relief.naturalWidth)ctx.drawImage(relief,left,top,current.width*fit,current.height*fit);
    ctx.font='12px system-ui';
    for(const [kind,group] of Object.entries(map))for(const row of group.values()){
      const [id,x,y,name,tier,count]=row,px=left+x*fit,py=top+y*fit;
      if(px<-60||px>w+60||py<-25||py>h+25)continue;
      const r=kind==='units'?3:Math.min(8,3+tier);
      ctx.fillStyle=kind==='towns'?'#e0bc75':kind==='camps'?'#ee8660':'#bf3032';
      ctx.beginPath();ctx.arc(px,py,r,0,Math.PI*2);ctx.fill();
      if(id===selected||(kind!=='units'&&(cam.z>=1.6||tier>=4))){
        ctx.strokeStyle='#1b1814';ctx.lineWidth=3;const label=id===selected?name+' · '+(kind==='units'?tier:count):name;
        ctx.strokeText(label,px+7,py-4);ctx.fillStyle='#fff0ce';ctx.fillText(label,px+7,py-4);
        if(id===selected)el('selection').textContent=label;
      }
    }
  }
  function animate(now){
    const interval=now-last;last=now;frames.push(interval);if(frames.length>120)frames.shift();
    if(dirty){dirty=false;draw();}
    if(current&&now-prevRender>500){prevRender=now;const sorted=frames.slice().sort((a,b)=>a-b),
      avgGoal=days[0], dps=avgGoal&&(now-avgGoal[0])>1000?((current.totalDays-avgGoal[1])*1000/(now-avgGoal[0])).toFixed(1):'—';
      el('perf').textContent='上一日结算 '+current.computeMs.toFixed(1)+' ms · 推进 '+dps+' 日/秒 · 近 120 帧间隔 P95 '+(sorted[Math.floor(sorted.length*.95)]||0).toFixed(1)+' ms';
    }
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
  canvas.addEventListener('wheel',e=>{e.preventDefault();if(!current)return;
    const x=e.offsetX-w/2,y=e.offsetY-h/2, before=fit;
    cam.z=Math.max(.7,Math.min(12,cam.z*Math.exp(-e.deltaY*.001)));
    const after=Math.min(w/current.width,h/current.height)*cam.z;
    cam.x+=x/before-x/after;cam.y+=y/before-y/after;dirty=true;
  },{passive:false});
  canvas.addEventListener('pointerdown',e=>{canvas.setPointerCapture(e.pointerId);drag={x:e.offsetX,y:e.offsetY,dx:0,dy:0};});
  canvas.addEventListener('pointermove',e=>{if(!drag)return;const dx=e.offsetX-drag.x,dy=e.offsetY-drag.y;
    cam.x-=dx/fit;cam.y-=dy/fit;drag.x=e.offsetX;drag.y=e.offsetY;drag.dx+=Math.abs(dx);drag.dy+=Math.abs(dy);dirty=true;});
  canvas.addEventListener('pointercancel',()=>{drag=null;});
  canvas.addEventListener('pointerup',e=>{if(drag&&drag.dx+drag.dy<6){
    let best=13;selected=null;for(const group of Object.values(map))for(const row of group.values()){
      const d=Math.hypot((row[1]-cam.x)*fit+w/2-e.offsetX,(row[2]-cam.y)*fit+h/2-e.offsetY);if(d<best){best=d;selected=row[0];}}
    if(!selected)el('selection').textContent='';}drag=null;dirty=true;});
})();