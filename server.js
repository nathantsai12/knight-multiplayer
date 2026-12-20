// 騎士傳多人版伺服器（Render 免費方案）
// 全部系統同步 Muse 單機版（除 GM 後台）：裝備/衝裝/技能/自動練功(前端)/Boss/洞穴5層/傳送卷軸/NPC/音樂(前端)
// 數值為添財 GM 調過的生效值（2026-12-18 試算表），集中在 CFG 方便日後改。
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const TEST = process.env.KNIGHT_TEST === '1';
const CFG = {
  tickMs: 50, regenMs: 5000, playerSpeed: 218, // tick 20Hz snapshot（怪物步距/遊走機率已換算，速度不變）
  hpGain: [5, 10], mpGain: [1, 5],
  skills: {
    power: { name: '強力一擊', mult: 2.25, mp: 8, cd: 4000 },
    fireball: { name: '火球術', mult: 1.9, mp: 14, cd: 6000, cells: 2 },
    heal: { name: '治癒術', pct: 0.38, mp: 16, cd: 8000 },
  },
  autoHealPct: 48, autoHpPotionPct: 32, autoMpPotionPct: 18,
  dropChancePct: TEST ? 100 : 1,           // 一般怪掉裝率（GM 生效值 1%）
  scrollDropPct: TEST ? 100 : 1, weaponScrollShare: 50,
  bossScrollDropPct: 20, bossScrollCount: 1,
  teleportDropPct: TEST ? 100 : 1,          // 各樓層傳送卷軸 1%
  rarityBase: { legendary: 0.00001, epic: 0.0001, rare: 0.001 }, // + L 加成見 rollRarity
  rarityMult: { common: 1, rare: 1.45, epic: 2.05, legendary: 2.9 },
  legendaryWeaponAtk: [30, 1, 40], legendaryArmorDef: [30, 1, 100],
  magicChancePct: 25, magicValue: [20, 1, 50],
  crit: { epic: { dmg: [1, 50], chance: [1, 10] }, legendary: { dmg: [50, 100], chance: [10, 50] } },
  enhance: { safe: 6, baseSuccess: 65, decay: 0.5, minSuccess: 5, max: 15, weaponPer: 2, armorPer: 1 },
  prices: { weaponScroll: 1000, armorScroll: 500, redPotion: 50, bluePotion: 80 },
  cave: { baseMult: 3, floorMult: 1.5, monstersPerFloor: 24, fallenDropBonusPerFloor: 0.1 },
  boss: { spawnMinMin: TEST ? 0 : 60, spawnMaxMin: TEST ? 0 : 360, respawnMin: 360, rangeCells: 50 },
  backpackMax: 80,
};
// kind, 名稱, 數量, HP, 攻, 防, 經驗, 金幣[min,max], 裝備等級L
const FIELD_MONSTERS = [
  ['slime','史萊姆',14,45,6,0,24,[8,16],1],['wolf','野狼',8,88,11,1,42,[14,28],3],
  ['goblin','哥布林',10,145,16,2,70,[25,48],5],['skeleton','骷髏兵',6,225,24,4,118,[45,85],8],
  ['troll','巨魔',4,370,34,6,195,[80,145],11],['lizard','邪惡蜥蜴',3,460,40,7,260,[120,210],12],
  ['darkKnight','黑暗騎士',2,580,47,9,330,[165,270],14],
];
const CAVE_MONSTERS = [ // 基礎值，實際 ×baseMult×floorMult^(層-1)
  ['zombie','人形殭屍',10,150,16,3,78,[30,58],6,1],['ghoul','食屍鬼',8,225,24,4,118,[45,85],8,1],
  ['sparto','史巴托',6,330,31,6,175,[70,125],10,1],['doro','多羅',8,190,21,3,98,[55,98],7,1],
  ['orc','食人妖精',8,300,30,5,168,[75,130],10,2],['orcKing','食人妖精王',3,520,44,8,310,[160,260],13,2],
  ['ghoulDog','食屍狗',7,260,34,5,145,[60,105],9,2],
  ['rogueMale','失控冒險者男',6,480,42,8,300,[150,250],13,3],['rogueFemale','失控冒險者女',6,430,46,7,300,[150,250],13,3],
  ['strayDog','失控流浪狗',7,340,38,6,210,[90,150],11,3],['rogueDoctor','失控冒險博士',4,460,48,8,340,[180,300],14,3],
];
const BOSSES = {
  abyssBoss: { name:'深淵魔王', hp:35000, atk:155, def:20, exp:2500, gold:[3000,3000], dropCount:5, L:20, weights:{common:10,rare:5,epic:1,legendary:0.01} },
  fallenAngel: { name:'墮落天使', hp:44000, atk:250, def:30, exp:1860, gold:[1680,1680], dropCount:5, L:16, weights:{common:10,rare:5,epic:0.5,legendary:0.01} },
  rogueBoss: { name:'失控冒險者', hp:60000, atk:300, def:50, exp:15000, gold:[20000,20000], dropCount:5, L:25, weights:{common:10,rare:5,epic:1,legendary:0.1} },
};
const SLOTS = ['weapon','armor','helmet','shield','boots','accessory'];
const SLOT_NAME = { weapon:'武器', armor:'盔甲', helmet:'頭盔', shield:'盾牌', boots:'靴子', accessory:'飾品' };
const ITEM_NAMES = {
  weapon:['木劍','鐵劍','鋼劍','秘銀劍','騎士長劍','屠龍劍','聖光劍','傳說之劍'],
  armor:['布衣','皮甲','鎖子甲','鋼鎧甲','秘銀鎧甲','騎士鎧甲','聖光鎧甲','龍鱗鎧甲'],
  helmet:['布帽','皮盔','鐵盔','鋼盔','秘銀頭盔','騎士頭盔','聖光頭盔','龍角頭盔'],
  shield:['木盾','皮盾','鐵盾','鋼盾','秘銀盾','騎士盾','聖光盾','龍鱗盾'],
  boots:['布鞋','皮靴','鐵靴','鋼靴','秘銀戰靴','騎士戰靴','聖光戰靴','龍行戰靴'],
  accessory:['木珠','銅戒指','銀戒指','金戒指','秘銀寶石','星辰寶石','聖光寶石','龍心寶石'],
};
const WORLD = { w:1600, h:1200, village:{x:80,y:80,w:420,h:360}, caveEntrance:{x:1480,y:120} };
const NPCS = [
  { id:'npcHealer', name:'治療師', x:250, y:330, role:'healer' },
  { id:'npcMerchant', name:'藥水商人', x:390, y:330, role:'merchant' },
  { id:'npcChief', name:'村長', x:320, y:210, role:'chief' },
  { id:'npcScroll', name:'卷軸商人阿嵐', x:460, y:260, role:'scroll' },
];
const randInt=(lo,hi)=>lo+Math.floor(Math.random()*(hi-lo+1));
const rand=(lo,hi)=>lo+Math.random()*(hi-lo);
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
let nextId=1;
const uid=p=>p+(nextId++);

