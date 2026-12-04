/* 設定與名額計算（公開 API 與管理後台共用）。資料放在 Cloudflare KV：
 *   config  → 課程梯次、年度、表單開關、公告（在管理後台編輯）
 *   counts  → 各梯次目前的正取／候補人數（由 Google Apps Script 每分鐘同步，報名成功時也會即時 +1）
 */
export const COURSE_KEYS = ['gov', 'self', 'skill', 'maternity', 'massage'];
export const COURSE_LABELS = { gov: '托育職訓補助班', self: '托育市府自費班', skill: '術科加強班', maternity: '月子人員培訓班', massage: '嬰幼兒按摩班' };
export const FORM_CODES = ['apply', 'labor', 'service', 'benefit'];
export const FORM_NAMES = { apply: '線上申請入會', labor: '勞健保異動申請', service: '非新竹市市民月子服務媒合登記', benefit: '會員互助金電子簽章請領' };

export function emptyConfig() {
  return { version: 1, updatedAt: '', batches: [], years: {}, forms: {}, news: [] };
}

/* ---------- 日期（一律用台灣時間 yyyy-MM-dd HH:mm） ---------- */
export function parseTaipei(text) {
  const m = String(text || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
  if (!m) return NaN;
  return Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+08:00`);
}

/* 看得懂 2026-12-31 23:59、2026-12-31、2026/12/31、民國 115/12/31；只寫日期：截止當天 23:59、開始當天 00:00 */
export function normalizeDateInput(raw, isEnd, label) {
  const s0 = String(raw == null ? '' : raw).trim();
  if (!s0) return '';
  const s = s0.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/：/g, ':');
  const m = s.match(/^(\d{2,4})\s*[-\/.年]\s*(\d{1,2})\s*[-\/.月]\s*(\d{1,2})\s*日?(?:[\sT]*(\d{1,2}):(\d{2}))?$/);
  if (!m) throw new Error(`${label}格式看不懂：「${s0}」，請寫成 2026-12-31 23:59`);
  let y = Number(m[1]); const mo = Number(m[2]), d = Number(m[3]);
  let h = isEnd ? 23 : 0, mi = isEnd ? 59 : 0;
  if (m[4] !== undefined) { h = Number(m[4]); mi = Number(m[5]); }
  if (y < 200) y += 1911;
  if (y < 1990 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) throw new Error(`${label}日期不合理：「${s0}」`);
  const p = n => String(n).padStart(2, '0');
  return `${y}-${p(mo)}-${p(d)} ${p(h)}:${p(mi)}`;
}

export function parseRocYear(v) {
  const m = String(v == null ? '' : v).match(/\d{2,4}/);
  if (!m) return null;
  let y = Number(m[0]);
  if (y >= 1912 && y <= 2300) y -= 1911;
  return (y >= 100 && y <= 300) ? y : null;
}

/* ---------- 單一梯次：算出名額與狀態 ---------- */
export function computeBatch(b, counts, nowMs) {
  const c = (counts && counts[`${b.course}|${b.id}`]) || { main: 0, wait: 0 };
  const hasTotal = typeof b.totalQuota === 'number';
  const enrolled = c.main || 0, waitlistCount = c.wait || 0;
  const quota = hasTotal ? Math.max(0, b.totalQuota - enrolled) : (typeof b.quota === 'number' ? b.quota : undefined);
  const endMs = b.regEnd ? parseTaipei(b.regEnd) : NaN;
  const expired = !isNaN(endMs) && nowMs > endMs;
  const full = typeof quota === 'number' && quota <= 0;
  const show = b.show !== false;
  const waitlistOpen = show && !b.forceClosed && !expired && full && b.waitlistQuota > 0 && waitlistCount < b.waitlistQuota;
  let statusText;
  if (!show) statusText = '已隱藏（顯示在網站＝否）';
  else if (b.forceClosed) statusText = '已手動關閉';
  else if (expired) statusText = '已截止（超過報名截止時間）';
  else if (full) {
    statusText = '額滿' + (hasTotal && enrolled > b.totalQuota ? `（已超收 ${enrolled - b.totalQuota} 人）` : '');
    if (b.waitlistQuota > 0) statusText += `｜候補 ${waitlistCount}/${b.waitlistQuota} 人` + (waitlistCount >= b.waitlistQuota ? '（候補已滿）' : '（開放登記候補）');
  } else statusText = '開放報名中';
  return { enrolled, waitlistCount, quota, hasTotal, expired, full, waitlistOpen, show, isOpen: show && !b.forceClosed && !expired && !full, statusText };
}

/* 網站用的單一梯次格式（與原本 Apps Script 回傳的相同） */
export function toPublicItem(b, v, courseFee) {
  const it = { id: b.id };
  ['name', 'shortLabel', 'period', 'dates', 'dateText', 'examDate', 'fee', 'regStart', 'regEnd'].forEach(k => { if (b[k] !== undefined && b[k] !== '') it[k] = b[k]; });
  if (it.fee === undefined && courseFee) it.fee = courseFee;          // 梯次沒填費用 → 沿用「課程費用」
  if (typeof v.quota === 'number') it.quota = v.quota;
  if (v.hasTotal) { it.totalQuota = b.totalQuota; it.enrolled = v.enrolled; }
  if (typeof b.waitlistQuota === 'number') { it.waitlistQuota = b.waitlistQuota; it.waitlistCount = v.waitlistCount; }
  it.forceClosed = !!b.forceClosed;
  it.closedReason = b.closedReason || '';
  return it;
}

export function publicPayload(config, countsDoc, nowMs) {
  const counts = (countsDoc && countsDoc.counts) || {};
  const courses = {};
  (config.batches || []).forEach(b => {
    if (b.show === false || COURSE_KEYS.indexOf(b.course) < 0) return;
    (courses[b.course] = courses[b.course] || []).push(toPublicItem(b, computeBatch(b, counts, nowMs), (config.fees || {})[b.course]));
  });
  const forms = {};
  FORM_CODES.forEach(code => { const f = (config.forms || {})[code]; if (f) forms[code] = { open: f.open !== false, title: f.title || '', message: f.message || '', linkText: f.linkText || '', linkUrl: f.linkUrl || '' }; });
  const out = { ok: true, updatedAt: config.updatedAt || '', courses, years: config.years || {}, forms };
  const news = (config.news || []).filter(n => n.show !== false).map(n => {
    const imgs = (n.images || []).map(id => '/api/img/' + id);
    const item = { date: n.date, title: n.title, image: imgs[0] || n.image || '', content: String(n.content || '').replace(/\r?\n/g, '<br>') };
    if (imgs.length > 1) item.images = imgs;
    if (n.link) { item.link = n.link; if (n.linkText) item.linkText = n.linkText; if (n.anchor) item.anchor = n.anchor; }
    return item;
  });
  if ((config.news || []).length) out.news = news;
  const pg = publicPages(config); if (Object.keys(pg).length) out.pages = pg;
  if (config.calc) out.calc = config.calc;
  out.hero = null;
  if (config.hero && config.hero.enabled !== false && (config.hero.slides || []).length) out.hero = { interval: config.hero.interval || 5, slides: config.hero.slides.map(s => ({ src: '/api/img/' + s.id, alt: s.alt || '', link: s.link || '' })) };
  return out;
}

/* ---------- 管理後台畫面用的完整狀態 ---------- */
export function adminView(config, countsDoc, nowMs) {
  const counts = (countsDoc && countsDoc.counts) || {};
  const s = v => (v === undefined || v === null ? '' : String(v));
  const batches = (config.batches || []).map(b => {
    const v = computeBatch(b, counts, nowMs);
    return {
      row: `${b.course}|${b.id}`, course: b.course, id: b.id, valid: true,
      name: s(b.name), term: s(b.term), shortLabel: s(b.shortLabel), period: s(b.period), dates: s(b.dates), dateText: s(b.dateText), examDate: s(b.examDate),
      fee: s(b.fee), feeEffective: s(b.fee) || s((config.fees || {})[b.course]), regStart: s(b.regStart), regEnd: s(b.regEnd),
      totalQuota: typeof b.totalQuota === 'number' ? b.totalQuota : '', quota: typeof v.quota === 'number' ? v.quota : '',
      autoQuota: v.hasTotal, enrolled: v.enrolled,
      waitlistQuota: typeof b.waitlistQuota === 'number' ? b.waitlistQuota : '', waitlistCount: v.waitlistCount,
      forceClosed: !!b.forceClosed, closedReason: s(b.closedReason), show: b.show !== false,
      isOpen: v.isOpen, full: v.full, expired: v.expired, waitlistOpen: v.waitlistOpen, statusText: v.statusText
    };
  });
  const years = COURSE_KEYS.map(k => ({ course: k, name: COURSE_LABELS[k], year: (config.years || {})[k] || '' }));
  const forms = FORM_CODES.map(code => {
    const f = (config.forms || {})[code] || { open: true };
    return { code, name: FORM_NAMES[code], open: f.open !== false, title: f.title || '', message: f.message || '', linkText: f.linkText || '', linkUrl: f.linkUrl || '' };
  });
  return {
    ok: true, courseLabels: COURSE_LABELS, pages: adminPages(config), hero: config.hero || { enabled: true, interval: 5, slides: [] }, calc: config.calc || DEFAULT_CALC, calcCustom: !!config.calc, fees: { ...(config.fees || {}) }, batches, years, forms, news: (config.news || []).map(n => ({ ...n, show: n.show !== false })),
    initialized: (config.batches || []).length > 0,
    codeCounts: counts,   // 試算表裡每個梯次代碼目前的報名人數（含已不在設定中的舊代碼）
    sheetUrl: (countsDoc && countsDoc.spreadsheetUrl) || '', sheetGids: (countsDoc && countsDoc.sheets) || {},
    countsAt: (countsDoc && countsDoc.updatedAt) || '', configAt: config.updatedAt || ''
  };
}

/* ---------- 輸入檢查（管理後台儲存時） ---------- */
function intOrBlank(v, label) {
  if (v === '' || v === null || v === undefined) return undefined;
  const n = Number(v);
  if (isNaN(n) || n < 0 || Math.floor(n) !== n) throw new Error(`${label}請填 0 以上的整數`);
  return n;
}

export function normalizeBatchInput(input, existing, all) {
  input = input || {};
  const course = String(input.course || '').trim();
  if (COURSE_KEYS.indexOf(course) < 0) throw new Error('請選擇課程');
  const id = String(input.id || '').trim();
  if (!id) throw new Error('請填寫「梯次代碼」');
  if (/[\s"'<>\\|]/.test(id) || id.length > 40) throw new Error('梯次代碼不能有空白或特殊符號，且不超過 40 字');
  const name = String(input.name || '').trim();
  if (!name) throw new Error('請填寫「梯次名稱」');
  if (existing && existing.course !== course) throw new Error('已建立的梯次不能改「課程」。需要的話請新增一個梯次，舊的改成「不顯示在網站」。');
  if (all.some(b => b !== existing && b.course === course && b.id === id)) throw new Error(`這個課程已經有「${id}」這個梯次代碼`);

  const b = { course, id, name };
  ['shortLabel', 'period', 'dates', 'dateText', 'examDate', 'fee', 'closedReason'].forEach(k => {
    const v = String(input[k] == null ? '' : input[k]).trim().slice(0, 300);
    if (v) b[k] = v;
  });
  const term = String(input.term == null ? '' : input.term).trim().replace(/[期\s]/g, '');
  if (term) {
    if (!/^\d{1,2}$/.test(term)) throw new Error('「期別」請只填數字（例如 2 或 02）');
    b.term = term.padStart(2, '0');
  }
  if (b.course === 'gov' && !b.term && !/\d{1,2}\s*期/.test(b.name || '')) throw new Error('職訓班請填「期別」（例如 02），報名者的銷帳編號需要它');
  const regStart = normalizeDateInput(input.regStart, false, '報名開始'), regEnd = normalizeDateInput(input.regEnd, true, '報名截止');
  if (regStart && regEnd && parseTaipei(regStart) > parseTaipei(regEnd)) throw new Error('報名開始時間不能晚於報名截止時間');
  if (regStart) b.regStart = regStart;
  if (regEnd) b.regEnd = regEnd;
  const total = intOrBlank(input.totalQuota, '總名額'), wait = intOrBlank(input.waitlistQuota, '候補名額'), manual = intOrBlank(input.quota, '尚餘名額');
  if (total !== undefined) b.totalQuota = total; else if (manual !== undefined) b.quota = manual;
  if (wait !== undefined) b.waitlistQuota = wait;
  b.forceClosed = !!input.forceClosed;
  b.show = input.show !== false;
  return b;
}

export function normalizeYears(list, current) {
  const years = { ...(current || {}) };
  (list || []).forEach(it => {
    if (COURSE_KEYS.indexOf(it.course) < 0) return;
    if (it.year === '' || it.year == null) { delete years[it.course]; return; }
    const y = parseRocYear(it.year);
    if (!y) throw new Error(`${COURSE_LABELS[it.course]}的年度請填民國年，例如 116`);
    years[it.course] = y;
  });
  return years;
}

/* ---------- 勞健保試算：級距與費用 ---------- */
export const DEFAULT_CALC = {
  effective: '', unionMonthly: 120, entryFee: 1000, accidentRate: '0.19%',
  levels: [[29500, 2070, 915], [30300, 2126, 940], [31800, 2230, 986], [33300, 2336, 1033], [34800, 2441, 1079], [36300, 2546, 1126],
    [38200, 2680, 1185], [40100, 2813, 1244], [42000, 2946, 1303], [43900, 3079, 1362], [45800, 3212, 1421]].map(a => ({ salary: a[0], laborFee: a[1], nhiFee: a[2] }))
};

export function normalizeCalc(input, current) {
  const src = input || {};
  const base = current || DEFAULT_CALC;
  const num = (v, label, max) => {
    const n = Number(String(v == null ? '' : v).replace(/[,\s$]/g, ''));
    if (!isFinite(n) || n < 0 || n > max || Math.round(n) !== n) throw new Error(`${label}請填 0～${max} 的整數`);
    return n;
  };
  const levels = [];
  const seen = new Set();
  (Array.isArray(src.levels) ? src.levels : base.levels).forEach((l, i) => {
    const salary = num(l.salary, `第 ${i + 1} 列的月投保薪資`, 1000000);
    if (salary < 1) throw new Error(`第 ${i + 1} 列的月投保薪資不能是 0`);
    if (seen.has(salary)) throw new Error(`月投保薪資 ${salary} 重複了`);
    seen.add(salary);
    levels.push({ salary, laborFee: num(l.laborFee, `${salary} 的勞保費`, 100000), nhiFee: num(l.nhiFee, `${salary} 的健保費`, 100000) });
  });
  if (!levels.length) throw new Error('至少要有一個薪資級距');
  if (levels.length > 60) throw new Error('薪資級距最多 60 列');
  levels.sort((a, b) => a.salary - b.salary);
  const rate = String(src.accidentRate !== undefined ? src.accidentRate : base.accidentRate).trim().slice(0, 12);
  return {
    effective: String(src.effective !== undefined ? src.effective : (base.effective || '')).trim().slice(0, 40),
    unionMonthly: num(src.unionMonthly !== undefined ? src.unionMonthly : base.unionMonthly, '工會月費', 100000),
    entryFee: num(src.entryFee !== undefined ? src.entryFee : base.entryFee, '入會費', 100000),
    accidentRate: rate,
    levels
  };
}

/* ---------- 首頁輪播圖 ---------- */
export const HERO_MAX = 8;
export function normalizeHero(input) {
  const src = input || {};
  const slides = [];
  (Array.isArray(src.slides) ? src.slides : []).forEach((s, i) => {
    const id = String((s && s.id) || '').trim();
    if (!id) return;
    if (!/^[a-f0-9]{16}$/.test(id)) throw new Error(`第 ${i + 1} 張圖片代碼不正確，請重新上傳`);
    const link = String((s && s.link) || '').trim();
    if (link && !okUrl(link)) throw new Error(`第 ${i + 1} 張的點擊連結要是 https:// 開頭，或站內路徑（例如 /apply）`);
    slides.push({ id, alt: String((s && s.alt) || '').trim().slice(0, 200), link: link.slice(0, 500) });
  });
  if (slides.length > HERO_MAX) throw new Error(`首頁輪播最多 ${HERO_MAX} 張`);
  let interval = Number(src.interval);
  if (!isFinite(interval)) interval = 5;
  interval = Math.min(15, Math.max(3, Math.round(interval)));
  return { enabled: src.enabled !== false, interval, slides };
}
export function heroImageIds(config) { return ((config.hero && config.hero.slides) || []).map(s => s.id); }

