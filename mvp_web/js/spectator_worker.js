/* Experimental spectator only: canonical HUD day driver, unrendered, on a worker. */
'use strict';
self.window = self;
const noop = () => {};
const box = () => ({left:0, top:0, width:1280, height:720});
const ctx = new Proxy({measureText:()=>({width:0}),createRadialGradient:()=>({addColorStop:noop})},
  {get:(o,k)=>k in o?o[k]:noop});
const parent = {style:{},addEventListener:noop,getBoundingClientRect:box,querySelectorAll:()=>[]};
const stub = (id='')=>({id,parentElement:parent,style:{},dataset:{},children:[],hidden:true,clientWidth:1280,clientHeight:720,
  classList:{add:noop,remove:noop,toggle:noop,contains:()=>false},closest:()=>null,contains:()=>false,
  getContext:()=>ctx,querySelector:()=>null,querySelectorAll:()=>[],getBoundingClientRect:box,
  setAttribute:noop,getAttribute:()=>null,addEventListener:noop,removeEventListener:noop,appendChild:noop,append:noop});
const els = new Map(), storage = new Map();
// This adapter never loads assets, starts the HUD clock, or reads user saves.
self.document = {body:stub(),fullscreenElement:null,createElement:stub,querySelector:()=>null,querySelectorAll:()=>[],
  addEventListener:noop,removeEventListener:noop,
  getElementById(id){if(!els.has(id))els.set(id,stub(id));return els.get(id);}};
self.localStorage = {getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
self.Audio = class { constructor(){this.paused=true;this.volume=0;} addEventListener(){} play(){return Promise.resolve();} pause(){} };
self.Image = class {};
importScripts('../data/balance_config_v5.js','../data/provinces_v5_meta.js','../data/provinces_v5_png.js',
  '../data/atlas_v5.js','../data/events_v5_108.js','audio_sfx.js','sim_engine.js','emergency_mobilization.js','actors_combat.js',
  'events_engine.js','map_renderer.js','war_ledger.js','ui_hud.js');

let ctrl, timer, speed=0, seq=0, blocked=false;
const previous={towns:new Map(), units:new Map(), camps:new Map()};
function diff(kind, records) {
  const cache=previous[kind], adds=[], removed=[], alive=new Set();
  for(const row of records){const id=row[0]; alive.add(id);const sig=JSON.stringify(row);
    if(cache.get(id)!==sig){cache.set(id,sig); adds.push(row);}
  }
  for(const id of cache.keys()){if(!alive.has(id)){cache.delete(id);removed.push(id);}}
  return {adds,removed};
}
function snapshot(elapsed=0) {
  const {sim,actorsMgr}=ctrl;
  const rows=(x)=>Array.isArray(x)&&x.length>=2;
  const towns=sim.settlements.filter(s=>!s.is_reserved_slot&&rows(s.pos_px))
    .map(s=>[s.id,s.pos_px[0],s.pos_px[1],s.name,s.tier,s.households,s.owner]);
  const units=actorsMgr.actors.filter(a=>a.hp>0).flatMap(a=>{
    const p=sim.provById.get(a.provId)?.centroid_px;
    return rows(p)?[[a.id,p[0],p[1],a.name,a.hp,a.faction,a.role]]:[];
  });
  const camps=sim.nomadCamps.filter(s=>!s.cleared&&!s.migrating&&rows(s.pos_px))
    .map(s=>[s.id,s.pos_px[0],s.pos_px[1],s.name,s.tier,s.troops,'di_tribes']);
  postMessage({type:'snapshot',seq:++seq, day:sim.day,totalDays:sim.totalDays,year:sim.year,
    season:sim.seasonIndex, width:ctrl.renderer.worldW,height:ctrl.renderer.worldH, speed, blocked,
    computeMs:elapsed, flood:sim.floodActive, battles:actorsMgr.combats.length,events:sim.events.slice(0,6),
    towns:diff('towns',towns),units:diff('units',units),camps:diff('camps',camps)});
}
function schedule(delay){clearTimeout(timer);if(speed>0&&!blocked)timer=setTimeout(step,delay);}
function setSpeed(next){
  speed=[0,1,2,4].includes(next)?next:0;ctrl.sim.setSpeed(speed);
  schedule(ctrl.getMsPerDay(speed));
  postMessage({type:'speed',speed,blocked});
}
function step(){
  const t=performance.now(), r=ctrl.advanceOneDay({suppressSeasonAudio:true,animateActorMotion:true});
  const dt=performance.now()-t;
  if(r.stopped||!r.advanced){blocked=true;speed=0;ctrl.sim.setSpeed(0);}
  snapshot(dt);
  if(speed)schedule(Math.max(1,ctrl.getMsPerDay(speed)-dt));
}
onmessage=({data:m})=>{
  try{
    if(m.type==='init'&&!ctrl){let seed=(Number(m.seed)>>>0)||20261206;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32};
      Math.random=rand;
      ctrl=HedongHUD.createGameController('farm','normal','spectator');
      ctrl.sim.randomSource=rand; ctrl.sim.setSpeed(0);snapshot();
    } else if(ctrl&&m.type==='speed'&&!blocked)setSpeed(m.value);
    else if(ctrl&&m.type==='step'&&!blocked&&speed===0)step();
  } catch(e){speed=0;blocked=true;clearTimeout(timer);postMessage({type:'failure',message:e.message});}
};