// ---------- 存檔 ----------
const SAVE_FILE=path.join(__dirname,'saves.json');
const UPSTASH_URL=process.env.UPSTASH_REDIS_REST_URL, UPSTASH_TOKEN=process.env.UPSTASH_REDIS_REST_TOKEN;
let saves={}; try{saves=JSON.parse(fs.readFileSync(SAVE_FILE,'utf8'));}catch{}
async function loadSave(name){
  if(UPSTASH_URL&&UPSTASH_TOKEN){try{
    const r=await fetch(`${UPSTASH_URL}/get/${encodeURIComponent('knight:'+name)}`,{headers:{Authorization:`Bearer ${UPSTASH_TOKEN}`}});
    const j=await r.json(); if(j.result)return JSON.parse(j.result);
  }catch(e){console.error('loadSave',e.message);}}
  return saves[name]||null;
}
async function storeSave(name,data){
  saves[name]=data;
  if(UPSTASH_URL&&UPSTASH_TOKEN){try{
    await fetch(`${UPSTASH_URL}/set/${encodeURIComponent('knight:'+name)}`,{method:'POST',headers:{Authorization:`Bearer ${UPSTASH_TOKEN}`},body:JSON.stringify(data)});return;
  }catch(e){console.error('storeSave',e.message);}}
  try{fs.writeFileSync(SAVE_FILE,JSON.stringify(saves));}catch{}
}

// ---------- 裝備生成（同單機版公式） ----------
function rollRarity(L,bonusPct=0){
  const leg=CFG.rarityBase.legendary+0.5*L+bonusPct, epi=CFG.rarityBase.epic+0.8*L+bonusPct, rar=CFG.rarityBase.rare+0.6*L+bonusPct;
  const r=Math.random()*100;
  if(r<leg)return'legendary'; if(r<leg+epi)return'epic'; if(r<leg+epi+rar)return'rare'; return'common';
}
function rollWeightedRarity(weights,bonusPct=0){
  const w={...weights}; w.legendary+=bonusPct; w.epic+=bonusPct; w.rare+=bonusPct;
  const total=Object.values(w).reduce((a,b)=>a+b,0); let r=Math.random()*total;
  for(const k of['legendary','epic','rare','common']){ if((r-=w[k])<0)return k; } return'common';
}
function genItem(L,rarity,bonusPct=0){
  const slot=SLOTS[randInt(0,5)];
  rarity=rarity||rollRarity(L,bonusPct);
  const ri={common:0,rare:1,epic:2,legendary:3}[rarity];
  const tier=Math.min(7,Math.floor((L-1)/2)+ri);
  const mult=CFG.rarityMult[rarity], jit=()=>rand(0.85,1.25);
  const item={id:uid('i'),slot,rarity,name:ITEM_NAMES[slot][tier],L,enhance:0,atk:0,def:0,hp:0,magic:0,sell:0};
  if(slot==='weapon'){
    item.atk=rarity==='legendary'?CFG.legendaryWeaponAtk[0]+randInt(1,40):Math.max(1,Math.round((3+1.15*L)*mult*jit()));
    if(CFG.crit[rarity]){const c=CFG.crit[rarity];item.critDmg=randInt(c.dmg[0],c.dmg[1]);item.critChance=randInt(c.chance[0],c.chance[1]);}
  }else if(slot==='accessory'){
    item.atk=Math.max(1,Math.round((1+0.5*L)*mult*jit())); item.hp=Math.round(1.6*L*mult*jit());
  }else{
    const defBase={armor:1.5+0.55*L,shield:1.2+0.45*L,helmet:1+0.38*L,boots:0.8+0.3*L}[slot];
    const hpBase={armor:2.4*L,helmet:1.8*L,shield:1.5*L,boots:1.2*L}[slot];
    item.def=rarity==='legendary'?CFG.legendaryArmorDef[0]+randInt(1,100):Math.max(1,Math.round(defBase*mult*jit()));
    item.hp=Math.round(hpBase*mult*jit());
  }
  if(Math.random()*100<CFG.magicChancePct+bonusPct)item.magic=CFG.magicValue[0]+randInt(1,50);
  const power=item.atk*2.2+item.def*2.2+item.hp*0.12+item.magic*0.15;
  item.sell=Math.max(3,Math.round((6+4*L)*mult*jit()+power*1.5+item.magic*2));
  return item;
}
const itemAtk=it=>it?it.atk+(it.slot==='weapon'?it.enhance*CFG.enhance.weaponPer:0):0;
const itemDef=it=>it?it.def+(it.slot!=='weapon'?it.enhance*CFG.enhance.armorPer:0):0;
function starterGear(){return{
  weapon:{id:uid('i'),slot:'weapon',rarity:'common',name:'木劍',L:1,enhance:0,atk:3,def:0,hp:0,magic:0,sell:6},
  armor:{id:uid('i'),slot:'armor',rarity:'common',name:'布衣',L:1,enhance:0,atk:0,def:1,hp:8,magic:0,sell:6},
};}

