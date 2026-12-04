/**
 * 報名網站「加速層」（Cloudflare Pages Functions）
 *
 * 放在網站專案的 functions/api/ 資料夾，跟網站一起用 Git 推上去就會自動生效，
 * 不需要在 Cloudflare 另外建立 Worker，也不用設定變數。
 *
 *   GET  /api/batches  → 課程梯次（年度、金額、名額、候補人數…）。先回覆記住的資料（很快），
 *                         超過 30 秒才在背景向 Google 後台更新，民眾不用等。
 *   POST /api/submit   → 轉送報名到 Google 後台；成功後立刻在背景更新名額。
 *
 * 報名資料、名額判斷、正取／候補，全部仍由 Google Apps Script ＋ 試算表處理；這裡不存任何資料。
 * 這支程式壞掉或沒有部署時，網站會自動改回直接連 Google（只是比較慢），報名不會中斷。
 */

// 後台網址（和 js/config.js 的 SHEETS_API_URL 相同；這串網址本來就是公開的）。
// 之後若換了新的後台網址，請兩個地方一起改；或在 Cloudflare Pages 設定變數 APPS_SCRIPT_URL（優先使用）。
const DEFAULT_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxLwDZHrheyHgyb1dN6ocY0x7qvTY5ra_400IftI2NBOBJNG3jq_1L6wKxxDU9Q6Tk/exec';

const FRESH_MS = 30 * 1000;        // 30 秒內視為最新
const MAX_BODY = 200000;           // 與後台上限一致
const CACHE_KEY = 'https://hcmccu-fast.internal/batches';

let memo = null;                   // 同一個執行環境內的記憶體快取 { text, at }

function backendUrl(env) { return (env && env.APPS_SCRIPT_URL) || DEFAULT_APPS_SCRIPT_URL; }

function json(body, extra) {
  return new Response(body, { status: 200, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extra || {}) });
}

