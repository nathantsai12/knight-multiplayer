// 騎士傳多人試玩版伺服器（Render 免費方案）
// 架構：Node.js http 靜態檔 + ws WebSocket，伺服器權威怪物/戰鬥/經驗，玩家移動半權威（伺服器限速驗證）。
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const WORLD = { w: 1600, h: 1200, village: { x: 80, y: 80, w: 420, h: 360 } }; // 左上村莊安全區
const TICK_MS = 100;          // 10Hz 廣播，省流量（上傳小）
const REGEN_MS = 5000;        // 自然回血回魔間隔（同單人版預設）

const MONSTER_TYPES = [
  { kind: 'slime', name: '史萊姆', hp: 45, atk: 6, exp: 24, gold: [8, 16], count: 10, color: '#7ec850' },
  { kind: 'wolf', name: '野狼', hp: 88, atk: 11, exp: 42, gold: [14, 28], count: 7, color: '#9a8f85' },
  { kind: 'goblin', name: '哥布林', hp: 145, atk: 16, exp: 70, gold: [25, 48], count: 6, color: '#5a9e4b' },
  { kind: 'skeleton', name: '骷髏兵', hp: 225, atk: 24, exp: 118, gold: [45, 85], count: 5, color: '#e8e4d8' },
  { kind: 'troll', name: '巨魔', hp: 370, atk: 34, exp: 195, gold: [80, 145], count: 4, color: '#8a5a3b' },
  { kind: 'lizard', name: '邪惡蜥蜴', hp: 460, atk: 40, exp: 260, gold: [120, 210], count: 3, color: '#4b7a3a' },
  { kind: 'darkKnight', name: '黑暗騎士', hp: 580, atk: 47, exp: 330, gold: [165, 270], count: 2, color: '#3a3f5c' },
];

// ---------- 存檔：Upstash Redis REST（免費）優先，否則本機 JSON（Render 重啟會消失，僅試玩） ----------
const SAVE_FILE = path.join(__dirname, 'saves.json');
const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
let saves = {};
try { saves = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8')); } catch {}
async function loadSave(name) {
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    try {
      const r = await fetch(`${UPSTASH_URL}/get/${encodeURIComponent('knight:' + name)}`, { headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` } });
      const j = await r.json();
      if (j.result) return JSON.parse(j.result);
    } catch (e) { console.error('loadSave', e.message); }
  }
  return saves[name] || null;
}
async function storeSave(name, data) {
  saves[name] = data;
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    try {
      await fetch(`${UPSTASH_URL}/set/${encodeURIComponent('knight:' + name)}`, {
        method: 'POST', headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` }, body: JSON.stringify(data),
      });
      return;
    } catch (e) { console.error('storeSave', e.message); }
  }
  try { fs.writeFileSync(SAVE_FILE, JSON.stringify(saves)); } catch {}
}

// ---------- 世界狀態 ----------
let nextId = 1;
const players = new Map(); // id -> player
const monsters = new Map();
function spawnMonster(t) {
  const id = 'm' + (nextId++);
  // 野外生成：避開村莊安全區，越東越強（依種類分區）
  const zoneX = 545 + MONSTER_TYPES.indexOf(t) * 148;
  const x = Math.min(WORLD.w - 40, zoneX + Math.random() * 140);
  const y = 80 + Math.random() * (WORLD.h - 160);
  monsters.set(id, { id, kind: t.kind, name: t.name, color: t.color, x, y, hp: t.hp, maxHp: t.hp, atk: t.atk, exp: t.exp, gold: t.gold, homeX: x, homeY: y, targetId: null, lastAtk: 0, dir: -1 });
}
for (const t of MONSTER_TYPES) for (let i = 0; i < t.count; i++) spawnMonster(t);

const inVillage = (x, y) => x >= WORLD.village.x && x <= WORLD.village.x + WORLD.village.w && y >= WORLD.village.y && y <= WORLD.village.y + WORLD.village.h;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const randInt = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  const rel = urlPath === '/' ? 'index.html' : urlPath.slice(1);
  const fp = path.normalize(path.join(__dirname, 'public', rel));
  if (!fp.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(fp, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(fp);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400' });
    res.end(data);
  });
});

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, maxPayload: 4096 });
function broadcast(obj) {
  const s = JSON.stringify(obj);
  for (const p of players.values()) if (p.ws.readyState === 1) p.ws.send(s);
}
function snapshot() {
  return {
    t: 'state',
    players: [...players.values()].map(p => ({ id: p.id, name: p.name, x: Math.round(p.x), y: Math.round(p.y), hp: p.hp, maxHp: p.maxHp, mp: p.mp, maxMp: p.maxMp, level: p.level, exp: p.exp, gold: p.gold, dir: p.dir || 1 })),
    monsters: [...monsters.values()].map(m => ({ id: m.id, kind: m.kind, name: m.name, x: Math.round(m.x), y: Math.round(m.y), hp: m.hp, maxHp: m.maxHp, dir: m.dir || -1 })),
  };
}