// ---------- 區域：野外 field + 洞穴 cave1..5（同層共享地圖實例，玩家互相可見） ----------
const zones=new Map(); // id -> {id,kind,floor,monsters:Map,drops:Map,map?}
function makeZone(id,kind,floor){const z={id,kind,floor:floor||0,monsters:new Map(),drops:new Map()};zones.set(id,z);return z;}
const field=makeZone('field','field',0);
for(let f=1;f<=5;f++)makeZone('cave'+f,'cave',f);

function spawnFieldMonster(t){
  const[kind,name,count,hp,atk,def,exp,gold,L]=t;
  const zoneX=545+FIELD_MONSTERS.indexOf(t)*148;
  const x=Math.min(WORLD.w-40,zoneX+Math.random()*140), y=80+Math.random()*(WORLD.h-160);
  const m={id:uid('m'),kind,name,x,y,hp,maxHp:hp,atk,def,exp,gold,L,homeX:x,homeY:y,targetId:null,lastAtk:0,dir:-1,zone:'field',type:t};
  field.monsters.set(m.id,m);return m;
}
for(const t of FIELD_MONSTERS)for(let i=0;i<t[2];i++)spawnFieldMonster(t);

// 洞穴隨機地圖：40x30 格、每格48，房間+通道，保證連通
const CELL=48,CW=40,CH=30;
function genCaveMap(){
  const grid=Array.from({length:CH},()=>Array(CW).fill(1));
  const rooms=[];
  for(let i=0;i<9;i++){
    const w=randInt(5,9),h=randInt(4,7),x=randInt(1,CW-w-1),y=randInt(1,CH-h-1);
    rooms.push({x:x+Math.floor(w/2),y:y+Math.floor(h/2)});
    for(let yy=y;yy<y+h;yy++)for(let xx=x;xx<x+w;xx++)grid[yy][xx]=0;
  }
  for(let i=1;i<rooms.length;i++){ // L 型通道串連
    let{x,y}=rooms[i-1];const tx=rooms[i].x,ty=rooms[i].y;
    while(x!==tx){grid[y][x]=0;x+=Math.sign(tx-x);}
    while(y!==ty){grid[y][x]=0;y+=Math.sign(ty-y);}
    grid[y][x]=0;
  }
  const free=[];for(let y=0;y<CH;y++)for(let x=0;x<CW;x++)if(!grid[y][x])free.push({x,y});
  const pick=()=>free[randInt(0,free.length-1)];
  let up=pick(),down=pick(),guard=0;
  while(Math.hypot(up.x-down.x,up.y-down.y)<14&&guard++<200)down=pick();
  return{grid,up:{x:(up.x+.5)*CELL,y:(up.y+.5)*CELL},down:{x:(down.x+.5)*CELL,y:(down.y+.5)*CELL},free};
}
function caveWalkable(z,x,y){
  const cx=Math.floor(x/CELL),cy=Math.floor(y/CELL);
  return cx>=0&&cy>=0&&cx<CW&&cy<CH&&!z.map.grid[cy][cx];
}
function caveRandomPos(z,avoidStairsCells=0,avoidMonsters=0){
  for(let i=0;i<300;i++){
    const c=z.map.free[randInt(0,z.map.free.length-1)];
    const x=(c.x+.5)*CELL,y=(c.y+.5)*CELL;
    if(avoidStairsCells&&(Math.hypot(x-z.map.up.x,y-z.map.up.y)<avoidStairsCells*CELL||Math.hypot(x-z.map.down.x,y-z.map.down.y)<avoidStairsCells*CELL))continue;
    if(avoidMonsters&&[...z.monsters.values()].some(m=>Math.hypot(m.x-x,m.y-y)<avoidMonsters))continue;
    return{x,y};
  }
  const c=z.map.free[0];return{x:(c.x+.5)*CELL,y:(c.y+.5)*CELL};
}
function spawnCaveMonster(z,t){
  const[kind,name,count,hp,atk,def,exp,gold,L]=t;
  const mult=CFG.cave.baseMult*Math.pow(CFG.cave.floorMult,z.floor-1);
  const pos=caveRandomPos(z,2,0);
  const m={id:uid('m'),kind,name,x:pos.x,y:pos.y,
    hp:Math.round(hp*mult),maxHp:Math.round(hp*mult),atk:Math.round(atk*mult),def,
    exp:Math.round(exp*mult),gold:[Math.round(gold[0]*mult),Math.round(gold[1]*mult)],
    L:L+(z.floor-1)*3,homeX:pos.x,homeY:pos.y,targetId:null,lastAtk:0,dir:-1,zone:z.id,type:t};
  z.monsters.set(m.id,m);return m;
}
function spawnBoss(z,kind,pos,scale=1){
  const b=BOSSES[kind];
  const m={id:uid('m'),kind,name:b.name,x:pos.x,y:pos.y,hp:Math.round(b.hp*scale),maxHp:Math.round(b.hp*scale),
    atk:Math.round(b.atk*scale),def:b.def,exp:Math.round(b.exp*scale),
    gold:[Math.round(b.gold[0]*scale),Math.round(b.gold[1]*scale)],L:b.L,
    homeX:pos.x,homeY:pos.y,targetId:null,lastAtk:0,dir:-1,zone:z.id,boss:kind};
  z.monsters.set(m.id,m);return m;
}
function initCaveFloor(z){
  z.map=genCaveMap();z.monsters.clear();z.drops.clear();
  const types=CAVE_MONSTERS.filter(t=>t[9]<=z.floor);
  const pool=[];for(const t of types)for(let i=0;i<t[2];i++)pool.push(t);
  for(let i=0;i<CFG.cave.monstersPerFloor;i++)spawnCaveMonster(z,pool[randInt(0,pool.length-1)]);
  if(z.floor>=2){ // 墮落天使 B2F 基準，每深一層 ×1.5
    spawnBoss(z,'fallenAngel',caveRandomPos(z,3,0),Math.pow(1.5,z.floor-2));
  }
  if(z.floor===5)spawnBoss(z,'rogueBoss',caveRandomPos(z,3,0),1);
}
for(let f=1;f<=5;f++)initCaveFloor(zones.get('cave'+f));