/* 向 Google 後台拿最新梯次並記住；失敗回傳 null（不會蓋掉舊資料） */
async function refresh(env) {
  try {
    const base = backendUrl(env);
    const res = await fetch(base + (base.includes('?') ? '&' : '?') + 'action=batches', { redirect: 'follow' });
    if (!res.ok) return null;
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch (e) { return null; }
    if (!data || data.ok !== true) return null;
    memo = { text, at: Date.now() };
    try {
      await caches.default.put(new Request(CACHE_KEY), new Response(text, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=86400', 'X-Cached-At': String(memo.at) } }));
    } catch (e) { /* Cache API 不能用也沒關係，只剩記憶體快取 */ }
    return text;
  } catch (e) {
    return null;
  }
}

async function readStored() {
  if (memo) return memo;
  try {
    const hit = await caches.default.match(new Request(CACHE_KEY));
    if (hit) { memo = { text: await hit.text(), at: Number(hit.headers.get('X-Cached-At') || 0) }; return memo; }
  } catch (e) { /* 忽略 */ }
  return null;
}

async function handleBatches(context) {
  const stored = await readStored();
  if (stored) {
    const age = Date.now() - stored.at;
    if (age > FRESH_MS) context.waitUntil(refresh(context.env));       // 舊了：這位民眾先拿現成的，背景更新給下一位
    return json(stored.text, { 'X-Cache': age > FRESH_MS ? 'STALE' : 'HIT', 'X-Cache-Age': String(Math.round(age / 1000)) });
  }
  const text = await refresh(context.env);                              // 第一次：只好等後台
  return text ? json(text, { 'X-Cache': 'MISS' }) : json(JSON.stringify({ ok: false, error: '後台暫時無法連線' }), { 'X-Cache': 'ERROR' });
}

async function handleSubmit(context) {
  const body = await context.request.text();
  if (!body || body.length > MAX_BODY) return json(JSON.stringify({ ok: false, error: '資料格式不正確或太大' }));
  let result;
  try {
    const res = await fetch(backendUrl(context.env), { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body });
    result = await res.text();
    JSON.parse(result);
  } catch (e) {
    return json(JSON.stringify({ ok: false, error: '後台暫時無法處理，請稍後再試' }));
  }
  context.waitUntil(refresh(context.env));          // 名額已變動：背景立刻更新
  return json(result);
}


/* ====================== 新版：設定存在 Cloudflare KV ====================== */

import { publicPayload, adminView, normalizeBatchInput, normalizeYears, normalizeForms, normalizeNews, normalizeFees, normalizeCalc, normalizeHero, heroImageIds, normalizePage, pageImageIds, pageFileIds, PAGE_KEYS, configFromLegacy, emptyConfig, computeBatch } from '../_lib/core.js';
import { requireAdmin, verifySigned, hmacHex } from '../_lib/auth.js';

const KV_CONFIG = 'config', KV_COUNTS = 'counts';

function kv(env) { return env && env.HCMCCU_KV; }
/* Cloudflare KV 的 cacheTtl 最少 30 秒（小於 30 會被拒絕）。
   同一個執行環境剛寫入的資料，一分鐘內直接用記憶體裡的（確保「剛儲存就讀得到」）。 */
const recent = {};
async function getDoc(env, key, ttl) {
  const store = kv(env); if (!store) return null;
  const r = recent[key];
  if (r && Date.now() - r.at < 60000) return JSON.parse(r.text);
  try { return await store.get(key, { type: 'json', cacheTtl: Math.max(30, ttl || 30) }); } catch (e) { return null; }
}
async function putDoc(env, key, obj) {
  const text = JSON.stringify(obj);
  await kv(env).put(key, text);
  recent[key] = { text, at: Date.now() };
}

const ok = (obj, extra) => json(JSON.stringify(Object.assign({ ok: true }, obj)), extra);
const fail = (msg, status) => new Response(JSON.stringify({ ok: false, error: msg }), { status: status || 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

/* 來源開關：KV 的 mode = 'sheet' 時，網站與報名一律走 Google 試算表（舊流程）；其他（預設）= 用管理後台的設定 */
async function getMode(env, ttl) { const m = await getDoc(env, 'mode', ttl === undefined ? 30 : ttl); return m && m.source === 'sheet' ? 'sheet' : 'cloudflare'; }

function hasConfig(cfg) { return !!(cfg && (cfg.batches || []).length > 0); }   // 一個梯次都沒有 = 視為還沒設定好，網站繼續走 Google，不會整站暫停

async function handleBatchesNew(context) {
  if ((await getMode(context.env)) === 'sheet') return null;
  const cfg = await getDoc(context.env, KV_CONFIG, 30);
  if (!hasConfig(cfg)) return null;                         // 還沒啟用新版設定 → 走舊的（Google 後台）
  const counts = await getDoc(context.env, KV_COUNTS, 30);
  return json(JSON.stringify(publicPayload(cfg, counts, Date.now())), { 'X-Source': 'kv' });
}

function findField(fields, key) {
  if (!Array.isArray(fields)) return '';
  for (const f of fields) if (f && f.k === key) return String(f.v == null ? '' : f.v).trim();
  return '';
}

/* Cloudflare Turnstile 驗證（在 Cloudflare 端做，比轉到 Apps Script 再驗快很多）。密鑰放在 Pages 變數 TURNSTILE_SECRET */
async function verifyTurnstileEdge(env, token, ip) {
  if (!token || String(token).length > 4096) return { ok: false, error: '請先勾選「我不是機器人」驗證後再送出' };
  try {
    const form = new FormData();
    form.append('secret', String(env.TURNSTILE_SECRET).trim());
    form.append('response', String(token));
    if (ip) form.append('remoteip', ip);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const r = await res.json();
    if (r && r.success) return { ok: true };
    return { ok: false, error: '機器人驗證未通過或已逾時，請重新勾選驗證後再送出' };
  } catch (e) {
    return { ok: false, error: '驗證服務暫時無法連線，請稍後再試' };
  }
}

async function handleSubmitNew(context) {
  const { env, request } = context;
  if ((await getMode(env)) === 'sheet') return null;
  const cfg = await getDoc(env, KV_CONFIG, 30);
  if (!hasConfig(cfg) || !env.SYNC_SECRET) return null;     // 沒設定好 → 舊流程
  const body = await request.text();
  if (!body || body.length > MAX_BODY) return json(JSON.stringify({ ok: false, error: '資料格式不正確或太大' }));
  let data;
  try { data = JSON.parse(body); } catch (e) { return json(JSON.stringify({ ok: false, error: '資料格式不正確' })); }
  if (!data || typeof data !== 'object') return json(JSON.stringify({ ok: false, error: '資料格式不正確' }));
  const f = (cfg.forms || {})[data.formType];
  if (f && f.open === false) return json(JSON.stringify({ ok: false, error: f.message || '此表單目前暫停受理' }));

  // 防機器人（在 Cloudflare 這一關就擋掉，不會打擾到試算表）
  if (data.hp || (Number(data.elapsedMs) || 0) < 3000) {
    return json(JSON.stringify({ ok: true, receipt: 'X-' + String(data.submissionId || 'BOT').slice(0, 6).toUpperCase() }));   // 假裝成功，不記錄
  }
  let humanChecked = false;
  if (env.TURNSTILE_SECRET) {
    const t = await verifyTurnstileEdge(env, data.cfToken, request.headers.get('CF-Connecting-IP'));
    if (!t.ok) return json(JSON.stringify({ ok: false, error: t.error }));
    humanChecked = true;
  }
  data.humanChecked = humanChecked;                           // 一律由這裡決定，網站端送來的不算數
  delete data.cfToken;
  const bodyOut = JSON.stringify(data);

  let batch = null;
  const batchId = findField(data.fields, '梯次代碼');
  if (batchId) {
    const b = (cfg.batches || []).find(x => x.course === data.formType && x.id === batchId);
    if (b) batch = { id: b.id, name: b.name || '', term: b.term || '', fee: String(b.fee || (cfg.fees || {})[b.course] || ''),  show: b.show !== false, forceClosed: !!b.forceClosed, closedReason: b.closedReason || '', regEnd: b.regEnd || '', totalQuota: typeof b.totalQuota === 'number' ? b.totalQuota : null, quota: typeof b.quota === 'number' ? b.quota : null, waitlistQuota: typeof b.waitlistQuota === 'number' ? b.waitlistQuota : 0 };
  }
  const ts = String(Date.now());
  const inner = JSON.stringify({ payload: bodyOut, batch });
  const sig = await hmacHex(`${ts}.${inner}`, env.SYNC_SECRET);
  let text, result;
  try {
    const res = await fetch(backendUrl(env), { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ cf: 1, ts, sig, inner }) });
    text = await res.text();
    result = JSON.parse(text);
  } catch (e) {
    return json(JSON.stringify({ ok: false, error: '後台暫時無法處理，請稍後再試' }));
  }
  if (result && result.ok && !result.duplicate && batchId && result.category) {
    context.waitUntil((async () => {                         // 先把這一筆算進去，民眾重新整理就看到新名額（1 分鐘內會被試算表的真實數字校正）
      try {
        const doc = (await getDoc(env, KV_COUNTS, 1)) || { counts: {} };
        doc.counts = doc.counts || {};
        const key = `${data.formType}|${batchId}`;
        const c = doc.counts[key] || { main: 0, wait: 0 };
        if (result.category === '候補') c.wait++; else c.main++;
        doc.counts[key] = c;
        await putDoc(env, KV_COUNTS, doc);
      } catch (e) { /* 忽略 */ }
    })());
  }
  return json(text);
}

async function handleSync(context) {
  const { env, request } = context;
  const body = await request.text();
  const good = await verifySigned(request.headers.get('X-Ts'), body, request.headers.get('X-Sig'), env.SYNC_SECRET);
  if (!good) return fail('簽章不正確（Cloudflare 這邊密鑰長度 ' + String(env.SYNC_SECRET || '').trim().length + '，時間差 ' + Math.round((Date.now() - Number(request.headers.get('X-Ts') || 0)) / 1000) + ' 秒，內容長度 ' + body.length + '）', 401);
  if (!kv(env)) return fail('尚未綁定 KV（HCMCCU_KV）', 500);
  let d;
  try { d = JSON.parse(body); } catch (e) { return fail('格式不正確', 400); }
  const prev = (await getDoc(env, KV_COUNTS, 1)) || {};
  await putDoc(env, KV_COUNTS, { counts: d.counts || {}, sheets: d.sheets || prev.sheets || {}, spreadsheetUrl: d.spreadsheetUrl || prev.spreadsheetUrl || '', updatedAt: new Date().toISOString() });
  return ok({});
}

/* ---------------- 管理後台 API（一律要通過 Cloudflare Access 驗證） ---------------- */

/* ---------------- 公告圖片（存在 KV，key = img:<id>，內容是圖片本身，metadata 記格式與大小） ---------------- */
const IMG_MAX = 1500000;            // 單張上限約 1.5MB（後台上傳前會先壓縮，通常只有 200～400KB）
const IMG_ID = /^[a-f0-9]{16}$/;
function sniffImage(u8) {
  if (u8.length > 12 && u8[0] === 0xFF && u8[1] === 0xD8 && u8[2] === 0xFF) return 'image/jpeg';
  if (u8.length > 12 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47) return 'image/png';
  if (u8.length > 12 && String.fromCharCode(...u8.slice(0, 4)) === 'RIFF' && String.fromCharCode(...u8.slice(8, 12)) === 'WEBP') return 'image/webp';
  return '';
}
async function handleImageGet(context, id) {
  if (!IMG_ID.test(id) || !kv(context.env)) return new Response('Not found', { status: 404 });
  const r = await kv(context.env).getWithMetadata('img:' + id, { type: 'arrayBuffer', cacheTtl: 3600 });
  if (!r || !r.value) return new Response('Not found', { status: 404 });
  const type = (r.metadata && r.metadata.type) || 'image/jpeg';
  return new Response(r.value, { status: 200, headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' } });
}
function usedImageIds(cfg) {                                    // 公告和網站內容頁面正在使用的圖片
  const set = new Set();
  ((cfg && cfg.news) || []).forEach(n => (n.images || []).forEach(i => set.add(i)));
  pageImageIds(cfg || {}).forEach(i => set.add(i));
  heroImageIds(cfg || {}).forEach(i => set.add(i));
  return set;
}
async function imageUsage(env) {
  let count = 0, bytes = 0, files = 0, fileBytes = 0, cursor;
  try {
    do {
      const l = await kv(env).list({ cursor });
      (l.keys || []).forEach(k => {
        const size = (k.metadata && k.metadata.size) || 0;
        if (k.name.startsWith('img:')) { count++; bytes += size; } else if (k.name.startsWith('file:')) { files++; fileBytes += size; }
      });
      cursor = l.list_complete ? null : l.cursor;
    } while (cursor);
  } catch (e) { /* 忽略 */ }
  return { count, bytes, files, fileBytes };
}
async function deleteImages(env, ids) { for (const id of ids) { try { await kv(env).delete('img:' + id); } catch (e) { /* 忽略 */ } } }
async function deleteFiles(env, ids) { for (const id of ids) { try { await kv(env).delete('file:' + id); } catch (e) { /* 忽略 */ } } }
const FILE_MAX = 8000000;            // PDF 上限約 8MB
async function handleFileGet(context, id) {
  if (!IMG_ID.test(id) || !kv(context.env)) return new Response('Not found', { status: 404 });
  const r = await kv(context.env).getWithMetadata('file:' + id, { type: 'arrayBuffer', cacheTtl: 3600 });
  if (!r || !r.value) return new Response('Not found', { status: 404 });
  const name = encodeURIComponent((r.metadata && r.metadata.name) || '檔案.pdf');
  return new Response(r.value, { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': "inline; filename*=UTF-8''" + name, 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' } });
}

async function loadAdminState(env) {
  const cfg = (await getDoc(env, KV_CONFIG, 1)) || emptyConfig();
  const counts = await getDoc(env, KV_COUNTS, 1);
  return { cfg, counts };
}
function stamp(cfg, email) { cfg.updatedAt = new Date().toISOString(); cfg.updatedBy = email; return cfg; }

function av(env, cfg, counts, now) { const v = adminView(cfg, counts, now); if (!v.sheetUrl && env.SHEET_URL) v.sheetUrl = String(env.SHEET_URL); return v; }   // 還沒收到同步時，可用變數 SHEET_URL 指定試算表網址

async function handleAdmin(context, path) {
  const { env, request } = context;
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return fail(auth.error, auth.status);
  if (!kv(env)) return fail('尚未綁定 KV（變數名稱 HCMCCU_KV）', 500);
  const sub = path.replace(/^\/api\/admin\/?/, '');
  const now = Date.now();
  try {
    if (request.method === 'GET' && sub === 'diag') {          // 診斷：Cloudflare 向 Google 讀梯次，回報看到什麼
      const base = backendUrl(env); const url = base + (base.includes('?') ? '&' : '?') + 'action=batches';
      let info = { url: url.replace(/(\/s\/.{8}).*(\/exec.*)/, '$1…$2') };
      try {
        const res = await fetch(url, { redirect: 'follow' }); const text = await res.text();
        info.status = res.status; info.contentType = res.headers.get('content-type'); info.length = text.length; info.head = text.slice(0, 300);
        try { const d = JSON.parse(text); info.json = true; info.ok = d.ok; info.courses = Object.keys(d.courses || {}).map(k => k + ':' + (d.courses[k] || []).length); info.error = d.error; } catch (e) { info.json = false; }
      } catch (e) { info.fetchError = String(e && e.message || e); }
      return ok({ diag: info });
    }
    if (request.method === 'GET' && sub === 'state') {
      const { cfg, counts } = await loadAdminState(env);
      return ok({ ...av(env, cfg, counts, now), email: auth.email, mode: await getMode(env, 1), images: await imageUsage(env) });
    }
    if (request.method !== 'POST') return fail('不支援的操作', 405);
    if (sub === 'image') {                                      // 上傳一張公告圖片（內容就是圖片檔本身）
      const buf = await request.arrayBuffer();
      if (!buf.byteLength) return fail('沒有收到圖片');
      if (buf.byteLength > IMG_MAX) return fail('圖片太大（上限約 1.5MB），請換小一點的圖');
      const type = sniffImage(new Uint8Array(buf));
      if (!type) return fail('只能上傳 JPG、PNG、WebP 圖片');
      const idBytes = crypto.getRandomValues(new Uint8Array(8));
      const id = Array.from(idBytes).map(b => b.toString(16).padStart(2, '0')).join('');
      await kv(env).put('img:' + id, buf, { metadata: { type, size: buf.byteLength, by: auth.email, at: new Date().toISOString() } });
      return ok({ id, url: '/api/img/' + id, size: buf.byteLength });
    }
    if (sub === 'file') {                                       // 上傳一個 PDF（內容就是檔案本身，檔名放在 X-Filename）
      const buf = await request.arrayBuffer();
      if (!buf.byteLength) return fail('沒有收到檔案');
      if (buf.byteLength > FILE_MAX) return fail('檔案太大（上限約 8MB）');
      const u8 = new Uint8Array(buf);
      if (String.fromCharCode(...u8.slice(0, 5)) !== '%PDF-') return fail('只能上傳 PDF 檔');
      let name = '檔案.pdf'; try { name = decodeURIComponent(request.headers.get('X-Filename') || '') || name; } catch (e) { /* 用預設 */ }
      name = name.replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 100);
      const id = Array.from(crypto.getRandomValues(new Uint8Array(8))).map(b => b.toString(16).padStart(2, '0')).join('');
      await kv(env).put('file:' + id, buf, { metadata: { type: 'application/pdf', name, size: buf.byteLength, by: auth.email, at: new Date().toISOString() } });
      return ok({ id, url: '/api/file/' + id, name, size: buf.byteLength });
    }
    let input;
    try { input = JSON.parse((await request.text()) || '{}'); } catch (e) { return fail('資料格式不正確', 400); }
    if (sub === 'mode') {
      const src = input.source === 'sheet' ? 'sheet' : 'cloudflare';
      if (src === 'cloudflare') {
        const c0 = (await getDoc(env, KV_CONFIG, 1)) || emptyConfig();
        if (!hasConfig(c0)) return fail('還沒有任何課程梯次設定，不能切到「Cloudflare 設定」。請先匯入或新增梯次。');
      }
      await putDoc(env, 'mode', { source: src, at: new Date().toISOString(), by: auth.email });
      const st0 = await loadAdminState(env);
      return ok({ ...av(env, st0.cfg, st0.counts, now), email: auth.email, mode: src });
    }
    const { cfg, counts } = await loadAdminState(env);
    cfg.batches = cfg.batches || [];

    if (sub === 'batch') {
      const row = String(input.row || '');
      const idx = row ? cfg.batches.findIndex(b => `${b.course}|${b.id}` === row) : -1;
      if (row && idx < 0) return fail('找不到這個梯次，可能已被刪除，請重新整理');
      const b = normalizeBatchInput(input.batch, idx >= 0 ? cfg.batches[idx] : null, cfg.batches);
      if (idx >= 0) cfg.batches[idx] = b; else cfg.batches.push(b);
    } else if (sub === 'batch-delete') {
      const row = String(input.row || '');
      const idx = cfg.batches.findIndex(b => `${b.course}|${b.id}` === row);
      if (idx < 0) return fail('找不到這個梯次');
      const c = ((counts && counts.counts) || {})[row] || {};
      if ((c.main || 0) + (c.wait || 0) > 0) return fail('這個梯次已經有人報名，不能刪除（會對不到報名資料）。請改成「不顯示在網站」。');
      cfg.batches.splice(idx, 1);
    } else if (sub === 'years') {
      cfg.years = normalizeYears(input.years, cfg.years);
    } else if (sub === 'fees') {                                 // 課程費用（每個課程一個金額，所有梯次沿用）
      cfg.fees = normalizeFees(input.fees, cfg.fees);
      (Array.isArray(input.clearBatchFees) ? input.clearBatchFees : []).forEach(course => {
        (cfg.batches || []).forEach(b => { if (b.course === course) delete b.fee; });
      });
    } else if (sub === 'calc') {                                 // 勞健保試算：級距與費用
      cfg.calc = normalizeCalc(input.calc, cfg.calc);
    } else if (sub === 'calc-reset') {
      delete cfg.calc;
    } else if (sub === 'forms') {
      cfg.forms = normalizeForms(input.forms, cfg.forms);
    } else if (sub === 'image-gc') {                           // 清除沒有被任何公告使用的圖片
      const used = usedImageIds(cfg), usedFiles = new Set(pageFileIds(cfg)); let removed = 0, cursor;
      do {
        const l = await kv(env).list({ cursor });
        for (const k of (l.keys || [])) {
          if (k.name.startsWith('img:') && !used.has(k.name.slice(4))) { await kv(env).delete(k.name); removed++; }
          else if (k.name.startsWith('file:') && !usedFiles.has(k.name.slice(5))) { await kv(env).delete(k.name); removed++; }
        }
        cursor = l.list_complete ? null : l.cursor;
      } while (cursor);
      return ok({ ...av(env, cfg, counts, now), email: auth.email, mode: await getMode(env, 1), images: await imageUsage(env), removed });
    } else if (sub === 'page' || sub === 'page-reset') {        // 儲存／還原「網站內容」頁面
      const key = String(input.key || '');
      if (PAGE_KEYS.indexOf(key) < 0) return fail('不支援的頁面');
      const before = usedImageIds(cfg), beforeF = new Set(pageFileIds(cfg));
      cfg.pages = { ...(cfg.pages || {}) };
      if (sub === 'page') cfg.pages[key] = normalizePage(input.page, key); else delete cfg.pages[key];
      const after = usedImageIds(cfg), afterF = new Set(pageFileIds(cfg));
      await putDoc(env, KV_CONFIG, stamp(cfg, auth.email));
      await deleteImages(env, [...before].filter(id => !after.has(id)));
      await deleteFiles(env, [...beforeF].filter(id => !afterF.has(id)));
    } else if (sub === 'hero') {                                 // 首頁輪播圖
      const before = usedImageIds(cfg);
      cfg.hero = normalizeHero(input.hero);
      const after = usedImageIds(cfg);
      await putDoc(env, KV_CONFIG, stamp(cfg, auth.email));
      await deleteImages(env, [...before].filter(id => !after.has(id)));
    } else if (sub === 'news') {
      const before = usedImageIds(cfg);
      cfg.news = normalizeNews(input.news);
      const after = usedImageIds(cfg);
      await putDoc(env, KV_CONFIG, stamp(cfg, auth.email));
      await deleteImages(env, [...before].filter(id => !after.has(id)));     // 公告移除的圖片一併刪掉
    } else if (sub === 'import') {
      if (hasConfig(cfg) && !input.overwrite) return fail('目前已經有設定了。若要用試算表的資料覆蓋，請勾選「覆蓋」。');
      const base = backendUrl(env);
      const res = await fetch(base + (base.includes('?') ? '&' : '?') + 'action=batches', { redirect: 'follow' });
      const data = JSON.parse(await res.text());
      if (!data || data.ok !== true) return fail('讀不到 Google 試算表後台的資料');
      const imp = configFromLegacy(data);
      if (!imp.config.batches.length) return fail('從 Google 讀到的資料裡沒有任何課程梯次（試算表「課程梯次」分頁可能是空的，或網址指到別的後台），所以沒有匯入。請先確認試算表。');
      imp.config.updatedAt = new Date().toISOString();
      await putDoc(env, KV_CONFIG, stamp(imp.config, auth.email));
      const prev = counts || {};
      await putDoc(env, KV_COUNTS, { ...prev, counts: { ...imp.counts, ...(prev.counts || {}) } });
      const st = await loadAdminState(env);
      return ok({ ...av(env, st.cfg, st.counts, now), email: auth.email, imported: imp.config.batches.length, mode: await getMode(env, 1) });
    } else {
      return fail('不支援的操作', 404);
    }
    await putDoc(env, KV_CONFIG, stamp(cfg, auth.email));
    return ok({ ...av(env, cfg, counts, now), email: auth.email, mode: await getMode(env, 1), images: await imageUsage(env) });
  } catch (e) {
    return fail(e && e.message ? e.message : '儲存失敗');
  }
}

export async function onRequest(context) {
  const { request } = context;
  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  try {
    if (path.startsWith('/api/admin')) return await handleAdmin(context, path);
    if (request.method === 'GET' && path.startsWith('/api/file/')) return await handleFileGet(context, path.slice(10));
    if (request.method === 'GET' && path.startsWith('/api/img/')) return await handleImageGet(context, path.slice(9));
    if (request.method === 'POST' && path === '/api/sync') return await handleSync(context);
    if (request.method === 'GET' && path === '/api/batches') return (await handleBatchesNew(context)) || await handleBatches(context);
    if (request.method === 'POST' && path === '/api/submit') return (await handleSubmitNew(context)) || await handleSubmit(context);
    if (request.method === 'GET' && (path === '/api' || path === '/api/ping')) return json(JSON.stringify({ ok: true, service: 'hcmccu-fast', kv: !!kv(context.env), signed: !!context.env.SYNC_SECRET, turnstile: !!context.env.TURNSTILE_SECRET, mode: await getMode(context.env), access: !!(context.env.ACCESS_AUD && context.env.ACCESS_TEAM_DOMAIN) }));
  } catch (e) {
    return json(JSON.stringify({ ok: false, error: '加速層發生錯誤' }));
  }
  return new Response('Not found', { status: 404 });
}
