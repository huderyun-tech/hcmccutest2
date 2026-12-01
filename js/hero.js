/* 首頁輪播大圖：圖片由後台「首頁輪播」分頁上傳；沒有設定圖片時，維持原本的文字版首頁。 */
const HERO_CACHE_KEY = 'hcmccuHero';
let heroTimer = null, heroIndex = 0, heroData = null;

function heroEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function heroSafeLink(u) { u = String(u || '').trim(); return /^(https:\/\/|\/[A-Za-z0-9\-\/]*$|#[A-Za-z0-9_-]+$)/i.test(u) ? u : ''; }

function heroPad() {
    const box = document.getElementById('heroCarousel'), hd = document.querySelector('header');
    if (!box || !hd) return;
    box.style.paddingTop = (getComputedStyle(hd).position === 'fixed' ? hd.offsetHeight : 0) + 'px';
}

function heroGo(i, user) {
    const box = document.getElementById('heroCarousel');
    if (!box || !heroData) return;
    const n = heroData.slides.length;
    heroIndex = (i + n) % n;
    box.querySelectorAll('.hero-slide').forEach((el, k) => {
        const on = k === heroIndex;
        el.classList.toggle('on', on);
        el.setAttribute('aria-hidden', on ? 'false' : 'true');
        if (el.tagName === 'A') el.tabIndex = on ? 0 : -1;
    });
    box.querySelectorAll('.hero-dot').forEach((el, k) => { el.classList.toggle('on', k === heroIndex); el.setAttribute('aria-current', k === heroIndex ? 'true' : 'false'); });
    if (user) heroPlay();
}

function heroStop() { if (heroTimer) { clearInterval(heroTimer); heroTimer = null; } }
function heroPlay() {
    heroStop();
    if (!heroData || heroData.slides.length < 2) return;
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    heroTimer = setInterval(() => { if (!document.hidden) heroGo(heroIndex + 1); }, Math.max(3, Number(heroData.interval) || 5) * 1000);
}

function applySiteHero(hero, save = true) {
    const box = document.getElementById('heroCarousel'), text = document.querySelector('#home-section .hero');
    if (!box) return;
    const slides = hero && Array.isArray(hero.slides) ? hero.slides.filter(s => s && /^\/api\/img\/[a-f0-9]{16}$/.test(s.src || '')) : [];
    if (!slides.length) {                                       // 沒有設定圖片 → 回到文字版首頁
        heroStop(); heroData = null; box.hidden = true; box.innerHTML = ''; box.dataset.sig = '';
        if (text) text.style.display = '';
        if (save) { try { localStorage.removeItem(HERO_CACHE_KEY); } catch (e) { /* 忽略 */ } }
        return;
    }
    heroData = { interval: hero.interval, slides };
    const same = box.dataset.sig === JSON.stringify(slides);
    if (!same) {
        box.dataset.sig = JSON.stringify(slides);
        box.innerHTML = '<h1 class="sr-only">新竹市月子照顧服務人員職業工會</h1><div class="hero-stage" role="group" aria-roledescription="carousel" aria-label="首頁主視覺">' +
            slides.map((s, i) => {
                const link = heroSafeLink(s.link);
                const img = `<img src="${heroEsc(s.src)}" alt="${heroEsc(s.alt)}" ${i === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" draggable="false">`;
                const cls = 'hero-slide' + (i === 0 ? ' on' : '');
                if (!link) return `<div class="${cls}" aria-hidden="${i === 0 ? 'false' : 'true'}">${img}</div>`;
                const ext = /^https:/i.test(link);
                return `<a class="${cls}" href="${ext ? heroEsc(link) : '#'}" ${ext ? 'target="_blank" rel="noopener"' : `data-hero-nav="${heroEsc(link)}"`} aria-hidden="${i === 0 ? 'false' : 'true'}" ${i === 0 ? '' : 'tabindex="-1"'}>${img}</a>`;
            }).join('') +
            (slides.length > 1 ? '<button type="button" class="hero-arrow prev" aria-label="上一張">‹</button><button type="button" class="hero-arrow next" aria-label="下一張">›</button>' +
                '<div class="hero-dots">' + slides.map((s, i) => `<button type="button" class="hero-dot${i === 0 ? ' on' : ''}" data-i="${i}" aria-label="第 ${i + 1} 張"></button>`).join('') + '</div>' : '') +
            '</div>';
        heroIndex = 0;
    }
    box.hidden = false;
    if (text) text.style.display = 'none';
    heroPad(); heroPlay();
    if (save) { try { localStorage.setItem(HERO_CACHE_KEY, JSON.stringify(hero)); } catch (e) { /* 忽略 */ } }
}

document.addEventListener('click', e => {
    const box = e.target.closest('#heroCarousel'); if (!box) return;
    const dot = e.target.closest('.hero-dot'); if (dot) { heroGo(Number(dot.dataset.i), true); return; }
    if (e.target.closest('.hero-arrow.prev')) { heroGo(heroIndex - 1, true); return; }
    if (e.target.closest('.hero-arrow.next')) { heroGo(heroIndex + 1, true); return; }
    const a = e.target.closest('a[data-hero-nav]');
    if (a) {
        e.preventDefault();
        const p = a.getAttribute('data-hero-nav');
        if (p.charAt(0) === '#') { const el = document.getElementById(p.slice(1)); if (el) el.scrollIntoView({ behavior: 'smooth' }); }
        else if (typeof navigateTo === 'function' && typeof resolveSectionId === 'function') navigateTo(p, resolveSectionId(p));
    }
});

(function swipe() {                                              // 手機左右滑動
    let x0 = null, y0 = 0;
    document.addEventListener('touchstart', e => { const b = e.target.closest('#heroCarousel'); if (!b) { x0 = null; return; } x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    document.addEventListener('touchend', e => {
        if (x0 === null) return;
        const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) heroGo(heroIndex + (dx < 0 ? 1 : -1), true);
    }, { passive: true });
})();

document.addEventListener('mouseover', e => { if (e.target.closest && e.target.closest('#heroCarousel')) heroStop(); });
document.addEventListener('mouseout', e => { if (e.target.closest && e.target.closest('#heroCarousel') && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('#heroCarousel'))) heroPlay(); });
window.addEventListener('resize', heroPad);

document.addEventListener('DOMContentLoaded', () => {
    try { applySiteHero(JSON.parse(localStorage.getItem(HERO_CACHE_KEY) || 'null'), false); } catch (e) { /* 忽略 */ }
});