// 深淵魔王：真實時間倒數，存檔於 __world
let bossState={mode:'waiting',deadline:Date.now()+rand(CFG.boss.spawnMinMin,CFG.boss.spawnMaxMin)*60000};
loadSave('__world').then(s=>{if(s&&s.bossState&&!TEST)bossState=s.bossState;checkBossSpawn();});
function saveWorld(){storeSave('__world',{bossState});}
function checkBossSpawn(){
  if(bossState.mode==='waiting'&&Date.now()>=bossState.deadline){
    const x=rand(700,WORLD.w-80),y=rand(100,WORLD.h-100);
    const m=spawnBoss(field,'abyssBoss',{x,y},1);
    bossState={mode:'alive',id:m.id};saveWorld();
    broadcastAll({t:'chat',name:'系統',text:`👑 深淵魔王出現在野外${x>WORLD.w/2?'東邊':'西邊'}！`});
  }
}

// ---------- 玩家 ----------
const players=new Map();
function recalc(p){
  let atk=12+(p.level-1)*2,def=0,hp=p.baseMaxHp,mp=p.baseMaxMp;
  for(const slot of SLOTS){const it=p.equipment[slot];if(!it)continue;
    atk+=itemAtk(it);def+=itemDef(it);hp+=it.hp||0;mp+=it.magic||0;}
  p.atk=atk;p.def=def;p.maxHp=hp;p.maxMp=mp;
  p.hp=clamp(p.hp,0,p.maxHp);p.mp=clamp(p.mp,0,p.maxMp);
  const w=p.equipment.weapon;p.critDmg=w?.critDmg||0;p.critChance=w?.critChance||0;
}
function bagSlots(p){
  let n=p.backpack.length;
  if(p.red>0)n++;if(p.blue>0)n++;if(p.wscroll>0)n++;if(p.ascroll>0)n++;
  for(const c of p.teleport)if(c>0)n++;
  return n;
}
function defaultPlayer(name,saved){
  const s=saved||{};
  const p={name,level:s.level||1,exp:s.exp||0,gold:s.gold||0,
    baseMaxHp:s.baseMaxHp||s.maxHp||120,baseMaxMp:s.baseMaxMp||s.maxMp||40,
    equipment:s.equipment||starterGear(),backpack:s.backpack||[],
    red:s.red??5,blue:s.blue??3,wscroll:s.wscroll||0,ascroll:s.ascroll||0,
    teleport:s.teleport||[0,0,0,0,0],
    zone:s.zone&&zones.has(s.zone)?s.zone:'field',
    x:s.x??290,y:s.y??260,dir:1,lastMove:Date.now(),lastAtk:0,cds:{},invulnUntil:0,dirty:true};
  recalc(p);p.hp=s.hp?clamp(s.hp,1,p.maxHp):p.maxHp;p.mp=s.mp??p.maxMp;
  if(p.zone!=='field'){const z=zones.get(p.zone);if(!caveWalkable(z,p.x,p.y)){const pos=caveRandomPos(z,3,0);p.x=pos.x;p.y=pos.y;}}
  return p;
}
function saveData(p){return{level:p.level,exp:p.exp,gold:p.gold,baseMaxHp:p.baseMaxHp,baseMaxMp:p.baseMaxMp,
  equipment:p.equipment,backpack:p.backpack,red:p.red,blue:p.blue,wscroll:p.wscroll,ascroll:p.ascroll,
  teleport:p.teleport,zone:p.zone,x:Math.round(p.x),y:Math.round(p.y),hp:p.hp,mp:p.mp};}
let saveTimer=null;
function queueSave(p){p.dirty=true;if(!saveTimer)saveTimer=setTimeout(()=>{saveTimer=null;
  for(const q of players.values())if(q.dirty){q.dirty=false;storeSave(q.name,saveData(q));}},2000);}
const inVillage=(x,y)=>x>=WORLD.village.x&&x<=WORLD.village.x+WORLD.village.w&&y>=WORLD.village.y&&y<=WORLD.village.y+WORLD.village.h;