export function normalizeFees(map, current) {
  const fees = { ...(current || {}) };
  COURSE_KEYS.forEach(k => {
    if (!map || map[k] === undefined) return;
    const v = String(map[k] == null ? '' : map[k]).trim().slice(0, 30);
    if (!v) delete fees[k]; else fees[k] = v;
  });
  return fees;
}

export function normalizeForms(list, current) {
  const forms = { ...(current || {}) };
  (list || []).forEach(it => {
    if (FORM_CODES.indexOf(it.code) < 0) return;
    const url = String(it.linkUrl || '').trim();
    if (url && !/^https:\/\//i.test(url)) throw new Error('聯絡按鈕連結必須以 https:// 開頭');
    forms[it.code] = { open: !!it.open, title: String(it.title || '').slice(0, 100), message: String(it.message || '').slice(0, 1000), linkText: String(it.linkText || '').slice(0, 40), linkUrl: url };
  });
  return forms;
}

export function normalizeNews(list) {
  list = Array.isArray(list) ? list : [];
  if (list.length > 100) throw new Error('公告最多 100 則');
  return list.map((n, i) => {
    const title = String(n.title || '').trim();
    if (!title) throw new Error(`第 ${i + 1} 則公告沒有標題`);
    const date = String(n.date || '').trim().replace(/\//g, '-');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`「${title}」的日期格式要是 2026-12-01`);
    const link = String(n.link || '').trim();
    if (link && !(/^\/[A-Za-z0-9\-\/]*$/.test(link) || /^https:\/\//i.test(link))) throw new Error(`「${title}」的前往頁面要是 /course-nanny-gov 這種站內路徑，或 https:// 開頭的網址`);
    const images = Array.isArray(n.images) ? n.images.map(x => String(x)).filter(x => /^[a-f0-9]{16}$/.test(x)).slice(0, 6) : [];
    const item = { date, title, content: String(n.content || '').slice(0, 5000), image: String(n.image || '').trim(), images, show: n.show !== false };
    if (link) { item.link = link; if (n.linkText) item.linkText = String(n.linkText).trim(); if (n.anchor) item.anchor = String(n.anchor).trim(); }
    return item;
  });
}


/* ============================== 網站內容頁面（月子服務介紹、勞健保費率與級距） ==============================
   每個頁面是由「區塊」組成：
   banner  = 大圖＋標題＋文字      card = 小卡片（標題、文字、可選按鈕；連續的卡片會並排）
   gallery = 圖片集（標題、說明、多張圖＋圖說，點圖可放大）      notice = 提示框（標題、文字）
   圖片可以是後台上傳的（id）或網站原有的檔案／外部網址（url）。 */
export const PAGE_LABELS = { mission: '使命宣言與公益影響力', service: '月子服務介紹', rates: '勞健保費率與薪資級距', benefit: '會員互助金請領（說明區）' };
export const PAGE_KEYS = Object.keys(PAGE_LABELS);
const BLOCK_TYPES = ['banner', 'card', 'gallery', 'notice'];

export const DEFAULT_PAGES = {
  mission: {
    title: '使命宣言與公益影響力',
    blocks: [
      { type: 'card', full: true, highlight: true, tag: 'Our Mission', title: '本會使命宣言 (Mission Statement)',
        text: '本會成立以來，始終秉持**「服務會員、深耕在地、回饋社會」**的宗旨，致力於提供保障勞工權益與多元展能的優質平台。我們不僅是會員最堅實的後盾，更是推動地方產業人才提升與社會關懷的重要力量。在「會員服務」方面，我們深知勞保與健保是每位勞工生活的基石。本會提供專業、親切且嚴謹的投保諮詢、給付申請與權益維護服務，讓每位會員在奮鬥的路上無後顧之憂。' },
      { type: 'card', tag: 'Impact 01', title: '職業訓練與人才培育',
        text: '在「職業訓練培訓」領域，我們積極配合勞動部政策，辦理多元化的職業技能培訓課程。透過完善的師資與嚴謹的課程規劃，協助學員提升專業技能、拓展職場競爭力，並輔導第二專長培訓，為產業注入源源不絕的新動力。' },
      { type: 'card', tag: 'Impact 02', title: '在地弱勢關懷與社會防護網',
        text: '本會深具社會責任感，積極落實「在地弱勢關懷」。我們攜手新竹市政府合作推動**「到宅坐月子媒合服務」**，專為新竹市弱勢族群婦女提供產後照護與關懷支援。透過專業媒合與貼心照護，讓弱勢產婦在迎接新生命的重要時刻，能獲得溫暖、專業且實質的照顧，展現社會防護網的溫度。' }
    ]
  },
  benefit: {
    title: '會員互助金請領',
    blocks: [
      { type: 'notice', title: '💡 申請須知', text: '凡本會會員入會滿 1 年以上，且確實履行義務者，本會給予福利津貼互助及保障。\n符合申請資格者請於 3 個月內提出申請，經理事會核定後發給，逾期視同放棄。' },
      { type: 'card', tag: '方式一', title: '紙本請領', text: '攜帶紙本文件與申請單，親自到工會辦理。\n\n工會地址：新竹市北大路22號4樓之2\n電話：(03) 526-5126\n\n申請書請先下載列印填寫；各項目應檢附的文件，請參考下方「給付項目與檢附文件」。', buttonText: '下載福利互助金申請書 (PDF)', buttonUrl: 'files/福利互助金申請書.pdf' },
      { type: 'card', tag: '方式二', title: '電子簽章請領', text: '填寫下方簡易表單，勾選想請領的項目並提供會員本人的 Email，工會會把電子簽章文件寄給您，由您線上完成申請。\n\n電子簽章時需附上申請項目的證明文件；若選擇匯款領取，另請附上存摺封面照片（需看得到戶名與帳號）。請先備妥電子檔或照片。', buttonText: '填寫電子簽章申請 ➔', buttonUrl: '#benefit-form' }
    ]
  },
  service: {
    title: '月子照顧與服務介紹專區',
    blocks: [
      { type: 'banner', title: '專業母嬰照護與到宅坐月子服務', image: { url: 'https://images.unsplash.com/photo-1555252333-9f8e92e65df9?w=1000&auto=format&fit=crop', alt: '月子服務照護示意圖' },
        text: '本會月子照顧服務人員均具備勞動部技術士證照或專業培訓結業認證。我們提供專業的產婦產後膳食料理調理、新生兒黃疸觀察、臍帶護理、沐浴與親職指導等全方位到宅照護服務，讓新手媽媽在舒適的家中安心度過月子期。' },
      { type: 'card', title: '新竹市市民月子服務媒合', text: '配合新竹市政府政策，符合條件之設籍市民可申請產後到宅坐月子服務補助與專業媒合服務。', buttonText: '前往新竹市媒合平台 ➔', buttonUrl: 'https://hsinchu-nanny.hccg.gov.tw/home' },
      { type: 'card', title: '跨縣市／非新竹市民媒合', text: '提供非新竹市市民或鄰近縣市家庭客製化月子服務需求登記與資深月嫂媒合服務。', buttonText: '填寫月子服務需求登記 ➔', buttonUrl: '/service-apply', formCode: 'service' },
      { type: 'gallery', title: '新竹市到宅坐月子服務媒合：申請資格與流程', hint: '以下資訊適用於新竹市市民媒合平台，點選圖片可放大查看。',
        images: [
          { url: 'images/service-eligibility.jpg', caption: '① 申請資格與補助時數', alt: '申請資格：產婦懷孕4個月至產後1個月內。實際居住於本市的一般家庭最高補助40小時、設籍本市並符合原住民身分最高補助80小時、設籍本市並符合弱勢家庭產婦最高補助120小時，超過免費時數以自費申請，每小時300元。' },
          { url: 'images/service-process.jpg', caption: '② 服務媒合申請流程', alt: '服務媒合申請流程共九步：從平台填寫媒合資料、檢附文件、平臺審核、成立訂單群組、媒合服務人員、雙方聯繫與確認、簽訂契約、開始服務、結案。' }
        ] }
    ]
  },
  rates: {
    title: '最新勞健保費率與薪資級距資訊',
    blocks: [
      { type: 'notice', title: '📢 每年度政府薪資級距與費率調整公告', text: '本區塊提供工會人員隨時張貼與更新每年度最新勞保、健保投保薪資分級表及相關費率異動資訊。' },
      { type: 'gallery', wide: true, title: '115年度 會員負擔保險費金額表（自115年1月1日起適用）', hint: '手機瀏覽可左右滑動表格，或點選圖片放大查看。',
        images: [{ url: 'images/labor-health-fee-table-115.jpg', caption: '', alt: '新竹市月子照顧服務人員職業工會被保險人（會員）負擔保險費金額表，自115年1月1日起適用，列出勞保、健保投保級距與個人應負擔的勞保費、健保費、月費、互助金及每月與每季應繳總額。' }] }
    ]
  }
};

const okUrl = u => /^(https:\/\/|images\/|files\/|#[A-Za-z0-9_-]+$|\/[A-Za-z0-9\-\/]*$)/i.test(u);
function cleanImage(im, where) {
  if (!im) return null;
  const out = {};
  const id = String(im.id || '').trim(), url = String(im.url || '').trim();
  if (id) { if (!/^[a-f0-9]{16}$/.test(id)) throw new Error(where + '的圖片代碼不正確，請重新上傳'); out.id = id; }
  else if (url) { if (!okUrl(url)) throw new Error(where + '的圖片網址要是 https:// 開頭，或網站內的 images/檔名'); out.url = url.slice(0, 500); }
  else return null;
  out.alt = String(im.alt || '').trim().slice(0, 500);
  out.caption = String(im.caption || '').trim().slice(0, 200);
  return out;
}
export function normalizePage(input, key) {
  const label = PAGE_LABELS[key]; if (!label) throw new Error('不支援的頁面');
  input = input || {};
  const title = String(input.title || '').trim().slice(0, 100);
  if (!title) throw new Error('請填寫頁面標題');
  const list = Array.isArray(input.blocks) ? input.blocks : [];
  if (list.length > 30) throw new Error('一個頁面最多 30 個區塊');
  const blocks = list.map((b, i) => {
    const type = b && b.type; if (BLOCK_TYPES.indexOf(type) < 0) throw new Error(`第 ${i + 1} 個區塊的類型不正確`);
    const where = `第 ${i + 1} 個區塊`;
    const o = { type, title: String(b.title || '').trim().slice(0, 150) };
    if (type !== 'gallery') o.text = String(b.text || '').slice(0, 5000);
    if (type === 'banner') { const im = cleanImage(b.image, where); if (im) o.image = im; }
    if (type === 'card') {
      const bt = String(b.buttonText || '').trim().slice(0, 60), bu = String(b.buttonUrl || '').trim().slice(0, 500);
      if (bu && !okUrl(bu)) throw new Error(`${where}的按鈕連結要是 https:// 開頭，或站內路徑（例如 /service-apply）`);
      if (bt && bu) { o.buttonText = bt; o.buttonUrl = bu; }
      if (b.highlight) o.highlight = true;
      if (b.full) o.full = true;
      const tag = String(b.tag || '').trim().slice(0, 30); if (tag) o.tag = tag;
      if (b.formCode === 'service' && bu === '/service-apply') o.formCode = 'service';     // 跟著「月子服務需求登記」開關走（關閉時自動改成 LINE 提示）
    }
    if (type === 'gallery') {
      o.hint = String(b.hint || '').trim().slice(0, 300); o.wide = !!b.wide;
      const imgs = (Array.isArray(b.images) ? b.images : []).slice(0, 12).map(x => cleanImage(x, where)).filter(Boolean);
      o.images = imgs;
    }
    if (!o.title && !o.text && !(o.image) && !(o.images && o.images.length)) throw new Error(`${where}是空的，請填內容或刪除這個區塊`);
    return o;
  });
  return { title, blocks, updatedAt: new Date().toISOString() };
}
export function pageFileIds(config) {                           // 卡片按鈕連到後台上傳的 PDF（/api/file/代碼）
  const ids = [];
  Object.keys(config.pages || {}).forEach(k => ((config.pages[k] || {}).blocks || []).forEach(b => {
    const m = String(b.buttonUrl || '').match(/^\/api\/file\/([a-f0-9]{16})$/); if (m) ids.push(m[1]);
  }));
  return ids;
}
export function pageImageIds(config) {
  const ids = [];
  Object.keys(config.pages || {}).forEach(k => ((config.pages[k] || {}).blocks || []).forEach(b => {
    if (b.image && b.image.id) ids.push(b.image.id);
    (b.images || []).forEach(im => { if (im.id) ids.push(im.id); });
  }));
  return ids;
}
const imgSrc = im => (im.id ? '/api/img/' + im.id : im.url);
export function publicPages(config) {
  const out = {};
  Object.keys(config.pages || {}).forEach(k => {
    const pg = config.pages[k]; if (!pg || PAGE_KEYS.indexOf(k) < 0) return;
    out[k] = { title: pg.title, blocks: (pg.blocks || []).map(b => {
      const o = { ...b };
      if (b.image) o.image = { src: imgSrc(b.image), alt: b.image.alt || b.title || '' };
      if (b.images) o.images = b.images.map(im => ({ src: imgSrc(im), alt: im.alt || im.caption || b.title || '', caption: im.caption || '' }));
      return o;
    }) };
  });
  return out;
}
export function adminPages(config) {
  const out = {};
  PAGE_KEYS.forEach(k => {
    const saved = (config.pages || {})[k];
    const base = saved || DEFAULT_PAGES[k];
    out[k] = { label: PAGE_LABELS[k], saved: !!saved, updatedAt: (saved && saved.updatedAt) || '', title: base.title, blocks: JSON.parse(JSON.stringify(base.blocks)) };
  });
  return out;
}

/* ---------- 把 Apps Script 原本公開的梯次資料（?action=batches）轉成新設定，用於第一次匯入 ---------- */
export function configFromLegacy(data) {
  const cfg = emptyConfig();
  const counts = {};
  Object.keys(data.courses || {}).forEach(course => {
    if (COURSE_KEYS.indexOf(course) < 0) return;
    (data.courses[course] || []).forEach(it => {
      const b = { course, id: String(it.id), name: String(it.name || it.id), show: true, forceClosed: !!it.forceClosed };
      ['shortLabel', 'term', 'period', 'dates', 'dateText', 'examDate', 'fee', 'regStart', 'regEnd', 'closedReason'].forEach(k => { if (it[k] !== undefined && it[k] !== '') b[k] = (k === 'fee' && typeof it[k] === 'number') ? it[k] : String(it[k]); });
      if (typeof it.totalQuota === 'number') b.totalQuota = it.totalQuota; else if (typeof it.quota === 'number') b.quota = it.quota;
      if (typeof it.waitlistQuota === 'number') b.waitlistQuota = it.waitlistQuota;
      cfg.batches.push(b);
      counts[`${course}|${b.id}`] = { main: it.enrolled || 0, wait: it.waitlistCount || 0 };
    });
  });
  cfg.years = data.years || {};
  FORM_CODES.forEach(code => { const f = (data.forms || {})[code]; if (f) cfg.forms[code] = { open: f.open !== false, title: f.title || '', message: f.message || '', linkText: f.linkText || '', linkUrl: f.linkUrl || '' }; });
  cfg.news = (data.news || []).map(n => ({ date: n.date, title: n.title, content: String(n.content || '').replace(/<br\s*\/?>/gi, '\n'), image: n.image || '', link: n.link || '', linkText: n.linkText || '', anchor: n.anchor || '', show: true }));
  return { config: cfg, counts };
}
