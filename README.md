# 騎士傳 多人試玩版（Render 免費方案）

讓真人朋友用同一個連結進同一張地圖、看到彼此移動/名字/血條、一起打怪聊天的最小可行版。
Muse 內的「騎士傳空間」單人版完全沒動，存檔（Lv.51）不受影響；這是獨立的新專案。

## 架構
- **伺服器**：Node.js + `ws`（免費開源 MIT；已查核：2026-12 有 DoS 安全公告，修復版為 8.23.4，本專案指定 `^8.23.4`，無木馬類負評）。伺服器權威：怪物 AI、戰鬥傷害、經驗/金幣/升級、自然回血回魔（HP 隨機 ceil(等級/2)~等級、MP ceil(等級/10)~ceil(等級/5)，每 5 秒，同單人版公式）都在伺服器算，玩家移動半權威（伺服器限速 218，同單人版速度）。
- **前端**：Phaser 3（CDN 載入），畫面已升級為單人版同風格（2026-12-20）：AI 生成原創手繪素材（主角銀甲藍紅獅紋罩袍黑披風騎士 4 幀走路＋4 幀揮劍、7 種怪物各 4 幀走路、半木建築/噴泉/路燈/攤位/水井/樹木、泥土/草地/石板/湖水地面），去背對齊腳底後打包成 `public/assets/atlas.webp`（約 507KB）＋`atlas.json`，首載約 0.55MB。村莊安全區（石板地＋建築）+ 野外一張地圖（1600×1200，東南湖泊，越東怪越強：史萊姆→野狼→哥布林→骷髏兵→巨魔→邪惡蜥蜴→黑暗騎士，共 36 隻，數值沿用單人版試算表）、名字/等級/紅色血條、底部 HP/MP 條與經驗金幣、訊息欄左下縮小可捲動、攻擊鈕。**強制橫向**（直向手機整體旋轉填滿，右上「⇄」可切直向，點地座標已校正旋轉）。操作：點地移動、點怪自動走過去打、左半邊拖曳搖桿、WASD/方向鍵、攻擊鈕打最近的怪；攻擊有揮劍動畫、受擊閃紅＋傷害數字。素材原始圖在 `assets-src/`，重新打包跑 `python3 tools/process_assets.py`（不用上傳 assets-src 與 tools）。
- **同步**：WebSocket 20Hz 廣播狀態（2026-12-20 順暢度優化，見下方），512MB 免費方案綽綽有餘（幾十人同時玩沒問題）。

## 存檔（重要）
Render 免費方案本機檔案重啟就消失，所以設計兩層：
1. **預設（試玩）**：存本機 `saves.json`（等級/經驗/金幣/HP上限/MP上限，依名字辨識角色）。Render 休眠喚醒/重新部署後存檔會消失——試玩階段可接受，但要先跟朋友講明。
2. **建議（正式）**：免費外部資料庫 **Upstash Redis**（不用綁卡）。程式已支援：在 Render 環境變數設定 `UPSTASH_REDIS_REST_URL` 與 `UPSTASH_REDIS_REST_TOKEN` 後自動改存 Upstash，重啟不消失。替代選項：Neon/Supabase 免費 Postgres（需改程式用 SQL，適合之後裝備/背包複雜資料時再換）。

## 部署到 Render（添財自己做的步驟，不用綁卡）
1. 到 https://render.com 用 Google 或 GitHub 帳號註冊（免費方案不用信用卡）。
2. 把這個專案放到 GitHub（我可以幫忙整理成 repo 內容，帳號要你自己的），或用 Render 的「New → Web Service」連接 repo。
3. Render 會讀 `render.yaml` 自動設定：新加坡 region、免費方案、啟動指令 `npm start`、健康檢查 `/healthz`。若手動建立：Runtime 選 Node、Region 選 Singapore、Plan 選 Free、Build Command `npm install`、Start Command `npm start`。
4. 部署完成會得到一個 `https://knight-multiplayer.onrender.com` 之類的網址，把連結傳給朋友，輸入名字就能一起玩。
5. （選用）到 https://upstash.com 註冊免費 Redis，把 REST URL/Token 填進 Render 的 Environment，存檔就持久了。

## Render 免費方案限制
- **休眠**：15 分鐘沒人連線就睡著，下一個人開啟要等約 1 分鐘喚醒（登入畫面已註明）。朋友約好時間一起上就沒差。
- **記憶體 512MB**：本專案用量很低，沒問題。
- **存檔**：見上，未設 Upstash 前重啟消失。
- 之後若搬到 Oracle 大阪或樹莓派，這份程式不用改，直接跑 `npm start` 即可。

## 本機測試結果
- 2026-12-20 初版：`npm install` 後啟動伺服器，`/healthz` 回 ok、首頁 HTTP 200；`npm test` 雙客戶端（添財＋朋友）加入同一地圖、互相看到位置/血條、聊天互通、打倒哥布林/野狼拿經驗金幣、朋友升 Lv.2、存檔正確寫入。**✅ 通過**
- 2026-12-20 畫面升級版：伺服器啟動、`/healthz` ok、首頁/atlas.webp/atlas.json 皆 HTTP 200；`npm test` 雙客戶端再次通過（怪物 36 隻、聊天互通、打倒史萊姆/哥布林拿經驗金幣）；前端 JS 語法檢查通過、atlas 53 幀齊全；以 atlas 幀合成模擬畫面檢查比例與去背（無洋紅邊）。無頭瀏覽器不可用，實際手機橫向/觸控手感待添財實機確認。