// ---------- 戰鬥與掉落 ----------
function send(p,obj){if(p.ws&&p.ws.readyState===1)p.ws.send(JSON.stringify(obj));}
function broadcastAll(obj){for(const p of players.values())send(p,obj);}
function broadcastZone(zone,obj){for(const p of players.values())if(p.zone===zone)send(p,obj);}
function sys(p,text){send(p,{t:'chat',name:'系統',text});}
function dropGround(z,x,y,drop){drop.id=uid('d');drop.x=x+rand(-26,26);drop.y=y+rand(-18,18);drop.expire=Date.now()+120000;z.drops.set(drop.id,drop);}
function killMonster(p,m){
  const z=zones.get(m.zone);z.monsters.delete(m.id);
  const gold=randInt(m.gold[0],m.gold[1]);p.gold+=gold;p.exp+=m.exp;
  const floorBonus=(m.boss==='fallenAngel')?CFG.cave.fallenDropBonusPerFloor*(z.floor-2):0;
  let msg=`${p.name} 打倒 ${m.name}，經驗 +${m.exp}、金幣 +${gold}`;
  if(floorBonus>0)msg+=`（墮落天使本層掉寶 +${floorBonus.toFixed(1)}%）`;
  broadcastZone(m.zone,{t:'chat',name:'系統',text:msg});
  if(m.boss){
    const b=BOSSES[m.boss];
    for(let i=0;i<b.dropCount;i++)dropGround(z,m.x,m.y,{kind:'equip',item:genItem(m.L,rollWeightedRarity(b.weights,floorBonus),floorBonus)});
    if(Math.random()*100<CFG.bossScrollDropPct+floorBonus)
      for(let i=0;i<CFG.bossScrollCount;i++)dropGround(z,m.x,m.y,{kind:'scroll',scroll:Math.random()*100<CFG.weaponScrollShare?'weapon':'armor'});
    if(m.boss==='abyssBoss'){bossState={mode:'waiting',deadline:Date.now()+CFG.boss.respawnMin*60000};saveWorld();
      broadcastAll({t:'chat',name:'系統',text:`👑 深淵魔王被 ${p.name} 打倒了！${CFG.boss.respawnMin} 分鐘後重生`});}
    if(m.boss==='fallenAngel')setTimeout(()=>{if(zones.get(z.id)===z)spawnBoss(z,'fallenAngel',caveRandomPos(z,3,0),Math.pow(1.5,z.floor-2));},60000);
    if(m.boss==='rogueBoss')setTimeout(()=>spawnBoss(z,'rogueBoss',caveRandomPos(z,3,0),1),120000);
  }else{
    if(Math.random()*100<CFG.dropChancePct)dropGround(z,m.x,m.y,{kind:'equip',item:genItem(m.L,null,0)});
    if(Math.random()*100<CFG.scrollDropPct)dropGround(z,m.x,m.y,{kind:'scroll',scroll:Math.random()*100<CFG.weaponScrollShare?'weapon':'armor'});
    // 重生
    setTimeout(()=>{ if(m.zone==='field')spawnFieldMonster(m.type);
      else if(zones.get(m.zone).monsters.size<CFG.cave.monstersPerFloor+2)spawnCaveMonster(zones.get(m.zone),m.type); },5000);
  }
  if(z.kind==='cave'&&Math.random()*100<CFG.teleportDropPct)
    dropGround(z,m.x,m.y,{kind:'teleport',floor:z.floor});
  while(p.exp>=p.level*100){p.exp-=p.level*100;p.level++;
    const hg=randInt(CFG.hpGain[0],CFG.hpGain[1]),mg=randInt(CFG.mpGain[0],CFG.mpGain[1]);
    p.baseMaxHp+=hg;p.baseMaxMp+=mg;recalc(p);p.hp=p.maxHp;p.mp=p.maxMp;
    broadcastAll({t:'chat',name:'系統',text:`🎉 ${p.name} 升級到 Lv.${p.level}！HP上限+${hg} MP上限+${mg}`});}
  queueSave(p);
}
function damageMonster(p,m,mult=1,canCrit=true){
  let dmg=randInt(Math.round(p.atk*0.8*mult),Math.round(p.atk*1.25*mult));
  let crit=false;
  if(canCrit&&p.critChance&&Math.random()*100<p.critChance){crit=true;dmg=Math.round(dmg*(1+p.critDmg/100));}
  dmg=Math.max(1,dmg-Math.floor((m.def||0)*0.5));
  m.hp-=dmg;m.targetId=p.id;p.dir=m.x>=p.x?1:-1;
  broadcastZone(p.zone,{t:'hit',targetId:m.id,attackerId:p.id,dmg,crit,by:p.name});
  if(m.hp<=0)killMonster(p,m);
  return dmg;
}
function tryPickup(p){
  const z=zones.get(p.zone);
  for(const d of[...z.drops.values()]){
    if(dist(p,d)>42)continue;
    if(bagSlots(p)>=CFG.backpackMax&&!(d.kind==='scroll'&&((d.scroll==='weapon'&&p.wscroll>0)||(d.scroll==='armor'&&p.ascroll>0)))
      &&!(d.kind==='teleport'&&p.teleport[d.floor-1]>0)){
      if(!p._fullWarn||Date.now()-p._fullWarn>2500){p._fullWarn=Date.now();send(p,{t:'fullbag'});}
      continue;
    }
    z.drops.delete(d.id);
    if(d.kind==='equip'){p.backpack.push(d.item);sys(p,`撿到 ${d.item.name}（${SLOT_NAME[d.item.slot]}）`);}
    else if(d.kind==='scroll'){if(d.scroll==='weapon')p.wscroll++;else p.ascroll++;sys(p,`撿到${d.scroll==='weapon'?'武卷':'防卷'}`);}
    else if(d.kind==='teleport'){p.teleport[d.floor-1]++;sys(p,`撿到 B${d.floor}F 洞穴傳送卷軸`);}
    queueSave(p);
  }
}

// ---------- HTTP ----------
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp','.png':'image/png','.mp3':'audio/mpeg','.ogg':'audio/ogg'};
const server=http.createServer((req,res)=>{
  const urlPath=decodeURIComponent(req.url.split('?')[0]);
  if(urlPath==='/healthz'){res.writeHead(200,{'Content-Type':'text/plain'});return res.end('ok');}
  const rel=urlPath==='/'?'index.html':urlPath.slice(1);
  const fp=path.normalize(path.join(__dirname,'public',rel));
  if(!fp.startsWith(path.join(__dirname,'public'))){res.writeHead(403);return res.end('forbidden');}
  fs.readFile(fp,(err,data)=>{if(err){res.writeHead(404);return res.end('not found');}
    const ext=path.extname(fp);
    res.writeHead(200,{'Content-Type':MIME[ext]||'application/octet-stream','Cache-Control':ext==='.html'?'no-cache':'public, max-age=86400, immutable','Content-Length':data.length});
    res.end(data);});
});

// ---------- WebSocket ----------
const wss=new WebSocketServer({server,maxPayload:8192});
function meData(p){return{t:'me',id:p.id,name:p.name,level:p.level,exp:p.exp,gold:p.gold,
  hp:p.hp,maxHp:p.maxHp,mp:p.mp,maxMp:p.maxMp,atk:p.atk,def:p.def,critDmg:p.critDmg,critChance:p.critChance,
  equipment:p.equipment,backpack:p.backpack,red:p.red,blue:p.blue,wscroll:p.wscroll,ascroll:p.ascroll,
  teleport:p.teleport,zone:p.zone,bagSlots:bagSlots(p),bagMax:CFG.backpackMax,
  prices:CFG.prices,skills:CFG.skills};}
