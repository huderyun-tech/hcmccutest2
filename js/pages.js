/* ============================================================================
   網站內容頁面：月子服務介紹、勞健保費率與薪資級距
   內容由後台「網站內容」分頁編輯；後台沒有儲存過時，維持 index.html 裡原本的內容。
   ============================================================================ */
const PAGE_SECTIONS = { mission: 'mission-section', service: 'service-section', rates: 'rates-section', benefit: 'benefit-section' };
const PAGES_CACHE_KEY = 'hcmccuPages';

function pgEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function pgText(s) { return pgEsc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\r?\n/g, '<br>'); }   // **文字** = 粗體
function pgSafeUrl(u) { u = String(u || ''); return /^(https:\/\/|images\/|files\/|#|\/)/i.test(u) ? u : ''; }

function pgBlockHtml(b, cardIndex) {
    if (b.type === 'banner') {
        const src = pgSafeUrl(b.image && b.image.src);
        return `<div class="bg-white rounded-xl overflow-hidden shadow-sm border border-[#fbe3d7]">
            ${src ? `<img src="${pgEsc(src)}" alt="${pgEsc(b.image.alt || b.title)}" style="width:100%; max-height:350px; object-fit:cover;">` : ''}
            <div class="p-6">
                ${b.title ? `<h3 style="color:#d96b43; font-size:22px; margin:0 0 10px 0;">${pgEsc(b.title)}</h3>` : ''}
                ${b.text ? `<p style="color:#4a5568; line-height:1.8; font-size:15px;">${pgText(b.text)}</p>` : ''}
            </div></div>`;
    }
    if (b.type === 'card') {
        const color = cardIndex % 2 === 0 ? '#d96b43' : '#4a5568';
        let btn = '';
        if (b.buttonText && b.buttonUrl) {
            const u = pgSafeUrl(b.buttonUrl), isPath = u.charAt(0) === '/' && u.indexOf('/api/') !== 0, isAnchor = u.charAt(0) === '#';
            const style = `background:${color}; color:white; padding:8px 18px; border-radius:20px; text-decoration:none; font-size:13px; font-weight:bold; display:inline-block; margin-top:15px; cursor:pointer;`;
            const form = b.formCode === 'service';
            btn = '<div class="infocard-foot">' + (form ? `<p data-form-closed-only="service" style="display:none; line-height: 1.7; color: #d96b43; font-weight: bold; font-size: 14px; margin-top: 8px;">※ 請加入專屬 LINE 辦理，LINE 內會提供申請表單。</p>` : '') +
                (isPath
                    ? `<a data-nav="${pgEsc(u)}"${form ? ' data-form-entry="service" data-closed-text="加入專屬 LINE 辦理登記 ➔"' : ''} style="${style}">${pgEsc(b.buttonText)}</a>`
                    : isAnchor
                        ? `<a data-scroll="${pgEsc(u.slice(1))}" href="${pgEsc(u)}" style="${style}">${pgEsc(b.buttonText)}</a>`
                        : `<a href="${pgEsc(u)}" target="_blank" rel="noopener" style="${style}">${pgEsc(b.buttonText)}</a>`) + '</div>';
        }
        const bg = b.highlight ? 'background:#fff8f5;' : 'background:white;';
        return `<div class="infocard${b.highlight ? ' hl' : ''}" style="border-top: 4px solid ${color}; ${bg} padding:20px; border-radius:8px; box-shadow:0 4px 6px rgba(0,0,0,0.05);">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
                ${b.tag ? `<span style="background:${color}; color:#fff; font-size:12px; padding:3px 10px; border-radius:999px; font-weight:bold;">${pgEsc(b.tag)}</span>` : ''}
                <h3 style="color:${color}; font-size:18px; margin:0;">${pgEsc(b.title)}</h3></div>
            ${b.text ? `<p style="line-height: 1.7; color: #4a5568;">${pgText(b.text)}</p>` : ''}${btn}</div>`;
    }
    if (b.type === 'gallery') {
        const imgs = (b.images || []).filter(im => pgSafeUrl(im.src));
        const fig = im => `<figure class="info-image-figure"><a href="${pgEsc(im.src)}" data-lightbox target="_blank" rel="noopener"><img src="${pgEsc(im.src)}" loading="lazy" ${b.wide ? 'class="info-image-wide"' : ''} alt="${pgEsc(im.alt || im.caption || b.title)}"></a>${im.caption ? `<figcaption>${pgEsc(im.caption)}</figcaption>` : ''}</figure>`;
        const body = b.wide
            ? imgs.map(im => `<div class="overflow-x-auto" style="margin-bottom:14px">${fig(im)}</div>`).join('')
            : `<div class="grid grid-cols-1 ${imgs.length > 1 ? 'md:grid-cols-2' : ''} gap-6">${imgs.map(fig).join('')}</div>`;
        return `<div class="info-image-card${b.wide ? ' text-center' : ''}">
            ${b.title ? `<h3 class="info-image-title">${pgEsc(b.title)}</h3>` : ''}
            ${b.hint ? `<p class="hint-text">${pgEsc(b.hint)}</p>` : ''}${body}</div>`;
    }
    if (b.type === 'notice') {
        return `<div class="pdf-download-box">
            ${b.title ? `<h3 style="margin:0 0 10px 0; color:#d96b43;">${pgEsc(b.title)}</h3>` : ''}
            ${b.text ? `<p style="margin:0; color:#666; font-size:15px; line-height:1.7;">${pgText(b.text)}</p>` : ''}</div>`;
    }
    return '';
}

function renderSitePage(key, page) {
    const sec = document.getElementById(PAGE_SECTIONS[key]);
    if (!sec || !page || !Array.isArray(page.blocks)) return;
    const box = sec.querySelector('[data-page-blocks]') || sec.querySelector('.exam-container'), h2 = sec.querySelector('.section-title');
    if (!box) return;
    if (h2 && page.title) h2.textContent = page.title;
    let html = '', run = [], ci = 0;
    const flush = () => { if (run.length) { html += `<div class="grid grid-cols-1 ${run.length > 1 ? 'md:grid-cols-2' : ''} gap-6 cardgrid">${run.join('')}</div>`; run = []; } };   // 只有一張卡片時佔滿整行
    page.blocks.forEach(b => {
        if (b.type === 'card' && !b.full) { run.push(pgBlockHtml(b, ci++)); return; }
        flush();
        if (b.type === 'card') html += pgBlockHtml(b, ci++); else html += pgBlockHtml(b, 0);       // 整行卡片單獨一列
    });
    flush();
    box.innerHTML = html;
    try { const f = JSON.parse(localStorage.getItem(FORM_SWITCH_CACHE_KEY) || 'null'); if (f && typeof applyFormSwitches === 'function') applyFormSwitches(f, false); } catch (e) { /* 忽略 */ }
}

function applySitePages(pages, save = true) {
    if (!pages || typeof pages !== 'object') return;
    Object.keys(PAGE_SECTIONS).forEach(k => { if (pages[k]) { try { renderSitePage(k, pages[k]); } catch (e) { console.error('[網站內容] ' + k, e); } } });
    if (save) { try { localStorage.setItem(PAGES_CACHE_KEY, JSON.stringify(pages)); } catch (e) { /* 忽略 */ } }
}

document.addEventListener('click', e => {                      // 站內按鈕（例如「填寫月子服務需求登記」）
    const a = e.target.closest('a[data-nav]');
    if (!a || a.getAttribute('href')) return;                  // 表單關閉時會改成外部連結，交給瀏覽器處理
    e.preventDefault();
    const p = a.getAttribute('data-nav');
    if (typeof navigateTo === 'function' && typeof resolveSectionId === 'function') navigateTo(p, resolveSectionId(p));
});

document.addEventListener('click', e => {                      // 頁內跳轉（例如「填寫電子簽章申請」跳到下方表單）
    const a = e.target.closest('a[data-scroll]');
    if (!a) return;
    e.preventDefault();
    const el = document.getElementById(a.getAttribute('data-scroll'));
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

/* 「會員互助金請領」說明區：後台還沒編輯過（或讀不到後台）時用這份預設內容 */
const PAGE_DEFAULTS = {
    benefit: { title: '會員互助金請領', blocks: [
        { type: 'notice', title: '💡 申請須知', text: '凡本會會員入會滿 1 年以上，且確實履行義務者，本會給予福利津貼互助及保障。\n符合申請資格者請於 3 個月內提出申請，經理事會核定後發給，逾期視同放棄。' },
        { type: 'card', tag: '方式一', title: '紙本請領', text: '攜帶紙本文件與申請單，親自到工會辦理。\n\n工會地址：新竹市北大路22號4樓之2\n電話：(03) 526-5126\n\n申請書請先下載列印填寫；各項目應檢附的文件，請參考下方「給付項目與檢附文件」。', buttonText: '下載福利互助金申請書 (PDF)', buttonUrl: 'files/福利互助金申請書.pdf' },
        { type: 'card', tag: '方式二', title: '電子簽章請領', text: '填寫下方簡易表單，勾選想請領的項目並提供會員本人的 Email，工會會把電子簽章文件寄給您，由您線上完成申請。\n\n電子簽章時需附上申請項目的證明文件；若選擇匯款領取，另請附上存摺封面照片（需看得到戶名與帳號）。請先備妥電子檔或照片。', buttonText: '填寫電子簽章申請 ➔', buttonUrl: '#benefit-form' }
    ] }
};

document.addEventListener('DOMContentLoaded', () => {
    Object.keys(PAGE_DEFAULTS).forEach(k => { try { renderSitePage(k, PAGE_DEFAULTS[k]); } catch (e) { console.error('[網站內容預設] ' + k, e); } });
    // 先套用上次記住的內容，避免先閃一下舊版
    try { applySitePages(JSON.parse(localStorage.getItem(PAGES_CACHE_KEY) || 'null'), false); } catch (e) { /* 忽略 */ }
});
