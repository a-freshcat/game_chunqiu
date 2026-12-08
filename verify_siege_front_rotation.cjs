
const assert=require('node:assert/strict');
const {loadHeadlessHud,loadGameScripts}=require('./regression/headless');
loadHeadlessHud();loadGameScripts(['js/war_ledger.js']);
function game(attack=465, defenders=251, side=true){
 const {sim,actorsMgr:a}=HedongHUD.createGameController('farm','normal','spectator');
 sim.randomSource=()=>.5;
 const t=sim.settlementById.get('town_geng'), tile=t.anchor_id;
 const fs=a.getSettlementAssaultFronts(t).filter(f=>f.pass);
 assert.ok(fs.length>=2,'Geng must have real distinct ingress points');
 const actor=(id,faction,role,hp,uk,morale,f)=>({id,name:id,faction,role,hp,maxHp:hp,unitKey:uk,spriteType:uk,morale,maxMorale:morale,
  provId:tile,path:[],stepProgress:0,lastMoveToProvId:tile,lastMoveFromProvId:f?.tileId});
 const u=actor('TEST-A','di_tribes','nomad_raider',side?Math.ceil(attack*.57):attack,'unit_nomad',74,fs[0]);
 const v=actor('TEST-D','state_geng','hostile',defenders,'unit_inf_bronze',73);
 v.fortMult=1.38;v.archerCount=38;a.actors.push(u,v);
 assert.ok(a._startCombat(u,v,{isVillageAttack:true,targetSettlement:t,attackerSide:'player',_fromStep:true}));
 const c=a.combats.find(x=>x.player.id===u.id);
 if(side){
  const u2=actor('TEST-B','di_tribes','nomad_raider',attack-u.hp,'unit_nomad',68,fs[1]);a.actors.push(u2);
  assert.ok(a._joinExistingCombat(c,u2,true));
 }
 return {sim,a,c,fs};
}
{
 const {a,c}=game(465,251,false);
 a._tickSingleCombatDay(c);
 const l=Object.values(c.siegeLanes)[0];
 const firstHp=c.player.hp, firstMor=l.player.morale;
 assert.ok(Object.values(l.player.active).reduce((n,x)=>n+x,0)<=l.width);
 l.player.morale=0;c.player.morale=0;
 a._tickSingleCombatDay(c);
 assert.ok(a.combats.includes(c),'untouched reserve replaces routed line');
 assert.ok(l.player.rotated && l.player.morale>0);
 assert.ok(c.player.hp<firstHp,'no troops created by rotation');
 assert.ok(Object.values(l.player.retired).reduce((n,x)=>n+x,0)>0,'old cohort leaves active line');
 assert.ok(c.openingBattleStats.player[0]===465);
 const packed=a.exportActorsState();
 assert.ok(a.importActorsState(packed),'save can restore battle');
 assert.equal(a.combats.find(x=>x.id===c.id).siegeLanes[l.id].player.rotated,true);
 console.log('ROTATION',l.width,firstHp,firstMor,l.player.count,l.player.morale,c.player.hp);
}
{
 const {a,c}=game(465,95,true);
 a._tickSingleCombatDay(c);
 const fronts=Object.values(c.siegeLanes);
 assert.equal(fronts.length,2);
 const frames=a._getSiegeLaneSummary(c);
 for(const l of fronts) {
  assert.ok(l.player.count>0&&l.enemy.count>0);
  const actual=Object.entries(l.player.active).filter(([k])=>k.endsWith(':f')).reduce((n,[k,v])=>n+v,0);
  assert.ok(actual<=l.width);
 }
 assert.ok(frames.reduce((n,f)=>n+f.enemy,0)<=c.enemy.hp,'shared garrison cannot be double counted');
 assert.equal(465-c.player.hp,c.totalPlayerKIA);
 assert.equal(95-c.enemy.hp,c.totalEnemyKIA);
 console.log('DOUBLE',JSON.stringify(frames));
}

{
 const {a,c,fs}=game(300,83,false);
 a._tickSingleCombatDay(c);
 assert.equal(Object.values(c.siegeLanes).length,1);
 const late={id:'TEST-LATE',name:'TEST-LATE',faction:'di_tribes',role:'nomad_raider',unitKey:'unit_nomad',
  hp:120,maxHp:120,morale:68,maxMorale:68,provId:c.prov.id,lastMoveToProvId:c.prov.id,lastMoveFromProvId:fs[1].tileId,path:[]};
 a.actors.push(late);
 assert.ok(a._joinExistingCombat(c,late,true));
 a._tickSingleCombatDay(c);
 assert.equal(Object.values(c.siegeLanes).length,2);
 assert.ok(Object.values(c.siegeLanes).every(l=>!l.enemy.broken && l.enemy.count>0));
 assert.ok(Object.values(c.siegeLanes).reduce((n,l)=>n+l.enemy.count,0)<=c.enemy.hp);
 console.log('LATE SECOND FRONT',a._getSiegeLaneSummary(c).map(l=>[l.width,l.player,l.enemy]));
}
{
 const {sim,actorsMgr:a}=HedongHUD.createGameController('farm','normal','solo');
 const t=sim.settlementById.get('town_geng');
 const fs=a.getSettlementAssaultFronts(t).filter(f=>f.pass);
 const units=fs.slice(0,2).map((f,i)=>({id:'ORDER'+i,name:'ORDER'+i,role:'player_army',faction:'player',unitKey:'unit_inf_bronze',
  hp:90,maxHp:90,morale:70,provId:f.tileId,path:[],stepProgress:0}));
 a.actors.push(...units);
 a._getCommandedAttackUnits=()=>units;
 const r=a.attackVillage(t.id,{mode:'formal',frontIds:fs.slice(0,2).map(f=>f.id)});
 assert.ok(r.ok,r.msg);
 for(const [i,u] of units.entries()) {assert.deepEqual(u.path,[t.anchor_id]);assert.ok(fs[i].entryTiles.includes(u.provId));}
 console.log('PLAYER ORDERS',units.map(u=>[u.provId,...u.path]));
}