function sendMe(p){
  const data=meData(p),json=JSON.stringify(data);
  if(p._meJson===json)return; // 內容沒變不重送（regen 每5秒呼叫）
  p._meJson=json;
  if(p.ws&&p.ws.readyState===1)p.ws.send(json);
}
function snapshotFor(p){
  const z=zones.get(p.zone);
  // 靜態資料（NPC/洞口/樓梯/洞穴地圖）只在進區域後第一包送，之後省略，前端保留上一包
  const statik=p._staticZone!==p.zone;
  if(statik){p._staticZone=p.zone;p._metaSent=new Set();}
  if(!p._metaSent)p._metaSent=new Set();
  // 實體靜態欄位（名字/種類/上限血量）只送一次，之後只送 id/座標/血量/方向
  const dyn=(key,full,dynamic)=>{
    if(p._metaSent.has(key))return dynamic;
    p._metaSent.add(key);return full;
  };
  const out={t:'state',zone:p.zone,n:(p._snapSeq=(p._snapSeq||0)+1),
    players:[...players.values()].filter(q=>q.zone===p.zone).map(q=>dyn('p'+q.id+':'+q.name+':'+q.level+':'+q.maxHp,
      {id:q.id,name:q.name,x:Math.round(q.x),y:Math.round(q.y),hp:q.hp,maxHp:q.maxHp,level:q.level,dir:q.dir},
      [q.id,Math.round(q.x),Math.round(q.y),q.hp,q.dir])),
    monsters:[...z.monsters.values()].map(m=>dyn('m'+m.id+':'+m.maxHp,
      {id:m.id,kind:m.kind,name:m.name,x:Math.round(m.x),y:Math.round(m.y),hp:m.hp,maxHp:m.maxHp,dir:m.dir,...(m.boss?{boss:true}:{})},
      [m.id,Math.round(m.x),Math.round(m.y),m.hp,m.dir])),
    drops:[...z.drops.values()].map(d=>({id:d.id,kind:d.kind,x:Math.round(d.x),y:Math.round(d.y),
      ...(d.item?.rarity?{rarity:d.item.rarity}:{}),name:d.kind==='equip'?d.item.name:d.kind==='scroll'?(d.scroll==='weapon'?'武卷':'防卷'):`B${d.floor}F傳送卷`}))};
  if(statik){
    out.npcs=p.zone==='field'?NPCS:[];
    out.caveEntrance=p.zone==='field'?WORLD.caveEntrance:null;
    out.stairs=z.kind==='cave'?{up:z.map.up,down:z.map.down,floor:z.floor}:null;
    out.map=z.kind==='cave'?{grid:z.map.grid,cell:CELL,w:CW,h:CH}:null;
  }
  return out;
}
function changeZone(p,zoneId,pos){
  p.zone=zoneId;p.x=pos.x;p.y=pos.y;p.targetId=null;
  send(p,{t:'zone',zone:zoneId});sendMe(p);queueSave(p);
}
wss.on('connection',ws=>{
  let me=null;
  ws.on('message',async raw=>{
    let msg;try{msg=JSON.parse(raw);}catch{return;}
    if(msg.t==='join'&&!me){
      const name=String(msg.name||'騎士').slice(0,12)||'騎士';
      for(const q of[...players.values()])if(q.name===name){try{q.ws.close();}catch{}players.delete(q.id);}
      const saved=await loadSave(name);
      me=defaultPlayer(name,saved);me.id=uid('p');me.ws=ws;players.set(me.id,me);
      ws.send(JSON.stringify({t:'welcome',id:me.id,world:WORLD,saved:!!saved,zone:me.zone}));
      sendMe(me);
      broadcastAll({t:'chat',name:'系統',text:`${name} 進入遊戲（Lv.${me.level}）`});
      return;
    }
    if(!me)return;
    const z=zones.get(me.zone);
    switch(msg.t){
      case 'move':{
        const now=Date.now(),dt=Math.min(0.5,(now-me.lastMove)/1000);me.lastMove=now;
        const dx=Number(msg.dx)||0,dy=Number(msg.dy)||0;if(!dx&&!dy)break;
        const len=Math.hypot(dx,dy);if(dx)me.dir=dx>0?1:-1;
        const nx=me.x+(dx/len)*CFG.playerSpeed*dt,ny=me.y+(dy/len)*CFG.playerSpeed*dt;
        if(z.kind==='cave'){ // 牆壁碰撞：分軸嘗試
          if(caveWalkable(z,nx,me.y))me.x=nx;
          if(caveWalkable(z,me.x,ny))me.y=ny;
        }else{me.x=clamp(nx,20,WORLD.w-20);me.y=clamp(ny,20,WORLD.h-20);}
        tryPickup(me);break;}
      case 'attack':{
        const now=Date.now();if(now-me.lastAtk<600||me.hp<=0)break;me.lastAtk=now;
        let best=null,bd=78;
        for(const m of z.monsters.values()){const d=dist(me,m);if(d<bd){bd=d;best=m;}}
        if(best)damageMonster(me,best,1,true);
        break;}
      case 'skill':{
        const sk=CFG.skills[msg.skill];if(!sk||me.hp<=0)break;
        const now=Date.now();
        if(now<(me.cds[msg.skill]||0)){sys(me,`${sk.name} 冷卻中`);break;}
        if(me.mp<sk.mp){sys(me,'MP 不足');break;}
        if(msg.skill==='heal'){me.mp-=sk.mp;me.cds.heal=now+sk.cd;
          const amt=Math.round(me.maxHp*sk.pct);me.hp=Math.min(me.maxHp,me.hp+amt);
          broadcastZone(me.zone,{t:'fx',kind:'heal',x:me.x,y:me.y,amt,id:me.id});sendMe(me);break;}
        let best=null,bd=msg.skill==='fireball'?260:90;
        for(const m of z.monsters.values()){const d=dist(me,m);if(d<bd){bd=d;best=m;}}
        if(!best){sys(me,'附近沒有怪物');break;}
        me.mp-=sk.mp;me.cds[msg.skill]=now+sk.cd;me.lastAtk=now;
        if(msg.skill==='power')damageMonster(me,best,sk.mult,true);
        else{ // 火球 2x2 格範圍（約96單位方塊）
          broadcastZone(me.zone,{t:'fx',kind:'fireball',x:best.x,y:best.y,id:me.id});
          for(const m of[...z.monsters.values()])
            if(Math.abs(m.x-best.x)<=48&&Math.abs(m.y-best.y)<=48)damageMonster(me,m,sk.mult,false);
        }
        sendMe(me);break;}
      case 'potion':{
        if(msg.kind==='red'){if(me.red<=0){sys(me,'沒有紅藥水');break;}me.red--;
          me.hp=Math.min(me.maxHp,me.hp+Math.round(me.maxHp*0.4));}
        else{if(me.blue<=0){sys(me,'沒有藍藥水');break;}me.blue--;
          me.mp=Math.min(me.maxMp,me.mp+Math.round(me.maxMp*0.5));}
        sendMe(me);queueSave(me);break;}
      case 'equip':{const i=me.backpack.findIndex(it=>it.id===msg.itemId);if(i<0)break;
        const it=me.backpack.splice(i,1)[0];const old=me.equipment[it.slot];
        me.equipment[it.slot]=it;if(old)me.backpack.push(old);
        recalc(me);sys(me,`裝備 ${it.name}`);sendMe(me);queueSave(me);break;}
      case 'unequip':{const it=me.equipment[msg.slot];if(!it)break;
        if(bagSlots(me)>=CFG.backpackMax){send(me,{t:'fullbag'});break;}
        delete me.equipment[msg.slot];me.backpack.push(it);recalc(me);
        sendMe(me);queueSave(me);break;}
      case 'sell':{const i=me.backpack.findIndex(it=>it.id===msg.itemId);if(i<0)break;
        const it=me.backpack.splice(i,1)[0];const price=it.sell+it.enhance*150;me.gold+=price;
        sys(me,`賣出 ${it.name}，金幣 +${price}`);sendMe(me);queueSave(me);break;}
      case 'enhance':{ // msg.itemId, 裝備中或背包皆可
        let it=Object.values(me.equipment).find(x=>x&&x.id===msg.itemId)||me.backpack.find(x=>x.id===msg.itemId);
        if(!it)break;
        if(it.enhance>=CFG.enhance.max){sys(me,'已達最高強化');break;}
        const isWeapon=it.slot==='weapon';
        if(isWeapon&&me.wscroll<=0){sys(me,'沒有武卷');break;}
        if(!isWeapon&&me.ascroll<=0){sys(me,'沒有防卷');break;}
        if(isWeapon)me.wscroll--;else me.ascroll--;
        const target=it.enhance+1;
        const rate=target<=CFG.enhance.safe?100:Math.max(CFG.enhance.minSuccess,CFG.enhance.baseSuccess*Math.pow(CFG.enhance.decay,target-CFG.enhance.safe-1));
        if(Math.random()*100<rate){it.enhance=target;recalc(me);
          sys(me,`✨ 強化成功！${it.name} +${target}`);
          if(target>=7)broadcastAll({t:'chat',name:'系統',text:`✨ ${me.name} 把 ${it.name} 衝到 +${target}！`});
          broadcastZone(me.zone,{t:'fx',kind:'enhanceOk',x:me.x,y:me.y,id:me.id});
        }else{
          if(me.equipment[it.slot]===it)delete me.equipment[it.slot];
          else me.backpack=me.backpack.filter(x=>x.id!==it.id);
          recalc(me);sys(me,`💥 強化失敗，${it.name} +${it.enhance} 消失了`);
          broadcastAll({t:'chat',name:'系統',text:`💥 ${me.name} 衝 ${it.name} +${target} 失敗，裝備消失`});
          broadcastZone(me.zone,{t:'fx',kind:'enhanceFail',x:me.x,y:me.y,id:me.id});
        }
        sendMe(me);queueSave(me);break;}
      case 'npc':{const npc=NPCS.find(n=>n.id===msg.npcId);
        if(!npc||me.zone!=='field'||dist(me,npc)>110){sys(me,'離 NPC 太遠');break;}
        if(npc.role==='healer'){me.hp=me.maxHp;me.mp=me.maxMp;sys(me,'治療師恢復了你的 HP/MP');}
        else if(npc.role==='chief')sys(me,'村長：東邊怪物越強，右上是冒險洞穴，量力而為！');
        else if(npc.role==='merchant'||npc.role==='scroll'){
          const item=msg.buy;const price=CFG.prices[item];
          if(!price)break;
          const qty=msg.qty===10?10:1;
          if(me.gold<price*qty){sys(me,'金幣不足');break;}
          me.gold-=price*qty;
          if(item==='redPotion')me.red+=qty;else if(item==='bluePotion')me.blue+=qty;
          else if(item==='weaponScroll')me.wscroll+=qty;else if(item==='armorScroll')me.ascroll+=qty;
          sys(me,`購買成功 ×${qty}，金幣 -${price*qty}`);
        }
        sendMe(me);queueSave(me);break;}
      case 'portal':{ // 按按鈕才換層：伺服器驗證距離
        if(me.zone==='field'){
          if(dist(me,WORLD.caveEntrance)>110){sys(me,'離洞穴入口太遠');break;}
          const cz=zones.get('cave1');const pos={x:cz.map.up.x+60,y:cz.map.up.y};
          changeZone(me,'cave1',caveWalkable(cz,pos.x,pos.y)?pos:caveRandomPos(cz,0,0));
          sys(me,'進入冒險洞穴 B1F');
        }else{
          const floor=z.floor;
          if(msg.dir==='down'){
            if(floor>=5){sys(me,'已是最深層');break;}
            if(dist(me,z.map.down)>110){sys(me,'離下樓樓梯太遠');break;}
            const cz=zones.get('cave'+(floor+1));
            changeZone(me,cz.id,{x:cz.map.up.x+60,y:cz.map.up.y});
            sys(me,`下樓到 B${floor+1}F`);
          }else{
            if(dist(me,z.map.up)>110){sys(me,'離上樓樓梯太遠');break;}
            if(floor===1){changeZone(me,'field',{x:WORLD.caveEntrance.x-70,y:WORLD.caveEntrance.y+40});sys(me,'離開洞穴回到野外');}
            else{const cz=zones.get('cave'+(floor-1));changeZone(me,cz.id,{x:cz.map.down.x-60,y:cz.map.down.y});sys(me,`上樓回 B${floor-1}F`);}
          }
        }
        break;}
      case 'teleportScroll':{const f=Number(msg.floor);
        if(f<1||f>5||me.teleport[f-1]<=0){sys(me,'沒有這張傳送卷軸');break;}
        me.teleport[f-1]--;
        const cz=zones.get('cave'+f);
        const pos=caveRandomPos(cz,3,300);
        changeZone(me,cz.id,pos);me.invulnUntil=Date.now()+1000;
        sys(me,`傳送到 B${f}F 隨機位置（避開出入口，1 秒內不受傷害），剩餘 ×${me.teleport[f-1]}`);
        break;}
      case 'returnVillage':changeZone(me,'field',{x:290,y:300});sys(me,'回到村莊');break;
      case 'rename':{const nn=String(msg.name||'').slice(0,12).trim();
        if(nn&&nn!==me.name){const old=me.name;me.name=nn;storeSave(nn,saveData(me));
          broadcastAll({t:'chat',name:'系統',text:`${old} 改名為 ${nn}`});sendMe(me);}
        break;}
      case 'chat':{const text=String(msg.text||'').slice(0,120);
        if(text)broadcastAll({t:'chat',name:me.name,text});break;}
    }
  });
  ws.on('close',()=>{if(me){storeSave(me.name,saveData(me));players.delete(me.id);
    broadcastAll({t:'chat',name:'系統',text:`${me.name} 離開遊戲`});}});
});