## 更新部署（畫面升級版）
GitHub repo 需更新/新增：`server.js`、`public/index.html`、新增 `public/assets/atlas.webp`、`public/assets/atlas.json`（README 可選）。上傳後到 Render 服務頁按 **Manual Deploy → Deploy latest commit**（目前以 Public Git Repository 連接，不會自動部署）。

## 後續完整移植計畫（分階段）
1. ~~素材與操作~~ ✅ 2026-12-20 完成（多幀動畫、強制橫向、搖桿/點怪自動攻擊、訊息欄捲動）；小地圖未做。
2. **裝備系統**：六欄裝備、隨機掉落（掉率沿用 GM 設定 1%）、背包 80 格、衝裝與卷軸、史詩/傳說爆擊；存檔改 Postgres。
3. **技能與 NPC**：強力一擊、火球術 2×2、治癒術、藥水、商人/卷軸商人、自動練功（多人版需防掛機規則）。
4. **Boss 與洞穴**：深淵魔王真實時間重生、冒險洞穴 5 層隨機地圖（多人同層同步）、傳送卷軸。
5. **GM 後台**：把單人版 GM 分頁設定搬到伺服器端，數值與 Google 試算表同步流程沿用。
6. **帳號**：目前用名字辨識角色（同名會共用存檔），正式版加密碼或 Google 登入。

## 全系統同步版（2026-12-20，待添財說上傳改版才部署）
除 GM 後台外，全部系統同步 Muse 單機版：裝備六欄/掉落/背包80格/篩選/賣錢、衝裝（武卷1000/防卷500、+6安全、失敗消失、放大鏡）、技能（強力一擊/火球2x2/治癒/藥水）、NPC（治療師/藥水商人/村長/卷軸商人阿嵐）、自動練功、深淵魔王（真實時間倒數360分重生、半徑50格）、冒險洞穴5層（同層共享隨機地圖、玩家互相可見、baseMult×3每層+50%、墮落天使每深一層掉寶+0.1%、上下樓按按鈕、傳送卷軸雙擊隨機落點避出入口+1秒無敵）、設定齒輪/小地圖/低血閃紅/回村/改名、音樂音效（WebAudio原創合成、開關音量、切背景停止）、Upstash完整存檔（裝備/背包/卷軸/位置/洞穴樓層/Boss倒數，舊存檔相容）。
數值為 GM 生效值（掉裝率1%等），集中在 server.js CFG；GM 後台不做。
洞穴設計：每層一張伺服器共享隨機地圖，同層玩家互相可見、一起打怪；地圖在伺服器啟動時生成（Render 重啟換新地圖）。
測試：`KNIGHT_TEST=1 PORT=3100 node server.js` 後 `TEST_URL=ws://localhost:3100 npm run test:full`（需預置高等測試角色，見 test/full-systems.js）。
部署需上傳：server.js、public/index.html、public/assets/atlas2.webp、public/assets/atlas2.json、README.md、package.json、test/full-systems.js（可選）。

## 順暢度優化（2026-12-20）
- 伺服器 tick 100ms→50ms（10Hz→20Hz snapshot）；怪物追擊步距與隨機遊走機率同步換算（90 單位/秒、遊走頻率不變），怪物速度/攻擊頻率/傷害數值不變。
- snapshot 精簡：NPC/洞口/樓梯/洞穴地圖等靜態資料只在進區域第一包送；怪物/玩家名字、種類、上限血量只送一次，之後動態包只送 `[id,x,y,hp,dir]` 陣列。野外穩態每包約 5,452→1,134 bytes，流量約 56→23 KB/秒/人（頻率加倍但流量減半以上）；洞穴地圖不再每包重送。
- 前端：其他玩家/怪物改時間型插值（兩包之間線性移動）；自己角色本地移動預測（218 單位/秒）＋輕校正，不被伺服器拉回抖動；移動指令 100ms→50ms；小地圖/傳送按鈕更新節流 150ms；名字/血條沒變不重畫。點地/搖桿/攻擊鈕/自動練功/強制橫向滿格維持。
- `me` 資料內容沒變不重送（regen 每 5 秒）；靜態素材快取加 `immutable` 與 Content-Length（index.html 仍 no-cache）。
- 存檔格式未改，Upstash 舊存檔相容。測試：`node --check server.js`、前端 JS 語法、`/healthz`、首頁 200、`npm test` 雙客戶端、`npm run test:full` 全系統 17 項皆通過。
- 部署需上傳：`server.js`、`public/index.html`、`README.md`（`test/two-clients.js`、`test/full-systems.js` 可選，配合新 snapshot 格式）。上傳後 Render Manual Deploy。
