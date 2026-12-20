// 模擬兩個客戶端：加入、移動、聊天、打怪，驗證多人同步
const WebSocket = require('ws');
const URL = process.env.TEST_URL || 'ws://localhost:3000';
function client(name) {
  const ws = new WebSocket(URL);
  const c = { ws, name, id: null, states: [], chats: [] };
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name })));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'welcome') c.id = m.id;
    if (m.t === 'state') c.states.push(m);
    if (m.t === 'chat') c.chats.push(m);
  });
  return c;
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const a = client('添財'), b = client('朋友');
  await sleep(800);
  console.log('A id', a.id, 'B id', b.id);
  // A 向東走 3 秒（往野外），B 跟著走
  for (let i = 0; i < 30; i++) {
    a.ws.send(JSON.stringify({ t: 'move', dx: 1, dy: 0.2 }));
    b.ws.send(JSON.stringify({ t: 'move', dx: 1, dy: -0.1 }));
    await sleep(100);
  }
  a.ws.send(JSON.stringify({ t: 'chat', text: '一起打怪！' }));
  // 兩人持續攻擊附近怪 6 秒，同時往東找怪
  for (let i = 0; i < 80; i++) {
    for (const c of [a, b]) {
      const st = c.states[c.states.length - 1];
      const me = st?.players.find(p => p.id === c.id);
      const m = st?.monsters.filter(m=>m.hp>0).sort((x,y)=>Math.hypot(x.x-me.x,x.y-me.y)-Math.hypot(y.x-me.x,y.y-me.y))[0];
      if (me && m) c.ws.send(JSON.stringify({ t: 'move', dx: m.x - me.x, dy: m.y - me.y }));
      c.ws.send(JSON.stringify({ t: 'attack' }));
    }
    await sleep(150);
  }
  await sleep(500);
  const lastA = a.states[a.states.length - 1];
  const lastB = b.states[b.states.length - 1];
  console.log('A 看到的玩家:', lastA.players.map(p => `${p.name}@(${p.x},${p.y}) Lv.${p.level} HP${p.hp}/${p.maxHp} 金${p.gold}`).join(' | '));
  console.log('B 看到的玩家:', lastB.players.map(p => `${p.name}@(${p.x},${p.y})`).join(' | '));
  console.log('怪物數量:', lastA.monsters.length);
  console.log('B 收到的聊天:', b.chats.map(c => c.name + ':' + c.text).join(' / '));
  const ok = a.id && b.id && lastA.players.length === 2 && lastB.players.length === 2
    && b.chats.some(c => c.text.includes('一起打怪'))
    && Math.max(...a.states.map(st=>st.players.find(p=>p.id===a.id)?.x||0)) > 800
    && a.chats.some(c=>c.text.includes('打倒'));
  console.log(ok ? '✅ 雙客戶端同步測試通過' : '❌ 測試失敗');
  a.ws.close(); b.ws.close();
  process.exit(ok ? 0 : 1);
})();
