/* ============================================================================
   網站內容頁面：月子服務介紹、勞健保費率與薪資級距
   內容由後台「網站內容」分頁編輯；後台沒有儲存過時，維持 index.html 裡原本的內容。
   ============================================================================ */
const PAGE_SECTIONS = { service: 'service-section', rates: 'rates-section' };
const PAGES_CACHE_KEY = 'hcmccuPages';

function pgEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function pgText(s) { return pgEsc(s).replace(/\r?\n/g, '<br>'); }
function pgSafeUrl(u) { u = String(u || ''); return /^(https:\/\/|images\/|\/)/i.test(u) ? u : ''; }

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
            const u = pgSafeUrl(b.buttonUrl), internal = u.charAt(0) === '/';
            const style = `background:${color}; color:white; padding:8px 18px; border-radius:20px; text-decoration:none; font-size:13px; font-weight:bold; display:inline-block; margin-top:15px; cursor:pointer;`;
            const form = b.formCode === 'service';
            btn = '<div class="infocard-foot">' + (form ? `<p data-form-closed-only="service" style="display:none; line-height: 1.7; color: #d96b43; font-weight: bold; font-size: 14px; margin-top: 8px;">※ 請加入專屬 LINE 辦理，LINE 內會提供申請表單。</p>` : '') +
                (internal
                    ? `<a data-nav="${pgEsc(u)}"${form ? ' data-form-entry="service" data-closed-text="加入專屬 LINE 辦理登記 ➔"' : ''} style="${style}">${pgEsc(b.buttonText)}</a>`
                    : `<a href="${pgEsc(u)}" target="_blank" rel="noopener" style="${style}">${pgEsc(b.buttonText)}</a>`) + '</div>';
        }
        return `<div class="infocard${b.highlight ? ' hl' : ''}" style="border-top: 4px solid ${color}; background:white; padding:20px; border-radius:8px; box-shadow:0 4px 6px rgba(0,0,0,0.05);">
            <h3 style="color:${color}; font-size:18px; margin-bottom:10px;">${pgEsc(b.title)}</h3>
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
    const box = sec.querySelector('.exam-container'), h2 = sec.querySelector('.section-title');
    if (!box) return;
    if (h2 && page.title) h2.textContent = page.title;
    let html = '', run = [], ci = 0;
    const flush = () => { if (run.length) { html += `<div class="grid grid-cols-1 ${run.length > 1 ? 'md:grid-cols-2' : ''} gap-6 cardgrid">${run.join('')}</div>`; run = []; } };   // 只有一張卡片時佔滿整行
    page.blocks.forEach(b => {
        if (b.type === 'card') { run.push(pgBlockHtml(b, ci++)); return; }
        flush(); html += pgBlockHtml(b, 0);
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

document.addEventListener('DOMContentLoaded', () => {          // 先套用上次記住的內容，避免先閃一下舊版
    try { applySitePages(JSON.parse(localStorage.getItem(PAGES_CACHE_KEY) || 'null'), false); } catch (e) { /* 忽略 */ }
});