// ---------- 遊戲迴圈 ----------
setInterval(()=>{
  const now=Date.now();checkBossSpawn();
  for(const z of zones.values()){
    for(const d of[...z.drops.values()])if(now>d.expire)z.drops.delete(d.id);
    for(const m of z.monsters.values()){
      const target=m.targetId?players.get(m.targetId):null;
      const valid=target&&target.hp>0&&target.zone===z.id&&dist(m,target)<340&&!(z.kind==='field'&&inVillage(target.x,target.y));
      if(valid){
        const d=dist(m,target);m.dir=target.x>=m.x?1:-1;
        const homeDist=Math.hypot(m.x-m.homeX,m.y-m.homeY);
        const rangeLimit=m.boss==='abyssBoss'?CFG.boss.rangeCells*CELL:600;
        if(d>36&&homeDist<rangeLimit){
          const step=90*CFG.tickMs/1000;const nx=m.x+((target.x-m.x)/d)*step,ny=m.y+((target.y-m.y)/d)*step; // 90單位/秒，同原速度
          if(z.kind==='cave'){if(caveWalkable(z,nx,m.y))m.x=nx;if(caveWalkable(z,m.x,ny))m.y=ny;}
          else{m.x=nx;m.y=ny;}
        }else if(d<=44&&now-m.lastAtk>1200){
          m.lastAtk=now;
          if(now<target.invulnUntil)continue;
          const dmg=Math.max(1,randInt(Math.round(m.atk*0.7),m.atk)-Math.floor(target.def*0.5));
          target.hp-=dmg;
          broadcastZone(z.id,{t:'hit',targetId:target.id,attackerId:m.id,dmg,by:m.name});
          if(target.hp<=0){
            broadcastAll({t:'chat',name:'系統',text:`${target.name} 被 ${m.name} 打倒，回到村莊`});
            target.hp=target.maxHp;target.mp=target.maxMp;m.targetId=null;
            changeZone(target,'field',{x:290,y:300});
          }
        }
        if(homeDist>=rangeLimit)m.targetId=null;
      }else{
        m.targetId=null;
        if(Math.random()<0.8*CFG.tickMs/1000){ const wx=randInt(-14,14),wy=randInt(-14,14);
          const nx=m.x+wx,ny=m.y+wy;
          if(z.kind==='cave'){if(caveWalkable(z,nx,ny)){m.x=nx;m.y=ny;}}
          else if(!inVillage(nx,ny)){m.x=clamp(nx,540,WORLD.w-30);m.y=clamp(ny,40,WORLD.h-40);}
          if(wx)m.dir=wx>0?1:-1;}
      }
    }
  }
  for(const p of players.values()){send(p,snapshotFor(p));tryPickup(p);}
},CFG.tickMs);
// 自然回血回魔（同單機版公式）；村莊安全區加速
setInterval(()=>{
  for(const p of players.values()){if(p.hp<=0)continue;
    const inVil=p.zone==='field'&&inVillage(p.x,p.y);
    const hpAmt=inVil?Math.round(p.maxHp*0.1):randInt(Math.ceil(p.level/2),p.level);
    const mpAmt=inVil?Math.round(p.maxMp*0.1):randInt(Math.max(1,Math.ceil(p.level/10)),Math.max(1,Math.ceil(p.level/5)));
    const oh=p.hp,om=p.mp;
    p.hp=Math.min(p.maxHp,p.hp+hpAmt);p.mp=Math.min(p.maxMp,p.mp+mpAmt);
    if(p.hp!==oh||p.mp!==om)send(p,{t:'regen',hp:p.hp-oh,mp:p.mp-om});
    sendMe(p);
  }
},CFG.regenMs);
server.listen(PORT,()=>console.log(`knight-multiplayer listening on ${PORT}, save=${UPSTASH_URL?'upstash':'local-file'}`));