wss.on('connection', (ws) => {
  let me = null;
  ws.on('message', async (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.t === 'join' && !me) {
      const name = String(msg.name || '騎士').slice(0, 12) || '騎士';
      const saved = await loadSave(name);
      me = {
        id: 'p' + (nextId++), ws, name,
        x: 290, y: 260,
        level: saved?.level || 1, exp: saved?.exp || 0, gold: saved?.gold || 0,
        maxHp: saved?.maxHp || 120, maxMp: saved?.maxMp || 40,
        atk: 12 + ((saved?.level || 1) - 1) * 2, lastMove: Date.now(), lastAtk: 0,
      };
      me.hp = me.maxHp; me.mp = me.maxMp;
      players.set(me.id, me);
      ws.send(JSON.stringify({ t: 'welcome', id: me.id, world: WORLD, saved: !!saved }));
      broadcast({ t: 'chat', name: '系統', text: `${name} 進入遊戲（Lv.${me.level}）` });
      return;
    }
    if (!me) return;
    if (msg.t === 'move') {
      const now = Date.now();
      const dt = Math.min(0.5, (now - me.lastMove) / 1000); me.lastMove = now;
      const dx = Number(msg.dx) || 0, dy = Number(msg.dy) || 0;
      const len = Math.hypot(dx, dy) || 1;
      if (dx) me.dir = dx > 0 ? 1 : -1;
      const speed = 218; // 同單人版 playerSpeed
      me.x = Math.max(20, Math.min(WORLD.w - 20, me.x + (dx / len) * speed * dt * (dx || dy ? 1 : 0)));
      me.y = Math.max(20, Math.min(WORLD.h - 20, me.y + (dy / len) * speed * dt * (dx || dy ? 1 : 0)));
    }
    if (msg.t === 'attack') {
      const now = Date.now();
      if (now - me.lastAtk < 600 || me.hp <= 0) return;
      me.lastAtk = now;
      let best = null, bd = 70;
      for (const m of monsters.values()) { const d = dist(me, m); if (d < bd) { bd = d; best = m; } }
      if (!best) return;
      const dmg = randInt(Math.round(me.atk * 0.8), Math.round(me.atk * 1.25));
      best.hp -= dmg; best.targetId = me.id;
      me.dir = best.x >= me.x ? 1 : -1;
      broadcast({ t: 'hit', targetId: best.id, attackerId: me.id, dmg, by: me.name });
      if (best.hp <= 0) {
        const gold = randInt(best.gold[0], best.gold[1]);
        me.gold += gold; me.exp += best.exp;
        broadcast({ t: 'chat', name: '系統', text: `${me.name} 打倒 ${best.name}，經驗 +${best.exp}、金幣 +${gold}` });
        const type = MONSTER_TYPES.find(t => t.kind === best.kind);
        monsters.delete(best.id);
        setTimeout(() => spawnMonster(type), 5000);
        const need = me.level * 100;
        if (me.exp >= need) {
          me.exp -= need; me.level++;
          me.maxHp += randInt(2, 10); me.maxMp += randInt(1, 5); // 同單人版升級隨機成長
          me.hp = me.maxHp; me.mp = me.maxMp; me.atk += 2;
          broadcast({ t: 'chat', name: '系統', text: `${me.name} 升級到 Lv.${me.level}！` });
        }
        storeSave(me.name, { level: me.level, exp: me.exp, gold: me.gold, maxHp: me.maxHp, maxMp: me.maxMp });
      }
    }
    if (msg.t === 'chat') {
      const text = String(msg.text || '').slice(0, 120);
      if (text) broadcast({ t: 'chat', name: me.name, text });
    }
  });
  ws.on('close', () => {
    if (me) {
      storeSave(me.name, { level: me.level, exp: me.exp, gold: me.gold, maxHp: me.maxHp, maxMp: me.maxMp });
      players.delete(me.id);
      broadcast({ t: 'chat', name: '系統', text: `${me.name} 離開遊戲` });
    }
  });
});

// ---------- 遊戲迴圈 ----------
setInterval(() => {
  const now = Date.now();
  for (const m of monsters.values()) {
    const target = m.targetId ? players.get(m.targetId) : null;
    if (target && target.hp > 0 && !inVillage(target.x, target.y) && dist(m, target) < 320) {
      const d = dist(m, target);
      m.dir = target.x >= m.x ? 1 : -1;
      if (d > 34) { m.x += ((target.x - m.x) / d) * 9; m.y += ((target.y - m.y) / d) * 9; }
      else if (now - m.lastAtk > 1200) {
        m.lastAtk = now;
        const dmg = Math.max(1, randInt(Math.round(m.atk * 0.7), m.atk));
        target.hp -= dmg;
        broadcast({ t: 'hit', targetId: target.id, attackerId: m.id, dmg, by: m.name });
        if (target.hp <= 0) {
          broadcast({ t: 'chat', name: '系統', text: `${target.name} 被 ${m.name} 打倒，回到村莊` });
          target.x = 290; target.y = 260; target.hp = target.maxHp; target.mp = target.maxMp; m.targetId = null;
        }
      }
    } else {
      m.targetId = null;
      if (Math.random() < 0.1) { const wx = randInt(-14, 14); m.x += wx; m.y += randInt(-14, 14); if (wx) m.dir = wx > 0 ? 1 : -1; }
      m.x = Math.max(540, Math.min(WORLD.w - 30, m.x));
      m.y = Math.max(40, Math.min(WORLD.h - 40, m.y));
    }
  }
  if (players.size) broadcast(snapshot());
}, TICK_MS);

// 自然回血回魔：HP ceil(等級/2)~等級、MP ceil(等級/10)~ceil(等級/5)，整數（同單人版）
setInterval(() => {
  for (const p of players.values()) {
    if (p.hp <= 0) continue;
    p.hp = Math.min(p.maxHp, p.hp + randInt(Math.ceil(p.level / 2), p.level));
    p.mp = Math.min(p.maxMp, p.mp + randInt(Math.max(1, Math.ceil(p.level / 10)), Math.max(1, Math.ceil(p.level / 5))));
  }
}, REGEN_MS);

server.listen(PORT, () => console.log(`knight-multiplayer listening on ${PORT}, save=${UPSTASH_URL ? 'upstash' : 'local-file(試玩,重啟消失)'}`));
